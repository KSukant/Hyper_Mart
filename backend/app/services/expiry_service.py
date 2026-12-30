"""FEFO expiry, sellable stock, batch allocation, disposal tasks, and freshnessInfo."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.time import today_ist
from app.models.beauty_real import OrderItemBatch
from app.models.catalogue import Price, Product, Sku
from app.models.fulfilment import PickingLine
from app.models.governance import AuditLog, Setting
from app.models.inventory import DisposalTask, StockBatch, StockLevel
from app.models.orders import OrderItem
from app.services.notification_service import enqueue_event

DEFAULT_FOOD_SHELF_LIFE_MAP: dict[str, int] = {
    "fruit": 1,
    "vegetables": 1,
    "meat": 1,
    "fish": 1,
    "eggs": 5,
    "dairy": 2,
    "bakery": 1,
    "batter": 1,
    "packaged": 30,
    "frozen": 30,
    "staples": 60,
}

DEFAULT_TEMP_TEXTS = {
    "chilled": "0–4°C",
    "frozen": "−18°C or colder",
    "ambient": "Store in a cool, dry place",
}


async def _get_setting(db: AsyncSession, key: str, default: Any) -> Any:
    row = await db.scalar(select(Setting).where(Setting.key == key))
    return row.value_json if row and row.value_json is not None else default


def _food_attrs(prod: Product) -> dict[str, Any]:
    attrs = prod.attrs_json or {}
    raw = attrs.get("food")
    return raw if isinstance(raw, dict) else {}


def requires_expiry(prod: Product | None) -> bool:
    """Return whether receiving requires batch + expiry date for this product."""
    if prod is None:
        return False
    attrs = prod.attrs_json or {}
    food_attrs = _food_attrs(prod)
    if "requiresExpiry" in food_attrs:
        return bool(food_attrs["requiresExpiry"])
    if "requiresExpiry" in attrs:
        return bool(attrs["requiresExpiry"])
    return prod.department in ("food", "beauty")


async def min_shelf_life_days(db: AsyncSession, prod: Product | None) -> int:
    """Single function returning minShelfLifeDays for any product."""
    if prod is None or not requires_expiry(prod):
        return 0
    if prod.department == "beauty":
        val = await _get_setting(db, "beauty.minShelfLifeDays", 60)
        return int(val or 60)
    if prod.department == "food":
        shelf_map = await _get_setting(db, "food.minShelfLifeDays", DEFAULT_FOOD_SHELF_LIFE_MAP)
        food_attrs = _food_attrs(prod)
        sub_cat = str(
            food_attrs.get("complaintClass")
            or food_attrs.get("shelfLifeCategory")
            or prod.category_code
            or "packaged"
        ).lower()
        for key, days in (shelf_map or DEFAULT_FOOD_SHELF_LIFE_MAP).items():
            if key in sub_cat or sub_cat in key:
                return int(days)
        return int((shelf_map or DEFAULT_FOOD_SHELF_LIFE_MAP).get("packaged", 1))
    return 0


async def sellable_batches_for_level(
    db: AsyncSession,
    *,
    stock_level_id: UUID,
    min_days: int,
    ref_date: date | None = None,
) -> list[StockBatch]:
    """Return active non-short-dated batches ordered earliest-expiry-first (FEFO)."""
    d = ref_date or today_ist()
    cutoff = d + timedelta(days=max(0, min_days))
    rows = (
        await db.scalars(
            select(StockBatch)
            .where(
                StockBatch.stock_level_id == stock_level_id,
                StockBatch.qty > 0,
                StockBatch.status == "active",
                (StockBatch.expiry_date.is_(None)) | (StockBatch.expiry_date >= cutoff),
            )
            .order_by(
                StockBatch.expiry_date.asc().nullslast(),
                StockBatch.received_at.asc().nullslast(),
                StockBatch.created_at.asc(),
            )
        )
    ).all()
    return list(rows)


async def sellable_stock(
    db: AsyncSession,
    *,
    sku_id: UUID,
    warehouse_code: str = "wh-cbe-01",
) -> int:
    """Single shared query for sellable stock excluding held/expired/short-dated batches."""
    st = await db.scalar(
        select(StockLevel).where(
            StockLevel.sku_id == sku_id, StockLevel.warehouse_code == warehouse_code
        )
    )
    if st is None:
        return 0
    avail = max(0, st.on_hand - st.reserved - st.picked - st.packed - st.damaged)
    if avail <= 0:
        return 0

    sku = await db.get(Sku, sku_id)
    prod = await db.get(Product, sku.product_id) if sku else None
    total_batches = int(
        (
            await db.scalar(
                select(func.coalesce(func.sum(StockBatch.qty), 0)).where(
                    StockBatch.stock_level_id == st.id
                )
            )
        )
        or 0
    )
    if total_batches <= 0:
        return avail

    min_days = await min_shelf_life_days(db, prod)
    batches = await sellable_batches_for_level(db, stock_level_id=st.id, min_days=min_days)
    batch_sellable = sum(b.qty for b in batches)
    return min(avail, batch_sellable)


async def allocate_fefo_batches(
    db: AsyncSession,
    *,
    order_item: OrderItem,
    warehouse_code: str = "wh-cbe-01",
    qty: int,
) -> list[dict[str, Any]]:
    """Allocate FEFO batches into order_item_batches (spanning batches if needed)."""
    st = await db.scalar(
        select(StockLevel).where(
            StockLevel.sku_id == order_item.sku_id,
            StockLevel.warehouse_code == warehouse_code,
        )
    )
    if st is None:
        return []
    sku = await db.get(Sku, order_item.sku_id)
    prod = await db.get(Product, sku.product_id) if sku else None
    min_days = await min_shelf_life_days(db, prod)
    batches = await sellable_batches_for_level(db, stock_level_id=st.id, min_days=min_days)

    remaining = qty
    allocated: list[dict[str, Any]] = []
    for b in batches:
        if remaining <= 0:
            break
        take = min(remaining, b.qty)
        if take <= 0:
            continue
        db.add(OrderItemBatch(order_item_id=order_item.id, stock_batch_id=b.id, qty=take))
        if not order_item.batch_no:
            order_item.batch_no = b.batch_no
        allocated.append(
            {
                "batchNo": b.batch_no,
                "expiryDate": b.expiry_date.isoformat() if b.expiry_date else None,
                "qty": take,
            }
        )
        remaining -= take
    return allocated


async def decrement_batch_on_pick(
    db: AsyncSession,
    *,
    order_item: OrderItem,
    warehouse_code: str,
    qty: int,
) -> None:
    """Decrement StockBatch.qty on pick confirmation (FEFO re-allocation if batch expired)."""
    if qty <= 0:
        return
    sku = await db.get(Sku, order_item.sku_id)
    prod = await db.get(Product, sku.product_id) if sku else None
    min_days = await min_shelf_life_days(db, prod)
    cutoff = today_ist() + timedelta(days=min_days)

    allocs = (
        await db.scalars(
            select(OrderItemBatch)
            .where(OrderItemBatch.order_item_id == order_item.id)
            .order_by(OrderItemBatch.allocated_at.asc())
        )
    ).all()
    remaining = qty
    for alloc in allocs:
        if remaining <= 0:
            break
        batch = await db.scalar(
            select(StockBatch).where(StockBatch.id == alloc.stock_batch_id).with_for_update()
        )
        if (
            batch is None
            or batch.status != "active"
            or (batch.expiry_date is not None and batch.expiry_date < cutoff)
            or batch.qty <= 0
        ):
            continue
        take = min(remaining, alloc.qty, batch.qty)
        if take > 0:
            batch.qty -= take
            remaining -= take

    if remaining > 0:
        st = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == order_item.sku_id,
                StockLevel.warehouse_code == warehouse_code,
            )
        )
        if st is not None:
            fresh_batches = await sellable_batches_for_level(
                db, stock_level_id=st.id, min_days=min_days
            )
            for b in fresh_batches:
                if remaining <= 0:
                    break
                take = min(remaining, b.qty)
                if take > 0:
                    b.qty -= take
                    db.add(
                        OrderItemBatch(order_item_id=order_item.id, stock_batch_id=b.id, qty=take)
                    )
                    if not order_item.batch_no:
                        order_item.batch_no = b.batch_no
                    remaining -= take


async def build_freshness_info(
    db: AsyncSession,
    *,
    sku: Sku,
    prod: Product,
    warehouse_code: str = "wh-cbe-01",
    next_delivery_date: date | None = None,
) -> dict[str, Any]:
    """Compute customer-facing freshnessInfo from sellable batches and settings."""
    min_days = await min_shelf_life_days(db, prod)
    st = await db.scalar(
        select(StockLevel).where(
            StockLevel.sku_id == sku.id, StockLevel.warehouse_code == warehouse_code
        )
    )
    earliest_expiry: date | None = None
    if st is not None:
        batches = await sellable_batches_for_level(db, stock_level_id=st.id, min_days=min_days)
        for b in batches:
            if b.expiry_date is not None:
                earliest_expiry = b.expiry_date
                break

    attrs = prod.attrs_json or {}
    food_attrs = _food_attrs(prod)
    handling = prod.handling or []
    default_storage = (
        "chilled" if "chilled" in handling else "frozen" if "frozen" in handling else "ambient"
    )
    storage = str(food_attrs.get("storage") or default_storage).lower()
    if storage == "chilled":
        storage_text = str(await _get_setting(db, "food.tempText.chilled", "0–4°C"))
    elif storage == "frozen":
        storage_text = str(await _get_setting(db, "food.tempText.frozen", "−18°C or colder"))
    else:
        storage_text = DEFAULT_TEMP_TEXTS["ambient"]

    del_date = next_delivery_date or (today_ist() + timedelta(days=1))
    days_left = (earliest_expiry - del_date).days if earliest_expiry else None
    typical_days = food_attrs.get("typicalShelfLifeDays") or attrs.get("typicalShelfLifeDays")
    after_open = food_attrs.get("shelfLifeAfterOpening") or attrs.get("shelfLifeAfterOpening")

    return {
        "earliestExpiry": earliest_expiry.isoformat() if earliest_expiry else None,
        "daysLeftAtDelivery": days_left,
        "guaranteedMinDays": min_days,
        "storage": storage,
        "storageText": storage_text,
        "shelfLifeAfterOpening": after_open,
        "typicalShelfLifeDays": int(typical_days) if typical_days is not None else None,
        "requiresExpiry": requires_expiry(prod),
    }


async def run_expiry_status_daily_in_session(db: AsyncSession) -> dict[str, int]:
    """Daily 00:15 IST job: mark short_dated/expired batches and create disposal tasks."""
    today = today_ist()
    rows = (
        await db.execute(
            select(StockBatch, StockLevel, Sku, Product)
            .join(StockLevel, StockLevel.id == StockBatch.stock_level_id)
            .join(Sku, Sku.id == StockLevel.sku_id)
            .join(Product, Product.id == Sku.product_id)
            .where(
                StockBatch.qty > 0,
                StockBatch.expiry_date.is_not(None),
                StockBatch.status.in_(("active", "short_dated")),
            )
        )
    ).all()

    marked_short = 0
    marked_expired = 0
    total_expired_value = 0

    for batch, st, sku, prod in rows:
        if batch.expiry_date is None:
            continue
        if batch.expiry_date < today:
            if batch.status != "expired":
                batch.status = "expired"
                marked_expired += 1
            existing_task = await db.scalar(
                select(DisposalTask).where(DisposalTask.stock_batch_id == batch.id)
            )
            if existing_task is None:
                price_row = await db.scalar(select(Price).where(Price.sku_id == sku.id).limit(1))
                val = int(price_row.price_paise if price_row else 0) * int(batch.qty)
                total_expired_value += val
                db.add(
                    DisposalTask(
                        task_code=await next_business_code(db, "DSP"),
                        stock_batch_id=batch.id,
                        sku_id=sku.id,
                        warehouse_code=st.warehouse_code,
                        batch_no=batch.batch_no,
                        expiry_date=batch.expiry_date,
                        qty=batch.qty,
                        value_paise=val,
                        status="open",
                    )
                )
        else:
            min_days = await min_shelf_life_days(db, prod)
            if (
                min_days > 0
                and batch.expiry_date < today + timedelta(days=min_days)
                and batch.status != "short_dated"
            ):
                batch.status = "short_dated"
                marked_short += 1

    if marked_expired > 0:
        await enqueue_event(
            db,
            event_type="inventory.expiry_disposal",
            recipient_type="role",
            recipient_id="inventory_officer",
            link="/warehouse/quality",
            data={
                "count": marked_expired,
                "value": round(total_expired_value / 100),
            },
            channels=("in_app",),
            dedupe_key=f"expiry_disposal:{today.isoformat()}",
            source="real",
            notif_type="expiry_disposal_task",
        )

    await db.commit()
    return {"shortDated": marked_short, "expired": marked_expired}


async def get_expiry_summary(
    db: AsyncSession, *, warehouse_code: str = "wh-cbe-01"
) -> dict[str, Any]:
    today = today_ist()
    in_7 = today + timedelta(days=7)
    rows = (
        await db.execute(
            select(StockBatch, StockLevel, Sku)
            .join(StockLevel, StockLevel.id == StockBatch.stock_level_id)
            .join(Sku, Sku.id == StockLevel.sku_id)
            .where(StockLevel.warehouse_code == warehouse_code, StockBatch.qty > 0)
        )
    ).all()

    total_units = sum(int(b.qty) for b, _, _ in rows)
    expired_units = 0
    short_dated_units = 0
    expiring_7d_units = 0
    value_paise = 0

    for batch, _, sku in rows:
        is_exp = batch.status == "expired" or (
            batch.expiry_date is not None and batch.expiry_date < today
        )
        is_short = batch.status == "short_dated"
        is_7d = (
            batch.expiry_date is not None
            and today <= batch.expiry_date <= in_7
            and not is_exp
        )
        if is_exp:
            expired_units += int(batch.qty)
        elif is_short:
            short_dated_units += int(batch.qty)
        if is_7d:
            expiring_7d_units += int(batch.qty)
        if is_exp or is_short or is_7d:
            pr = await db.scalar(select(Price).where(Price.sku_id == sku.id).limit(1))
            value_paise += int(pr.price_paise if pr else 0) * int(batch.qty)

    affected = expired_units + short_dated_units + expiring_7d_units
    pct = round((affected / total_units) * 100, 1) if total_units > 0 else 0.0
    return {
        "warehouseCode": warehouse_code,
        "totalBatchUnits": total_units,
        "expiredUnits": expired_units,
        "shortDatedUnits": short_dated_units,
        "expiring7DaysUnits": expiring_7d_units,
        "valuePaise": value_paise,
        "pctOfStock": pct,
    }


async def list_disposal_tasks(
    db: AsyncSession, *, status: str | None = None
) -> list[dict[str, Any]]:
    stmt = select(DisposalTask).order_by(DisposalTask.created_at.desc())
    if status:
        stmt = stmt.where(DisposalTask.status == status)
    rows = (await db.scalars(stmt.limit(100))).all()
    return [
        {
            "id": str(r.id),
            "taskCode": r.task_code,
            "stockBatchId": str(r.stock_batch_id),
            "batchNo": r.batch_no,
            "expiryDate": r.expiry_date.isoformat() if r.expiry_date else None,
            "qty": r.qty,
            "valuePaise": r.value_paise,
            "status": r.status,
            "disposedQty": r.disposed_qty,
            "reason": r.reason,
        }
        for r in rows
    ]


async def complete_disposal_task(
    db: AsyncSession,
    *,
    task_id: UUID,
    disposed_qty: int,
    reason: str,
    photo_key: str | None,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    task = await db.get(DisposalTask, task_id)
    if task is None:
        raise AppError("NOT_FOUND", "Disposal task not found", http_status=404)
    if disposed_qty <= 0 or disposed_qty > task.qty:
        raise AppError("VALIDATION_ERROR", "Invalid disposal quantity", http_status=422)

    batch = await db.get(StockBatch, task.stock_batch_id)
    if batch is not None:
        batch.qty = max(0, batch.qty - disposed_qty)
        if batch.qty == 0:
            batch.status = "disposed"
        st = await db.get(StockLevel, batch.stock_level_id)
        if st is not None:
            st.on_hand = max(0, st.on_hand - disposed_qty)

    task.status = "done"
    task.disposed_qty = disposed_qty
    task.reason = reason.strip()
    task.photo_key = photo_key
    task.done_by = actor_id
    task.done_at = datetime.now(UTC)

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="inventory.disposal_done",
            entity="disposal_task",
            entity_code=task.task_code,
            after_state=json.dumps({"disposedQty": disposed_qty, "reason": reason}),
            reason=reason,
        )
    )
    await db.commit()
    return {"taskCode": task.task_code, "status": task.status, "disposedQty": task.disposed_qty}


async def override_pick_batch(
    db: AsyncSession,
    *,
    pick_line_id: UUID,
    batch_no: str,
    reason: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    pl = await db.get(PickingLine, pick_line_id)
    if pl is None:
        raise AppError("NOT_FOUND", "Picking line not found", http_status=404)
    oi = await db.get(OrderItem, pl.order_item_id)
    if oi is None:
        raise AppError("NOT_FOUND", "Order item not found", http_status=404)
    prev_batch = oi.batch_no
    oi.batch_no = batch_no.strip()
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="fulfilment.batch_override",
            entity="order_item",
            entity_code=oi.line_code,
            before_state=json.dumps({"batchNo": prev_batch}),
            after_state=json.dumps({"batchNo": oi.batch_no, "reason": reason}),
            reason=reason,
        )
    )
    await db.commit()
    return {"orderItemId": str(oi.id), "batchNo": oi.batch_no}
