from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, apply_warehouse_scope, assert_warehouse_scope
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.time import today_ist
from app.models.catalogue import Product, Sku
from app.models.governance import AuditLog
from app.models.inventory import (
    Bin,
    StockAdjustment,
    StockBatch,
    StockLevel,
    StockMovement,
    StockReservation,
)
from app.schemas.inventory import (
    AdjustmentDecideRequest,
    AdjustmentRequestCreate,
    MarkDamagedRequest,
    ReceiveGoodsRequest,
    ReorderLevelUpdateRequest,
)
from app.services.pricing_engine import get_effective_settings


def _available(st: StockLevel) -> int:
    return int(st.on_hand - st.reserved - st.picked - st.packed - st.damaged)


async def _emit_audit(
    db: AsyncSession,
    *,
    actor_id: str,
    actor_role: str,
    action: str,
    entity: str,
    entity_code: str,
    after_state: dict[str, Any] | None = None,
    reason: str = "",
) -> None:
    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor_id,
            actor_role=actor_role,
            action=action,
            entity=entity,
            entity_code=entity_code,
            after_state=json.dumps(after_state, default=str) if after_state else None,
            reason=reason or None,
        )
    )


async def get_public_availability(
    db: AsyncSession,
    *,
    sku_codes: list[str],
    warehouse_code: str = "wh-cbe-01",
) -> list[dict[str, Any]]:
    if not sku_codes:
        return []
    rows = (
        await db.execute(
            select(Sku.sku_code, Sku.sold_by_weight, StockLevel)
            .outerjoin(
                StockLevel,
                (StockLevel.sku_id == Sku.id) & (StockLevel.warehouse_code == warehouse_code),
            )
            .where(Sku.sku_code.in_(sku_codes), Sku.active.is_(True))
        )
    ).all()
    out: list[dict[str, Any]] = []
    for s_code, by_weight, st in rows:
        avail = _available(st) if st is not None else 0
        if avail <= 0:
            status_str, label = "out_of_stock", "Out of stock"
        elif by_weight and avail <= 5000:
            kg_txt = f"{avail / 1000:.2f}".rstrip("0").rstrip(".")
            status_str, label = "low_stock", f"Only {kg_txt} kg left"
        elif not by_weight and avail <= 5:
            status_str, label = "low_stock", f"Only {avail} left"
        else:
            status_str, label = "in_stock", None
        out.append(
            {
                "skuCode": s_code,
                "soldByWeight": bool(by_weight),
                "availableGrams": avail if by_weight else None,
                "inStock": avail > 0,
                "status": status_str,
                "lowStockLabel": label,
            }
        )
    return out


async def list_stock_overview(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    warehouse_code: str | None = None,
    department: str | None = None,
    low_stock: bool = False,
    out_of_stock: bool = False,
    limit: int = 100,
    offset: int = 0,
) -> dict[str, Any]:
    stmt = (
        select(StockLevel, Sku, Product)
        .join(Sku, Sku.id == StockLevel.sku_id)
        .join(Product, Product.id == Sku.product_id)
    )
    stmt = apply_warehouse_scope(stmt, StockLevel.warehouse_code, actor)
    if warehouse_code:
        assert_warehouse_scope(actor, warehouse_code)
        stmt = stmt.where(StockLevel.warehouse_code == warehouse_code)
    if department:
        stmt = stmt.where(Product.department == department)

    rows = (await db.execute(stmt.order_by(Sku.sku_code))).all()
    items: list[dict[str, Any]] = []
    for st, sku, prod in rows:
        avail = _available(st)
        if low_stock and avail > st.reorder_level:
            continue
        if out_of_stock and avail > 0:
            continue
        items.append(
            {
                "skuCode": sku.sku_code,
                "skuName": sku.sku_name,
                "barcode": sku.barcode,
                "productCode": prod.product_code,
                "department": prod.department,
                "warehouseCode": st.warehouse_code,
                "onHand": st.on_hand,
                "reserved": st.reserved,
                "picked": st.picked,
                "packed": st.packed,
                "damaged": st.damaged,
                "available": avail,
                "reorderLevel": st.reorder_level,
                "isLowStock": avail <= st.reorder_level,
            }
        )
    total = len(items)
    sliced = items[offset : offset + limit]
    return {
        "items": sliced,
        "nextCursor": str(offset + limit) if offset + limit < total else None,
        "total": total,
    }


async def get_sku_inventory_detail(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    sku_code: str,
    warehouse_code: str = "wh-cbe-01",
) -> dict[str, Any]:
    assert_warehouse_scope(actor, warehouse_code)
    sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
    if sku is None:
        raise AppError(code="NOT_FOUND", message="SKU not found", http_status=404)
    st = await db.scalar(
        select(StockLevel).where(
            StockLevel.sku_id == sku.id,
            StockLevel.warehouse_code == warehouse_code,
        )
    )
    if st is None:
        raise AppError(code="NOT_FOUND", message="Stock level not found", http_status=404)

    bin_row = await db.scalar(select(Bin).where(Bin.id == st.bin_id)) if st.bin_id else None
    batches = (
        await db.scalars(
            select(StockBatch)
            .where(StockBatch.stock_level_id == st.id)
            .order_by(StockBatch.expiry_date.asc().nullslast())
        )
    ).all()
    movements = (
        await db.scalars(
            select(StockMovement)
            .where(
                StockMovement.sku_id == sku.id,
                StockMovement.warehouse_code == warehouse_code,
            )
            .order_by(StockMovement.created_at.desc())
            .limit(20)
        )
    ).all()
    today = date.today()
    return {
        "skuCode": sku.sku_code,
        "skuName": sku.sku_name,
        "warehouseCode": st.warehouse_code,
        "binCode": bin_row.bin_code if bin_row else None,
        "onHand": st.on_hand,
        "reserved": st.reserved,
        "picked": st.picked,
        "packed": st.packed,
        "damaged": st.damaged,
        "available": _available(st),
        "reorderLevel": st.reorder_level,
        "batches": [
            {
                "batchNo": b.batch_no,
                "mfgDate": b.mfg_date.isoformat() if b.mfg_date else None,
                "expiryDate": b.expiry_date.isoformat() if b.expiry_date else None,
                "daysToExpiry": (b.expiry_date - today).days if b.expiry_date else None,
                "qty": b.qty,
            }
            for b in batches
        ],
        "recentMovements": [
            {
                "movementCode": m.movement_code,
                "qty": m.qty,
                "fromState": m.from_state,
                "toState": m.to_state,
                "reason": m.reason,
                "referenceCode": m.reference_code,
                "actorId": m.actor_id,
                "createdAt": m.created_at.isoformat(),
            }
            for m in movements
        ],
    }


async def list_movements(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    sku_code: str | None = None,
    warehouse_code: str | None = None,
    reason: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    stmt = select(StockMovement, Sku.sku_code).join(Sku, Sku.id == StockMovement.sku_id)
    stmt = apply_warehouse_scope(stmt, StockMovement.warehouse_code, actor)
    if warehouse_code:
        assert_warehouse_scope(actor, warehouse_code)
        stmt = stmt.where(StockMovement.warehouse_code == warehouse_code)
    if sku_code:
        stmt = stmt.where(Sku.sku_code == sku_code)
    if reason:
        stmt = stmt.where(StockMovement.reason == reason)

    rows = (await db.execute(stmt.order_by(StockMovement.created_at.desc()))).all()
    total = len(rows)
    sliced = rows[offset : offset + limit]
    return {
        "items": [
            {
                "movementCode": m.movement_code,
                "skuCode": sc,
                "warehouseCode": m.warehouse_code,
                "qty": m.qty,
                "fromState": m.from_state,
                "toState": m.to_state,
                "reason": m.reason,
                "referenceCode": m.reference_code,
                "actorId": m.actor_id,
                "createdAt": m.created_at.isoformat(),
            }
            for m, sc in sliced
        ],
        "nextCursor": str(offset + limit) if offset + limit < total else None,
        "total": total,
    }


async def list_expiring_batches(
    db: AsyncSession,
    redis: Redis | None,
    *,
    actor: PermissionActor,
    warehouse_code: str | None = None,
    expiring_soon: bool = False,
) -> list[dict[str, Any]]:
    settings_map = await get_effective_settings(db, redis)
    threshold_days = int(settings_map["inventoryRules"]["nearExpiryThresholdDays"])
    stmt = (
        select(StockBatch, StockLevel, Sku)
        .join(StockLevel, StockLevel.id == StockBatch.stock_level_id)
        .join(Sku, Sku.id == StockLevel.sku_id)
        .where(StockBatch.qty > 0, StockBatch.expiry_date.is_not(None))
    )
    stmt = apply_warehouse_scope(stmt, StockLevel.warehouse_code, actor)
    if warehouse_code:
        assert_warehouse_scope(actor, warehouse_code)
        stmt = stmt.where(StockLevel.warehouse_code == warehouse_code)
    rows = (await db.execute(stmt.order_by(StockBatch.expiry_date.asc()))).all()
    today = date.today()
    out: list[dict[str, Any]] = []
    for batch, st, sku in rows:
        days_left = (batch.expiry_date - today).days if batch.expiry_date else 999
        is_near = days_left <= threshold_days
        if expiring_soon and not is_near:
            continue
        out.append(
            {
                "skuCode": sku.sku_code,
                "skuName": sku.sku_name,
                "warehouseCode": st.warehouse_code,
                "batchNo": batch.batch_no,
                "expiryDate": batch.expiry_date.isoformat() if batch.expiry_date else None,
                "daysToExpiry": days_left,
                "nearExpiry": is_near,
                "qty": batch.qty,
            }
        )
    return out


async def receive_goods(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    body: ReceiveGoodsRequest,
) -> dict[str, Any]:
    assert_warehouse_scope(actor, body.warehouseCode)
    received_lines: list[dict[str, Any]] = []

    for ln in body.lines:
        if ln.skuCode:
            sku = await db.scalar(select(Sku).where(Sku.sku_code == ln.skuCode))
        elif ln.barcode:
            sku = await db.scalar(select(Sku).where(Sku.barcode == ln.barcode))
        else:
            raise AppError(
                code="VALIDATION_ERROR",
                message="Each receiving line requires skuCode or barcode",
                http_status=422,
            )
        if sku is None:
            raise AppError(code="NOT_FOUND", message="SKU not found", http_status=404)

        prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
        from app.services.expiry_service import min_shelf_life_days, requires_expiry

        if prod is not None and requires_expiry(prod) and (not ln.batchNo or not ln.expiryDate):
            raise AppError(
                code="EXPIRY_REQUIRED",
                message="Batch number and expiry date are required for food and beauty items",
                http_status=422,
            )
        if ln.expiryDate is not None:
            today = today_ist()
            if ln.expiryDate < today:
                raise AppError(
                    code="EXPIRED_STOCK",
                    message=f"Expired stock ({ln.expiryDate.isoformat()}) cannot be received",
                    http_status=422,
                )
            if prod is not None and requires_expiry(prod):
                min_days = await min_shelf_life_days(db, prod)
                days_left = (ln.expiryDate - today).days
                if days_left < min_days * 2:
                    if not ln.confirmShortShelfLife:
                        raise AppError(
                            code="SHORT_SHELF_LIFE_CONFIRM",
                            message=(
                                f"Only {days_left} days shelf life remaining "
                                f"(minimum recommended {min_days * 2} days); "
                                "pass confirmShortShelfLife=true to confirm"
                            ),
                            http_status=422,
                        )
                    await _emit_audit(
                        db,
                        actor_id=actor.employee_id,
                        actor_role=actor.role_code,
                        action="inventory.short_shelf_life_received",
                        entity="sku",
                        entity_code=sku.sku_code,
                        after_state={
                            "batchNo": ln.batchNo,
                            "expiryDate": ln.expiryDate.isoformat(),
                            "daysLeft": days_left,
                            "qty": ln.qty,
                        },
                        reason="Short shelf-life stock confirmed at receiving",
                    )

        st = await db.scalar(
            select(StockLevel)
            .where(StockLevel.sku_id == sku.id, StockLevel.warehouse_code == body.warehouseCode)
            .with_for_update()
        )
        if st is None:
            st = StockLevel(
                sku_id=sku.id,
                warehouse_code=body.warehouseCode,
                on_hand=0,
            )
            db.add(st)
            await db.flush()

        if ln.binCode:
            bin_row = await db.scalar(
                select(Bin).where(
                    Bin.warehouse_code == body.warehouseCode, Bin.bin_code == ln.binCode
                )
            )
            if bin_row is not None:
                st.bin_id = bin_row.id

        was_empty = st.on_hand - st.reserved - st.picked - st.packed - st.damaged <= 0
        st.on_hand += ln.qty
        st.version += 1
        if was_empty:
            from app.services.demand_service import notify_back_in_stock

            await notify_back_in_stock(db, sku_id=sku.id)

        if ln.batchNo:
            batch = await db.scalar(
                select(StockBatch).where(
                    StockBatch.stock_level_id == st.id, StockBatch.batch_no == ln.batchNo
                )
            )
            if batch is None:
                db.add(
                    StockBatch(
                        stock_level_id=st.id,
                        batch_no=ln.batchNo,
                        mfg_date=ln.mfgDate,
                        expiry_date=ln.expiryDate,
                        qty=ln.qty,
                    )
                )
            else:
                batch.qty += ln.qty

        mv_code = await next_business_code(db, "MOV")
        db.add(
            StockMovement(
                movement_code=mv_code,
                warehouse_code=body.warehouseCode,
                sku_id=sku.id,
                qty=ln.qty,
                from_state="onHand",
                to_state="available",
                reason="received",
                reference_code=body.referenceCode,
                actor_id=actor.employee_id,
            )
        )
        received_lines.append({"skuCode": sku.sku_code, "qty": ln.qty, "onHand": st.on_hand})

    await _emit_audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="inventory.goods_received",
        entity="warehouse",
        entity_code=body.warehouseCode,
        after_state={"referenceCode": body.referenceCode, "lines": received_lines},
        reason="Inbound goods received",
    )
    await db.commit()
    return {"warehouseCode": body.warehouseCode, "received": received_lines}


async def list_adjustments(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    warehouse_code: str | None = None,
    status: str | None = None,
) -> list[dict[str, Any]]:
    stmt = select(StockAdjustment, Sku.sku_code).join(Sku, Sku.id == StockAdjustment.sku_id)
    stmt = apply_warehouse_scope(stmt, StockAdjustment.warehouse_code, actor)
    if warehouse_code:
        assert_warehouse_scope(actor, warehouse_code)
        stmt = stmt.where(StockAdjustment.warehouse_code == warehouse_code)
    if status:
        stmt = stmt.where(StockAdjustment.status == status)
    rows = (await db.execute(stmt.order_by(StockAdjustment.created_at.desc()))).all()
    return [
        {
            "adjustmentCode": adj.adjustment_code,
            "warehouseCode": adj.warehouse_code,
            "skuCode": sc,
            "delta": adj.delta,
            "reason": adj.reason,
            "status": adj.status,
            "requestedBy": adj.requested_by,
            "decidedBy": adj.decided_by,
            "decisionNote": adj.decision_note,
            "createdAt": adj.created_at.isoformat(),
        }
        for adj, sc in rows
    ]


async def request_adjustment(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    body: AdjustmentRequestCreate,
) -> dict[str, Any]:
    if body.delta == 0:
        raise AppError(code="VALIDATION_ERROR", message="delta cannot be 0", http_status=422)
    assert_warehouse_scope(actor, body.warehouseCode)
    sku = await db.scalar(select(Sku).where(Sku.sku_code == body.skuCode))
    if sku is None:
        raise AppError(code="NOT_FOUND", message="SKU not found", http_status=404)

    adj_code = await next_business_code(db, "ADJ")
    adj = StockAdjustment(
        adjustment_code=adj_code,
        warehouse_code=body.warehouseCode,
        sku_id=sku.id,
        delta=body.delta,
        reason=body.reason,
        status="pending",
        requested_by=actor.employee_id,
    )
    db.add(adj)
    await _emit_audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="inventory.adjustment_requested",
        entity="stock_adjustment",
        entity_code=adj_code,
        after_state={"skuCode": sku.sku_code, "delta": body.delta},
        reason=body.reason,
    )
    await db.commit()
    return {"adjustmentCode": adj_code, "status": "pending"}


async def decide_adjustment(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    adjustment_code: str,
    body: AdjustmentDecideRequest,
) -> dict[str, Any]:
    adj = await db.scalar(
        select(StockAdjustment).where(StockAdjustment.adjustment_code == adjustment_code)
    )
    if adj is None:
        raise AppError(code="NOT_FOUND", message="Adjustment not found", http_status=404)
    assert_warehouse_scope(actor, adj.warehouse_code)

    if adj.status != "pending":
        raise AppError(
            code="INVALID_STATE",
            message=f"Adjustment is already {adj.status}",
            http_status=409,
        )
    if adj.requested_by == actor.employee_id:
        raise AppError(
            code="FORBIDDEN",
            message="Requester cannot approve or reject their own stock adjustment",
            http_status=403,
        )

    now = datetime.now(UTC)
    if body.approve:
        st = await db.scalar(
            select(StockLevel)
            .where(
                StockLevel.sku_id == adj.sku_id,
                StockLevel.warehouse_code == adj.warehouse_code,
            )
            .with_for_update()
        )
        if st is None:
            raise AppError(code="NOT_FOUND", message="Stock level not found", http_status=404)
        avail = _available(st)
        if avail + adj.delta < 0:
            raise AppError(
                code="OUT_OF_STOCK",
                message=f"Adjustment would make available stock negative (available={avail})",
                http_status=409,
            )
        st.on_hand += adj.delta
        st.version += 1
        adj.status = "approved"
        mv_code = await next_business_code(db, "MOV")
        db.add(
            StockMovement(
                movement_code=mv_code,
                warehouse_code=adj.warehouse_code,
                sku_id=adj.sku_id,
                qty=abs(adj.delta),
                from_state="onHand" if adj.delta > 0 else "available",
                to_state="available" if adj.delta > 0 else "onHand",
                reason="adjustment",
                reference_code=adj.adjustment_code,
                actor_id=actor.employee_id,
            )
        )
    else:
        adj.status = "rejected"

    adj.decided_by = actor.employee_id
    adj.decision_note = body.note
    adj.decided_at = now

    await _emit_audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action=f"inventory.adjustment_{adj.status}",
        entity="stock_adjustment",
        entity_code=adj.adjustment_code,
        after_state={"status": adj.status, "delta": adj.delta},
        reason=body.note or adj.reason,
    )
    await db.commit()
    return {"adjustmentCode": adj.adjustment_code, "status": adj.status}


async def mark_damaged_stock(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    body: MarkDamagedRequest,
) -> dict[str, Any]:
    assert_warehouse_scope(actor, body.warehouseCode)
    sku = await db.scalar(select(Sku).where(Sku.sku_code == body.skuCode))
    if sku is None:
        raise AppError(code="NOT_FOUND", message="SKU not found", http_status=404)

    st = await db.scalar(
        select(StockLevel)
        .where(StockLevel.sku_id == sku.id, StockLevel.warehouse_code == body.warehouseCode)
        .with_for_update()
    )
    if st is None:
        raise AppError(code="NOT_FOUND", message="Stock level not found", http_status=404)
    avail = _available(st)
    if avail < body.qty:
        raise AppError(
            code="OUT_OF_STOCK",
            message=f"Insufficient available stock for {sku.sku_code} (available={avail})",
            http_status=409,
        )
    st.damaged += body.qty
    st.version += 1
    mv_code = await next_business_code(db, "MOV")
    db.add(
        StockMovement(
            movement_code=mv_code,
            warehouse_code=body.warehouseCode,
            sku_id=sku.id,
            qty=body.qty,
            from_state="available",
            to_state="damaged",
            reason="damaged",
            reference_code=f"DMG-{sku.sku_code}",
            actor_id=actor.employee_id,
        )
    )
    await _emit_audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="inventory.marked_damaged",
        entity="sku",
        entity_code=sku.sku_code,
        after_state={"qty": body.qty, "damaged": st.damaged, "available": _available(st)},
        reason=body.reason,
    )
    await db.commit()
    return {"skuCode": sku.sku_code, "damaged": st.damaged, "available": _available(st)}


async def update_reorder_level(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    sku_code: str,
    body: ReorderLevelUpdateRequest,
) -> dict[str, Any]:
    assert_warehouse_scope(actor, body.warehouseCode)
    sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
    if sku is None:
        raise AppError(code="NOT_FOUND", message="SKU not found", http_status=404)
    st = await db.scalar(
        select(StockLevel).where(
            StockLevel.sku_id == sku.id, StockLevel.warehouse_code == body.warehouseCode
        )
    )
    if st is None:
        raise AppError(code="NOT_FOUND", message="Stock level not found", http_status=404)
    old = st.reorder_level
    st.reorder_level = body.reorderLevel
    await _emit_audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="inventory.reorder_level_updated",
        entity="sku",
        entity_code=sku.sku_code,
        after_state={"before": old, "after": body.reorderLevel},
        reason=body.reason,
    )
    await db.commit()
    return {"skuCode": sku.sku_code, "reorderLevel": st.reorder_level}


# ---------------------------------------------------------------------------
# Internal concurrency-safe reservation & fulfilment stock transitions
# ---------------------------------------------------------------------------


async def reserve_stock(
    db: AsyncSession,
    *,
    order_code: str,
    warehouse_code: str,
    lines: list[tuple[UUID, int]],
    ttl_seconds: int = 900,
    actor_id: str = "system",
    source: str = "real",
) -> None:
    """Atomically reserve all requested (sku_id, qty) lines or raise OUT_OF_STOCK."""
    ordered = sorted(lines, key=lambda pair: str(pair[0]))
    sku_ids = [sid for sid, _ in ordered]
    locked_rows = (
        await db.scalars(
            select(StockLevel)
            .where(StockLevel.sku_id.in_(sku_ids), StockLevel.warehouse_code == warehouse_code)
            .order_by(StockLevel.sku_id)
            .with_for_update()
        )
    ).all()
    by_sku = {r.sku_id: r for r in locked_rows}
    sku_codes = dict(
        (await db.execute(select(Sku.id, Sku.sku_code).where(Sku.id.in_(sku_ids)))).all()
    )

    for sid, qty in ordered:
        st = by_sku.get(sid)
        avail = _available(st) if st is not None else 0
        if st is None or avail < qty:
            code = sku_codes.get(sid, str(sid))
            raise AppError(
                code="OUT_OF_STOCK",
                message=f"Insufficient stock for {code} (available={avail}, requested={qty})",
                http_status=409,
            )

    # Enforce sellable batch stock (non-expired, non-short-dated, non-held)
    from app.services.expiry_service import sellable_stock

    for sid, qty in ordered:
        st = by_sku[sid]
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
        if total_batches > 0:
            sellable = await sellable_stock(db, sku_id=sid, warehouse_code=warehouse_code)
            if sellable < qty:
                code = sku_codes.get(sid, str(sid))
                raise AppError(
                    code="OUT_OF_STOCK",
                    message=f"Insufficient shelf-life stock for {code}",
                    http_status=409,
                )

    expires_at = datetime.now(UTC) + timedelta(seconds=ttl_seconds)
    for sid, qty in ordered:
        st = by_sku[sid]
        st.reserved += qty
        st.version += 1
        db.add(
            StockReservation(
                source=source,
                order_code=order_code,
                warehouse_code=warehouse_code,
                sku_id=sid,
                qty=qty,
                expires_at=expires_at,
            )
        )
        mv_code = await next_business_code(db, "MOV")
        db.add(
            StockMovement(
                movement_code=mv_code,
                source=source,
                warehouse_code=warehouse_code,
                sku_id=sid,
                qty=qty,
                from_state="available",
                to_state="reserved",
                reason="reserved",
                reference_code=order_code,
                actor_id=actor_id,
            )
        )
    await db.flush()


async def release_reservation(
    db: AsyncSession,
    *,
    order_code: str,
    actor_id: str = "system",
) -> int:
    rows = (
        await db.scalars(
            select(StockReservation)
            .where(
                StockReservation.order_code == order_code, StockReservation.released_at.is_(None)
            )
            .order_by(StockReservation.sku_id)
            .with_for_update()
        )
    ).all()
    if not rows:
        return 0

    now = datetime.now(UTC)
    for res in rows:
        st = await db.scalar(
            select(StockLevel)
            .where(StockLevel.sku_id == res.sku_id, StockLevel.warehouse_code == res.warehouse_code)
            .with_for_update()
        )
        if st is not None:
            st.reserved = max(0, st.reserved - res.qty)
            st.version += 1
        res.released_at = now
        mv_code = await next_business_code(db, "MOV")
        db.add(
            StockMovement(
                movement_code=mv_code,
                source=res.source,
                warehouse_code=res.warehouse_code,
                sku_id=res.sku_id,
                qty=res.qty,
                from_state="reserved",
                to_state="available",
                reason="released",
                reference_code=order_code,
                actor_id=actor_id,
            )
        )
    await db.flush()
    return len(rows)


async def move_reserved_to_picked(
    db: AsyncSession,
    *,
    order_code: str,
    warehouse_code: str,
    sku_id: UUID,
    qty: int,
    actor_id: str,
) -> None:
    st = await db.scalar(
        select(StockLevel)
        .where(StockLevel.sku_id == sku_id, StockLevel.warehouse_code == warehouse_code)
        .with_for_update()
    )
    if st is None or st.reserved < qty:
        raise AppError(code="INVALID_STATE", message="Insufficient reserved stock", http_status=409)
    st.reserved -= qty
    st.picked += qty
    st.version += 1
    await db.execute(
        update(StockReservation)
        .where(
            StockReservation.order_code == order_code,
            StockReservation.sku_id == sku_id,
            StockReservation.released_at.is_(None),
        )
        .values(released_at=datetime.now(UTC))
    )
    mv_code = await next_business_code(db, "MOV")
    db.add(
        StockMovement(
            movement_code=mv_code,
            warehouse_code=warehouse_code,
            sku_id=sku_id,
            qty=qty,
            from_state="reserved",
            to_state="picked",
            reason="picked",
            reference_code=order_code,
            actor_id=actor_id,
        )
    )


async def move_picked_to_packed(
    db: AsyncSession,
    *,
    order_code: str,
    warehouse_code: str,
    sku_id: UUID,
    qty: int,
    actor_id: str,
) -> None:
    st = await db.scalar(
        select(StockLevel)
        .where(StockLevel.sku_id == sku_id, StockLevel.warehouse_code == warehouse_code)
        .with_for_update()
    )
    if st is None or st.picked < qty:
        raise AppError(code="INVALID_STATE", message="Insufficient picked stock", http_status=409)
    st.picked -= qty
    st.packed += qty
    st.version += 1
    mv_code = await next_business_code(db, "MOV")
    db.add(
        StockMovement(
            movement_code=mv_code,
            warehouse_code=warehouse_code,
            sku_id=sku_id,
            qty=qty,
            from_state="picked",
            to_state="packed",
            reason="packed",
            reference_code=order_code,
            actor_id=actor_id,
        )
    )


async def complete_sale(
    db: AsyncSession,
    *,
    order_code: str,
    warehouse_code: str,
    sku_id: UUID,
    qty: int,
    actor_id: str,
) -> None:
    st = await db.scalar(
        select(StockLevel)
        .where(StockLevel.sku_id == sku_id, StockLevel.warehouse_code == warehouse_code)
        .with_for_update()
    )
    if st is None or st.packed < qty or st.on_hand < qty:
        raise AppError(code="INVALID_STATE", message="Insufficient packed stock", http_status=409)
    st.packed -= qty
    st.on_hand -= qty
    st.version += 1
    mv_code = await next_business_code(db, "MOV")
    db.add(
        StockMovement(
            movement_code=mv_code,
            warehouse_code=warehouse_code,
            sku_id=sku_id,
            qty=qty,
            from_state="packed",
            to_state="sold",
            reason="dispatched",
            reference_code=order_code,
            actor_id=actor_id,
        )
    )


async def restock_return(
    db: AsyncSession,
    *,
    return_code: str,
    warehouse_code: str,
    sku_id: UUID,
    qty: int,
    actor_id: str,
) -> None:
    st = await db.scalar(
        select(StockLevel)
        .where(StockLevel.sku_id == sku_id, StockLevel.warehouse_code == warehouse_code)
        .with_for_update()
    )
    if st is None:
        raise AppError(code="NOT_FOUND", message="Stock level not found", http_status=404)
    st.on_hand += qty
    st.version += 1
    mv_code = await next_business_code(db, "MOV")
    db.add(
        StockMovement(
            movement_code=mv_code,
            warehouse_code=warehouse_code,
            sku_id=sku_id,
            qty=qty,
            from_state="onHand",
            to_state="available",
            reason="returned",
            reference_code=return_code,
            actor_id=actor_id,
        )
    )
