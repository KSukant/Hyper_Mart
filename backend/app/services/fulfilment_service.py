from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.masking import mask_address, mask_name
from app.models.catalogue import Price, Product, Sku
from app.models.fulfilment import (
    Package,
    PackageItem,
    PackingTask,
    PickingLine,
    PickingTask,
    QcInspection,
    QcResult,
)
from app.models.governance import AuditLog
from app.models.identity import Staff
from app.models.inventory import StockLevel
from app.models.orders import Order, OrderItem, OrderStatusHistory
from app.models.payments import Payment
from app.models.support import CaseMessage, SupportCase
from app.services.inventory_service import (
    move_picked_to_packed,
    move_reserved_to_picked,
    release_reservation,
)
from app.services.refund_service import create_refund

_IST = timezone(timedelta(hours=5, minutes=30))


def _current_fy(dt: datetime) -> str:
    ist = (dt if dt.tzinfo else dt.replace(tzinfo=UTC)).astimezone(_IST)
    y = ist.year % 100
    if ist.month >= 4:
        return f"{y:02d}{(y + 1) % 100:02d}"
    return f"{(y - 1) % 100:02d}{y:02d}"


def _round_whole_rupees_paise(paise_exact: Decimal) -> int:
    rupees = (paise_exact / Decimal(100)).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return int(rupees) * 100


# =====================================================================
# PICKING (5C.2)
# =====================================================================


async def list_warehouse_pick_tasks(
    db: AsyncSession,
    *,
    warehouse_code: str | None,
    status_filter: str | None = None,
) -> list[dict[str, Any]]:
    conds: list[Any] = []
    if warehouse_code is not None:
        conds.append(PickingTask.warehouse_code == warehouse_code)
    if status_filter:
        conds.append(PickingTask.status == status_filter.strip())

    rows = (
        await db.execute(
            select(PickingTask, Order)
            .join(Order, Order.id == PickingTask.order_id)
            .where(*conds)
            .order_by(Order.slot_date.asc(), Order.slot_code.asc(), PickingTask.created_at.asc())
        )
    ).all()
    return [
        {
            "taskCode": t.task_code,
            "orderCode": o.order_code,
            "warehouseCode": t.warehouse_code,
            "assignedTo": t.assigned_to,
            "status": t.status,
            "slot": {"date": o.slot_date.isoformat(), "code": o.slot_code},
            "startedAt": t.started_at.isoformat() if t.started_at else None,
            "completedAt": t.completed_at.isoformat() if t.completed_at else None,
        }
        for t, o in rows
    ]


async def assign_pick_task(
    db: AsyncSession,
    *,
    task_code: str,
    picker_employee_id: str,
    scoped_warehouse: str | None,
    actor_id: str,
    actor_role: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    conds: list[Any] = [PickingTask.task_code == task_code]
    if scoped_warehouse is not None:
        conds.append(PickingTask.warehouse_code == scoped_warehouse)

    task = (
        await db.execute(select(PickingTask).where(*conds).with_for_update())
    ).scalar_one_or_none()
    if task is None:
        raise AppError("NOT_FOUND", "Picking task not found", http_status=404)
    if task.status == "completed":
        raise AppError("INVALID_TASK_STATE", "Completed task cannot be reassigned", http_status=409)

    picker = await db.scalar(
        select(Staff).where(Staff.employee_id == picker_employee_id.strip(), Staff.active.is_(True))
    )
    if picker is None or picker.role_code != "picker":
        raise AppError("NOT_FOUND", "Active picker not found", http_status=404)
    if picker.warehouse_code and picker.warehouse_code != task.warehouse_code:
        raise AppError(
            "VALIDATION_ERROR", "Picker belongs to a different warehouse", http_status=422
        )

    prev = task.assigned_to
    task.assigned_to = picker.employee_id
    if task.status == "unassigned":
        task.status = "assigned"

    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=task.source,
            actor_id=actor_id,
            actor_role=actor_role,
            action="picking.assign",
            entity="picking_task",
            entity_code=task.task_code,
            before_state=json.dumps({"assignedTo": prev}),
            after_state=json.dumps({"assignedTo": picker.employee_id, "status": task.status}),
            at=now,
        )
    )
    return {"taskCode": task.task_code, "assignedTo": task.assigned_to, "status": task.status}


async def _get_owned_pick_task(
    db: AsyncSession, *, task_code: str, picker_id: str, lock: bool = True
) -> tuple[PickingTask, Order]:
    q = (
        select(PickingTask, Order)
        .join(Order, Order.id == PickingTask.order_id)
        .where(PickingTask.task_code == task_code, PickingTask.assigned_to == picker_id)
    )
    if lock:
        q = q.with_for_update()
    row = (await db.execute(q)).first()
    if row is None:
        raise AppError("NOT_FOUND", "Picking task not found", http_status=404)
    return row[0], row[1]


async def get_my_pick_tasks(db: AsyncSession, *, picker_id: str) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(PickingTask, Order)
            .join(Order, Order.id == PickingTask.order_id)
            .where(PickingTask.assigned_to == picker_id)
            .order_by(Order.slot_date.asc(), Order.slot_code.asc())
        )
    ).all()
    result: list[dict[str, Any]] = []
    for t, o in rows:
        lines = (
            await db.execute(
                select(PickingLine, OrderItem, Sku)
                .join(OrderItem, OrderItem.id == PickingLine.order_item_id)
                .join(Sku, Sku.id == OrderItem.sku_id)
                .where(PickingLine.picking_task_id == t.id)
                .order_by(OrderItem.line_code.asc())
            )
        ).all()
        result.append(
            {
                "taskCode": t.task_code,
                "orderCode": o.order_code,
                "status": t.status,
                "substitutionPref": o.substitution_pref,
                "slot": {"date": o.slot_date.isoformat(), "code": o.slot_code},
                "lines": [
                    {
                        "lineCode": oi.line_code,
                        "skuCode": s.sku_code,
                        "barcode": s.barcode,
                        "name": oi.name,
                        "binCode": pl.bin_code,
                        "requiredQty": pl.required_qty,
                        "pickedQty": pl.picked_qty,
                        "shortQty": pl.short_qty,
                        "soldByWeight": oi.sold_by_weight,
                        "estimatedWeightGrams": oi.estimated_weight_grams,
                        "actualWeightGrams": pl.actual_weight_grams,
                    }
                    for pl, oi, s in lines
                ],
            }
        )
    return result


async def start_pick_task(
    db: AsyncSession,
    *,
    task_code: str,
    picker_id: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    task, order = await _get_owned_pick_task(db, task_code=task_code, picker_id=picker_id)
    if task.status == "in_progress":
        return {"taskCode": task.task_code, "status": task.status, "orderStatus": order.status}
    if task.status != "assigned":
        raise AppError(
            "INVALID_TASK_STATE", f"Cannot start task from '{task.status}'", http_status=409
        )

    task.status = "in_progress"
    task.started_at = now
    prev_order_status = order.status
    if order.status == "released":
        order.status = "picking"
        db.add(
            OrderStatusHistory(
                source=order.source,
                order_id=order.id,
                from_status=prev_order_status,
                to_status="picking",
                actor_id=picker_id,
                actor_role="picker",
                note=f"Picking started ({task.task_code})",
                at=now,
            )
        )
    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=picker_id,
            actor_role="picker",
            action="picking.start",
            entity="picking_task",
            entity_code=task.task_code,
            after_state=json.dumps({"status": "in_progress", "orderStatus": order.status}),
            at=now,
        )
    )
    return {"taskCode": task.task_code, "status": task.status, "orderStatus": order.status}


async def scan_pick_item(
    db: AsyncSession,
    *,
    task_code: str,
    picker_id: str,
    code: str,
    qty: int = 1,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    task, order = await _get_owned_pick_task(db, task_code=task_code, picker_id=picker_id)
    if task.status != "in_progress":
        raise AppError(
            "INVALID_TASK_STATE", "Picking task must be in_progress to scan", http_status=409
        )

    cleaned = code.strip()
    sku = await db.scalar(select(Sku).where((Sku.barcode == cleaned) | (Sku.sku_code == cleaned)))
    if sku is None:
        audit_code = await next_business_code(db, "AUD", pad=5)
        db.add(
            AuditLog(
                audit_code=audit_code,
                source=order.source,
                actor_id=picker_id,
                actor_role="picker",
                action="picking.wrong_scan",
                entity="picking_task",
                entity_code=task.task_code,
                reason=f"Unknown barcode/SKU scanned: {cleaned[:64]}",
                at=now,
            )
        )
        await db.commit()
        raise AppError(
            "WRONG_ITEM_SCANNED", f"Scanned code '{cleaned}' is not in this task", http_status=400
        )

    row = (
        await db.execute(
            select(PickingLine, OrderItem)
            .join(OrderItem, OrderItem.id == PickingLine.order_item_id)
            .where(PickingLine.picking_task_id == task.id, OrderItem.sku_id == sku.id)
            .with_for_update()
        )
    ).first()
    if row is None:
        audit_code = await next_business_code(db, "AUD", pad=5)
        db.add(
            AuditLog(
                audit_code=audit_code,
                source=order.source,
                actor_id=picker_id,
                actor_role="picker",
                action="picking.wrong_scan",
                entity="picking_task",
                entity_code=task.task_code,
                reason=f"Unexpected SKU scanned: {sku.sku_code}",
                at=now,
            )
        )
        await db.commit()
        raise AppError(
            "WRONG_ITEM_SCANNED", f"Item '{sku.sku_code}' is not in this pick task", http_status=400
        )

    pl, oi = row
    remaining = pl.required_qty - pl.picked_qty - pl.short_qty
    if qty > remaining:
        raise AppError(
            "QTY_EXCEEDS_REQUIRED",
            f"Only {remaining} unit(s) remaining to pick for {sku.sku_code}",
            http_status=422,
        )

    pl.picked_qty += qty
    oi.picked_qty += qty
    oi.scanned_at_pick = True

    return {
        "lineCode": oi.line_code,
        "skuCode": sku.sku_code,
        "pickedQty": pl.picked_qty,
        "requiredQty": pl.required_qty,
        "shortQty": pl.short_qty,
    }


async def record_pick_weight(
    db: AsyncSession,
    *,
    task_code: str,
    picker_id: str,
    line_code: str,
    actual_weight_grams: int,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    task, order = await _get_owned_pick_task(db, task_code=task_code, picker_id=picker_id)
    if task.status != "in_progress":
        raise AppError("INVALID_TASK_STATE", "Task must be in_progress", http_status=409)

    row = (
        await db.execute(
            select(PickingLine, OrderItem)
            .join(OrderItem, OrderItem.id == PickingLine.order_item_id)
            .where(PickingLine.picking_task_id == task.id, OrderItem.line_code == line_code)
            .with_for_update()
        )
    ).first()
    if row is None:
        raise AppError("NOT_FOUND", "Picking line not found", http_status=404)
    pl, oi = row
    if not oi.sold_by_weight or not oi.estimated_weight_grams:
        raise AppError("VALIDATION_ERROR", "Item is not sold by variable weight", http_status=422)

    qty_basis = pl.picked_qty if pl.picked_qty > 0 else pl.required_qty
    expected_grams = oi.estimated_weight_grams * qty_basis
    if abs(actual_weight_grams - expected_grams) * 10 > expected_grams:
        raise AppError(
            "WEIGHT_OUT_OF_TOLERANCE",
            "Actual weight is outside ±10% of ordered weight; re-pick required",
            http_status=422,
            details={"expectedGrams": expected_grams, "actualGrams": actual_weight_grams},
        )

    pl.actual_weight_grams = actual_weight_grams
    oi.actual_weight_grams = actual_weight_grams
    oi.item_status = "weight_adjusted"

    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=picker_id,
            actor_role="picker",
            action="picking.weight_recorded",
            entity="order_item",
            entity_code=oi.line_code,
            after_state=json.dumps(
                {"expectedGrams": expected_grams, "actualGrams": actual_weight_grams}
            ),
            at=now,
        )
    )
    return {
        "lineCode": oi.line_code,
        "expectedGrams": expected_grams,
        "actualGrams": actual_weight_grams,
        "itemStatus": oi.item_status,
    }


async def report_pick_shortage(
    db: AsyncSession,
    *,
    task_code: str,
    picker_id: str,
    line_code: str,
    short_qty: int,
    reason: str,
    substitute_sku_code: str | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    task, order = await _get_owned_pick_task(db, task_code=task_code, picker_id=picker_id)
    if task.status != "in_progress":
        raise AppError("INVALID_TASK_STATE", "Task must be in_progress", http_status=409)

    row = (
        await db.execute(
            select(PickingLine, OrderItem)
            .join(OrderItem, OrderItem.id == PickingLine.order_item_id)
            .where(PickingLine.picking_task_id == task.id, OrderItem.line_code == line_code)
            .with_for_update()
        )
    ).first()
    if row is None:
        raise AppError("NOT_FOUND", "Picking line not found", http_status=404)
    pl, oi = row

    if short_qty <= 0 or pl.picked_qty + pl.short_qty + short_qty > pl.required_qty:
        raise AppError("VALIDATION_ERROR", "Invalid shortage quantity", http_status=422)

    pl.short_qty += short_qty
    pl.short_reason = reason.strip()
    oi.short_qty += short_qty
    oi.short_reason = reason.strip()

    pref = order.substitution_pref
    action_taken = pref
    support_case_code: str | None = None
    sub_sku_used: str | None = None

    if pref == "substitute_similar":
        orig_sku = await db.scalar(select(Sku).where(Sku.id == oi.sku_id))
        orig_prod = (
            await db.scalar(select(Product).where(Product.id == orig_sku.product_id))
            if orig_sku
            else None
        )
        if substitute_sku_code:
            sub_sku = await db.scalar(
                select(Sku).where(Sku.sku_code == substitute_sku_code.strip())
            )
        else:
            # Find same-category in-stock SKU with price <= original unit_price_paise
            sub_sku = await db.scalar(
                select(Sku)
                .join(Product, Product.id == Sku.product_id)
                .join(
                    StockLevel,
                    (StockLevel.sku_id == Sku.id)
                    & (StockLevel.warehouse_code == order.warehouse_code),
                )
                .join(Price, (Price.sku_id == Sku.id) & (Price.city_code == order.city_code))
                .where(
                    Product.category_code == (orig_prod.category_code if orig_prod else ""),
                    Sku.id != oi.sku_id,
                    Sku.active.is_(True),
                    (
                        StockLevel.on_hand
                        - StockLevel.reserved
                        - StockLevel.picked
                        - StockLevel.packed
                        - StockLevel.damaged
                    )
                    >= short_qty,
                    Price.price_paise <= oi.unit_price_paise,
                )
                .limit(1)
            )
        if sub_sku is not None:
            sub_price = await db.scalar(
                select(Price).where(Price.sku_id == sub_sku.id, Price.city_code == order.city_code)
            )
            if sub_price and sub_price.price_paise > oi.unit_price_paise:
                raise AppError(
                    "SUBSTITUTE_PRICE_TOO_HIGH",
                    "Substitute item cannot cost more than original item",
                    http_status=422,
                )
            sub_sku_used = sub_sku.sku_code
            oi.item_status = "substituted"
            oi.short_reason = f"Substituted with {sub_sku_used}: {reason.strip()}"
        else:
            oi.item_status = "short_picked"
            action_taken = "cancel_item"
    elif pref == "call_me":
        oi.item_status = "short_picked"
        task.status = "blocked"
        prev_ord = order.status
        order.status = "on_hold"
        case_code = await next_business_code(db, "CASE", pad=4)
        sc = SupportCase(
            case_code=case_code,
            source=order.source,
            customer_id=order.customer_id,
            order_id=order.id,
            category="shortage_call_me",
            priority="high",
            status="open",
        )
        db.add(sc)
        await db.flush()
        db.add(
            CaseMessage(
                source=order.source,
                case_id=sc.id,
                author_id=picker_id,
                author_role="picker",
                internal=True,
                body=(
                    f"Item {oi.name} short by {short_qty} ({reason.strip()}). "
                    "Customer requested call."
                ),
            )
        )
        db.add(
            OrderStatusHistory(
                source=order.source,
                order_id=order.id,
                from_status=prev_ord,
                to_status="on_hold",
                actor_id=picker_id,
                actor_role="picker",
                note=f"Shortage call-me hold ({case_code})",
                at=now,
            )
        )
        from app.services.notification_service import enqueue_event

        await enqueue_event(
            db,
            event_type="shortage.call_me",
            recipient_type="role",
            target_role="support_agent",
            warehouse_code=order.warehouse_code,
            entity_code=order.order_code,
            link=f"/support/cases/{case_code}",
            data={"orderCode": order.order_code, "caseCode": case_code},
            channels=("in_app",),
            dedupe_key=f"shortage-call-me:{order.order_code}:{oi.line_code}",
            source=order.source,
            at=now,
        )
        support_case_code = case_code
    else:
        oi.item_status = "cancelled" if pl.picked_qty == 0 else "short_picked"
        from app.models.identity import Customer
        from app.services.notification_service import (
            enqueue_event,
            notification_target_for_customer,
        )

        cust = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
        if cust is not None:
            await enqueue_event(
                db,
                event_type="order.shortage",
                recipient_type="customer",
                recipient_id=notification_target_for_customer(cust),
                entity_code=order.order_code,
                link=f"/orders/{order.order_code}",
                data={
                    "orderCode": order.order_code,
                    "message": f"Item unavailable in {order.order_code}; adjusted before packing.",
                },
                channels=("in_app", "email"),
                dedupe_key=f"shortage-apology:{order.order_code}:{oi.line_code}",
                source=order.source,
                at=now,
            )

    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=picker_id,
            actor_role="picker",
            action="picking.shortage",
            entity="order_item",
            entity_code=oi.line_code,
            after_state=json.dumps(
                {
                    "shortQty": pl.short_qty,
                    "action": action_taken,
                    "substituteSku": sub_sku_used,
                    "supportCase": support_case_code,
                }
            ),
            reason=reason.strip(),
            at=now,
        )
    )
    return {
        "lineCode": oi.line_code,
        "shortQty": pl.short_qty,
        "itemStatus": oi.item_status,
        "actionTaken": action_taken,
        "substituteSku": sub_sku_used,
        "supportCaseCode": support_case_code,
    }


async def complete_pick_task(
    db: AsyncSession,
    *,
    task_code: str,
    picker_id: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    task, order = await _get_owned_pick_task(db, task_code=task_code, picker_id=picker_id)
    if task.status == "completed":
        pack_task = await db.scalar(select(PackingTask).where(PackingTask.order_id == order.id))
        return {
            "taskCode": task.task_code,
            "status": "completed",
            "orderStatus": order.status,
            "packingTaskCode": pack_task.task_code if pack_task else None,
            "idempotent": True,
        }
    if task.status != "in_progress":
        raise AppError(
            "INVALID_TASK_STATE", f"Cannot complete task in '{task.status}'", http_status=409
        )

    rows = (
        await db.execute(
            select(PickingLine, OrderItem)
            .join(OrderItem, OrderItem.id == PickingLine.order_item_id)
            .where(PickingLine.picking_task_id == task.id)
        )
    ).all()
    for pl, oi in rows:
        if pl.picked_qty + pl.short_qty != pl.required_qty:
            raise AppError(
                "PICKING_INCOMPLETE",
                f"Line {oi.line_code} has remaining unpicked quantity",
                http_status=422,
            )

    picked_lines = sorted(
        [
            (
                oi.sku_id,
                oi.estimated_weight_grams
                if (oi.sold_by_weight and oi.estimated_weight_grams and pl.picked_qty > 0)
                else pl.picked_qty,
            )
            for pl, oi in rows
            if pl.picked_qty > 0
        ],
        key=lambda x: str(x[0]),
    )
    for sku_id, qty in picked_lines:
        await move_reserved_to_picked(
            db,
            order_code=order.order_code,
            warehouse_code=order.warehouse_code,
            sku_id=sku_id,
            qty=qty,
            actor_id=picker_id,
        )
    # Release any short_qty back to available
    short_total = sum(pl.short_qty for pl, _ in rows)
    if short_total > 0:
        await release_reservation(db, order_code=order.order_code, actor_id=picker_id)

    task.status = "completed"
    task.completed_at = now
    task.completed_by = picker_id

    prev = order.status
    order.status = "picked"

    pack_code = await next_business_code(db, "PAK", pad=4)
    pack_task = PackingTask(
        task_code=pack_code,
        source=order.source,
        order_id=order.id,
        warehouse_code=order.warehouse_code,
        status="pending",
    )
    db.add(pack_task)

    db.add(
        OrderStatusHistory(
            source=order.source,
            order_id=order.id,
            from_status=prev,
            to_status="picked",
            actor_id=picker_id,
            actor_role="picker",
            note=f"Picking completed ({task.task_code})",
            at=now,
        )
    )
    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=picker_id,
            actor_role="picker",
            action="picking.complete",
            entity="picking_task",
            entity_code=task.task_code,
            after_state=json.dumps({"orderStatus": "picked", "packingTaskCode": pack_code}),
            at=now,
        )
    )
    return {
        "taskCode": task.task_code,
        "status": "completed",
        "orderStatus": "picked",
        "packingTaskCode": pack_code,
        "idempotent": False,
    }


# =====================================================================
# PACKING (5C.3)
# =====================================================================


async def assign_pack_task(
    db: AsyncSession,
    *,
    task_code: str,
    packer_employee_id: str,
    scoped_warehouse: str | None,
    actor_id: str,
    actor_role: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    conds: list[Any] = [PackingTask.task_code == task_code]
    if scoped_warehouse is not None:
        conds.append(PackingTask.warehouse_code == scoped_warehouse)
    task = (
        await db.execute(select(PackingTask).where(*conds).with_for_update())
    ).scalar_one_or_none()
    if task is None:
        raise AppError("NOT_FOUND", "Packing task not found", http_status=404)

    packer = await db.scalar(
        select(Staff).where(Staff.employee_id == packer_employee_id.strip(), Staff.active.is_(True))
    )
    if packer is None or packer.role_code != "packer":
        raise AppError("NOT_FOUND", "Active packer not found", http_status=404)

    task.assigned_to = packer.employee_id
    if task.status in ("pending", "unassigned"):
        task.status = "assigned"

    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=task.source,
            actor_id=actor_id,
            actor_role=actor_role,
            action="packing.assign",
            entity="packing_task",
            entity_code=task.task_code,
            after_state=json.dumps({"assignedTo": packer.employee_id, "status": task.status}),
            at=now,
        )
    )
    return {"taskCode": task.task_code, "assignedTo": task.assigned_to, "status": task.status}


async def _get_owned_pack_task(
    db: AsyncSession, *, task_code: str, packer_id: str, lock: bool = True
) -> tuple[PackingTask, Order]:
    q = (
        select(PackingTask, Order)
        .join(Order, Order.id == PackingTask.order_id)
        .where(PackingTask.task_code == task_code, PackingTask.assigned_to == packer_id)
    )
    if lock:
        q = q.with_for_update()
    row = (await db.execute(q)).first()
    if row is None:
        raise AppError("NOT_FOUND", "Packing task not found", http_status=404)
    return row[0], row[1]


async def _order_lines_and_packages(
    db: AsyncSession, order: Order
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Order lines (with picked/packed progress) and packages, for packer and QC desks."""
    item_rows = (
        await db.execute(
            select(OrderItem, Sku)
            .join(Sku, Sku.id == OrderItem.sku_id)
            .where(OrderItem.order_id == order.id)
            .order_by(OrderItem.line_code.asc())
        )
    ).all()
    lines = [
        {
            "lineCode": oi.line_code,
            "skuCode": s.sku_code,
            "barcode": s.barcode,
            "name": oi.name,
            "requiredQty": oi.qty_ordered,
            "pickedQty": oi.picked_qty,
            "packedQty": oi.scanned_at_pack_qty,
            "itemStatus": oi.item_status,
        }
        for oi, s in item_rows
        if oi.item_status != "cancelled"
    ]
    code_by_item = {oi.id: oi.line_code for oi, _ in item_rows}
    pkg_rows = (
        (
            await db.execute(
                select(Package).where(Package.order_id == order.id).order_by(Package.sequence.asc())
            )
        )
        .scalars()
        .all()
    )
    packages: list[dict[str, Any]] = []
    for pkg in pkg_rows:
        entries = (
            (await db.execute(select(PackageItem).where(PackageItem.package_id == pkg.id)))
            .scalars()
            .all()
        )
        packages.append(
            {
                "packageCode": pkg.package_code,
                "sequence": pkg.sequence,
                "packagingType": pkg.packaging_type,
                "weightKg": float(pkg.weight_kg),
                "labelPrinted": pkg.label_printed,
                "items": [
                    {"lineCode": code_by_item.get(e.order_item_id, ""), "qty": e.qty}
                    for e in entries
                ],
            }
        )
    return lines, packages


async def _pack_task_payload(db: AsyncSession, t: PackingTask, o: Order) -> dict[str, Any]:
    lines, packages = await _order_lines_and_packages(db, o)
    return {
        "taskCode": t.task_code,
        "orderCode": o.order_code,
        "warehouseCode": t.warehouse_code,
        "assignedTo": t.assigned_to,
        "status": t.status,
        "slot": {"date": o.slot_date.isoformat(), "code": o.slot_code},
        "startedAt": t.started_at.isoformat() if t.started_at else None,
        "completedAt": t.completed_at.isoformat() if t.completed_at else None,
        "lines": lines,
        "packages": packages,
    }


async def get_my_pack_tasks(db: AsyncSession, *, packer_id: str) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(PackingTask, Order)
            .join(Order, Order.id == PackingTask.order_id)
            .where(PackingTask.assigned_to == packer_id)
            .order_by(Order.slot_date.asc(), Order.slot_code.asc())
        )
    ).all()
    return [await _pack_task_payload(db, t, o) for t, o in rows]


async def list_warehouse_pack_tasks(
    db: AsyncSession,
    *,
    warehouse_code: str | None,
    status_filter: str | None = None,
) -> list[dict[str, Any]]:
    conds: list[Any] = []
    if warehouse_code is not None:
        conds.append(PackingTask.warehouse_code == warehouse_code)
    if status_filter:
        conds.append(PackingTask.status == status_filter.strip())
    rows = (
        await db.execute(
            select(PackingTask, Order)
            .join(Order, Order.id == PackingTask.order_id)
            .where(*conds)
            .order_by(Order.slot_date.asc(), Order.slot_code.asc(), PackingTask.created_at.asc())
        )
    ).all()
    return [await _pack_task_payload(db, t, o) for t, o in rows]


async def start_pack_task(
    db: AsyncSession, *, task_code: str, packer_id: str, at: datetime | None = None
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    task, order = await _get_owned_pack_task(db, task_code=task_code, packer_id=packer_id)
    if task.status == "in_progress":
        return {"taskCode": task.task_code, "status": "in_progress", "orderStatus": order.status}
    if task.status != "assigned":
        raise AppError(
            "INVALID_TASK_STATE", f"Cannot start packing from '{task.status}'", http_status=409
        )

    task.status = "in_progress"
    task.started_at = now
    prev = order.status
    if order.status == "picked":
        order.status = "packing"
        db.add(
            OrderStatusHistory(
                source=order.source,
                order_id=order.id,
                from_status=prev,
                to_status="packing",
                actor_id=packer_id,
                actor_role="packer",
                note=f"Packing started ({task.task_code})",
                at=now,
            )
        )
    return {"taskCode": task.task_code, "status": "in_progress", "orderStatus": order.status}


async def create_package_for_task(
    db: AsyncSession,
    *,
    task_code: str,
    packer_id: str,
    packaging_type: str,
    weight_kg: float,
    items: list[dict[str, Any]],
) -> dict[str, Any]:
    task, order = await _get_owned_pack_task(db, task_code=task_code, packer_id=packer_id)
    if task.status != "in_progress":
        raise AppError("INVALID_TASK_STATE", "Packing task must be in_progress", http_status=409)

    existing_count = int(
        (
            await db.scalar(
                select(func.count()).select_from(Package).where(Package.order_id == order.id)
            )
        )
        or 0
    )
    pkg_code = await next_business_code(db, "PK", pad=4)
    pkg = Package(
        package_code=pkg_code,
        source=order.source,
        order_id=order.id,
        sequence=existing_count + 1,
        packaging_type=packaging_type,
        weight_kg=weight_kg,
    )
    db.add(pkg)
    await db.flush()

    order_items = {
        oi.line_code: oi
        for oi in (
            await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))
        ).scalars()
    }
    for entry in items:
        lc = str(entry["lineCode"])
        qty = int(entry["qty"])
        oi = order_items.get(lc)
        if oi is None:
            raise AppError("NOT_FOUND", f"Order item '{lc}' not found", http_status=404)
        if oi.scanned_at_pack_qty + qty > oi.picked_qty:
            raise AppError(
                "VALIDATION_ERROR", f"Pack qty exceeds picked qty for {lc}", http_status=422
            )
        oi.scanned_at_pack_qty += qty
        db.add(PackageItem(source=order.source, package_id=pkg.id, order_item_id=oi.id, qty=qty))

    return {
        "packageCode": pkg.package_code,
        "sequence": pkg.sequence,
        "packagingType": pkg.packaging_type,
        "weightKg": float(pkg.weight_kg),
    }


async def get_package_label(
    db: AsyncSession,
    *,
    task_code: str,
    package_code: str,
    packer_id: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    _task, order = await _get_owned_pack_task(db, task_code=task_code, packer_id=packer_id)
    pkg = await db.scalar(
        select(Package).where(Package.order_id == order.id, Package.package_code == package_code)
    )
    if pkg is None:
        raise AppError("NOT_FOUND", "Package not found", http_status=404)
    total_pkgs = int(
        (
            await db.scalar(
                select(func.count()).select_from(Package).where(Package.order_id == order.id)
            )
        )
        or 1
    )
    pkg.label_printed = True
    pkg.label_printed_at = now

    prods = list(
        (
            await db.execute(
                select(Product)
                .join(Sku, Sku.product_id == Product.id)
                .join(OrderItem, OrderItem.sku_id == Sku.id)
                .join(PackageItem, PackageItem.order_item_id == OrderItem.id)
                .where(PackageItem.package_id == pkg.id)
            )
        )
        .scalars()
        .all()
    )
    handling_set = {h for p in prods for h in (p.handling or [])}
    addr = order.address_snapshot or {}
    return {
        "packageCode": pkg.package_code,
        "orderCode": order.order_code,
        "packageOf": f"{pkg.sequence} of {total_pkgs}",
        "slot": {"date": order.slot_date.isoformat(), "code": order.slot_code},
        "customerName": mask_name(order.customer_name),
        "destination": mask_address(str(addr.get("area", "")), str(addr.get("pincode", ""))),
        "coldChain": "chilled" in handling_set or "frozen" in handling_set,
        "fragile": "fragile" in handling_set,
        "weightKg": float(pkg.weight_kg),
    }


async def complete_pack_task(
    db: AsyncSession,
    *,
    task_code: str,
    packer_id: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    task, order = await _get_owned_pack_task(db, task_code=task_code, packer_id=packer_id)
    if task.status == "completed":
        qc = await db.scalar(
            select(QcInspection)
            .where(QcInspection.order_id == order.id)
            .order_by(QcInspection.created_at.desc())
        )
        return {
            "taskCode": task.task_code,
            "status": "completed",
            "orderStatus": order.status,
            "creditPaise": order.credit_paise,
            "finalPayablePaise": order.final_payable_paise,
            "qcCode": qc.qc_code if qc else None,
            "idempotent": True,
        }
    if task.status != "in_progress":
        raise AppError(
            "INVALID_TASK_STATE", f"Cannot complete packing from '{task.status}'", http_status=409
        )

    pkgs = list(
        (await db.execute(select(Package).where(Package.order_id == order.id))).scalars().all()
    )
    if not pkgs:
        raise AppError(
            "VALIDATION_ERROR",
            "Create at least one package before completing packing",
            http_status=422,
        )
    from app.services.genuine_proof_service import assert_package_seals_applied
    from app.services.heat_delivery_service import assert_heat_pouch_if_needed

    await assert_heat_pouch_if_needed(db, order.id)

    for p in pkgs:
        await assert_package_seals_applied(db, p.id, require_printed=False)
        p.sealed = True
        p.sealed_at = now

    order_items = list(
        (await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))).scalars().all()
    )
    if task.completed_at is None:
        packed_lines = sorted(
            [
                (
                    oi.sku_id,
                    oi.estimated_weight_grams
                    if (oi.sold_by_weight and oi.estimated_weight_grams and oi.picked_qty > 0)
                    else oi.picked_qty,
                )
                for oi in order_items
                if oi.picked_qty > 0
            ],
            key=lambda x: str(x[0]),
        )
        for sku_id, qty in packed_lines:
            await move_picked_to_packed(
                db,
                order_code=order.order_code,
                warehouse_code=order.warehouse_code,
                sku_id=sku_id,
                qty=qty,
                actor_id=packer_id,
            )

    # Calculate shortage + variable-weight credits
    total_credit_paise = 0
    for oi in order_items:
        if oi.short_qty > 0:
            total_credit_paise += (
                oi.line_total_paise if oi.sold_by_weight else (oi.short_qty * oi.unit_price_paise)
            )
        if (
            oi.sold_by_weight
            and oi.estimated_weight_grams
            and oi.actual_weight_grams is not None
            and oi.picked_qty > 0
        ):
            expected_g = oi.estimated_weight_grams * oi.picked_qty
            picked_total = (
                oi.line_total_paise if oi.sold_by_weight else (oi.picked_qty * oi.unit_price_paise)
            )
            if oi.actual_weight_grams < expected_g:
                adjusted = _round_whole_rupees_paise(
                    Decimal(picked_total) * Decimal(oi.actual_weight_grams) / Decimal(expected_g)
                )
                total_credit_paise += max(0, picked_total - adjusted)

    order.credit_paise = total_credit_paise
    # Never charge more online; reduce final_payable_paise by credit
    order.final_payable_paise = max(0, order.payable_paise - total_credit_paise)

    task.status = "completed"
    task.completed_at = now
    task.completed_by = packer_id

    prev = order.status
    order.status = "qc_pending"  # packing -> qc_pending directly (DECISIONS.md §I)

    qc_code = await next_business_code(db, "QC", pad=4)
    db.add(
        QcInspection(
            qc_code=qc_code,
            source=order.source,
            order_id=order.id,
            warehouse_code=order.warehouse_code,
            status="pending",
        )
    )
    db.add(
        OrderStatusHistory(
            source=order.source,
            order_id=order.id,
            from_status=prev,
            to_status="qc_pending",
            actor_id=packer_id,
            actor_role="packer",
            note=f"Packing completed ({task.task_code}), queued for QC ({qc_code})",
            at=now,
        )
    )
    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=packer_id,
            actor_role="packer",
            action="packing.complete",
            entity="packing_task",
            entity_code=task.task_code,
            after_state=json.dumps(
                {
                    "orderStatus": "qc_pending",
                    "creditPaise": total_credit_paise,
                    "finalPayablePaise": order.final_payable_paise,
                    "qcCode": qc_code,
                }
            ),
            at=now,
        )
    )
    return {
        "taskCode": task.task_code,
        "status": "completed",
        "orderStatus": "qc_pending",
        "creditPaise": total_credit_paise,
        "finalPayablePaise": order.final_payable_paise,
        "qcCode": qc_code,
        "idempotent": False,
    }


# =====================================================================
# QUALITY CHECK & INVOICE NUMBERS (5C.4)
# =====================================================================


async def assign_qc_inspection(
    db: AsyncSession,
    *,
    qc_code: str,
    qc_employee_id: str,
    scoped_warehouse: str | None,
    actor_id: str,
    actor_role: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    conds: list[Any] = [QcInspection.qc_code == qc_code]
    if scoped_warehouse is not None:
        conds.append(QcInspection.warehouse_code == scoped_warehouse)
    qc = (
        await db.execute(select(QcInspection).where(*conds).with_for_update())
    ).scalar_one_or_none()
    if qc is None:
        raise AppError("NOT_FOUND", "QC inspection not found", http_status=404)

    staff = await db.scalar(
        select(Staff).where(Staff.employee_id == qc_employee_id.strip(), Staff.active.is_(True))
    )
    if staff is None or staff.role_code != "quality_checker":
        raise AppError("NOT_FOUND", "Active quality checker not found", http_status=404)

    qc.assigned_to = staff.employee_id
    if qc.status == "pending":
        qc.status = "assigned"
    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=qc.source,
            actor_id=actor_id,
            actor_role=actor_role,
            action="qc.assign",
            entity="qc_inspection",
            entity_code=qc.qc_code,
            after_state=json.dumps({"assignedTo": staff.employee_id, "status": qc.status}),
            at=now,
        )
    )
    return {"qcCode": qc.qc_code, "assignedTo": qc.assigned_to, "status": qc.status}


async def _qc_payload(db: AsyncSession, q: QcInspection, o: Order) -> dict[str, Any]:
    lines, packages = await _order_lines_and_packages(db, o)
    return {
        "qcCode": q.qc_code,
        "orderCode": o.order_code,
        "warehouseCode": q.warehouse_code,
        "assignedTo": q.assigned_to,
        "status": q.status,
        "slot": {"date": o.slot_date.isoformat(), "code": o.slot_code},
        "invoiceNo": o.invoice_no if q.status == "passed" else None,
        "lines": lines,
        "packages": packages,
    }


async def get_my_qc_inspections(db: AsyncSession, *, qc_id: str) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(QcInspection, Order)
            .join(Order, Order.id == QcInspection.order_id)
            .where(QcInspection.assigned_to == qc_id)
            .order_by(Order.slot_date.asc(), Order.slot_code.asc())
        )
    ).all()
    return [await _qc_payload(db, q, o) for q, o in rows]


async def list_warehouse_qc_inspections(
    db: AsyncSession,
    *,
    warehouse_code: str | None,
    status_filter: str | None = None,
) -> list[dict[str, Any]]:
    conds: list[Any] = []
    if warehouse_code is not None:
        conds.append(QcInspection.warehouse_code == warehouse_code)
    if status_filter:
        conds.append(QcInspection.status == status_filter.strip())
    rows = (
        await db.execute(
            select(QcInspection, Order)
            .join(Order, Order.id == QcInspection.order_id)
            .where(*conds)
            .order_by(Order.slot_date.asc(), Order.slot_code.asc(), QcInspection.created_at.asc())
        )
    ).all()
    return [await _qc_payload(db, q, o) for q, o in rows]


async def decide_qc_inspection(
    db: AsyncSession,
    *,
    qc_code: str,
    qc_id: str,
    decision: Literal["pass", "fail"],
    checks: list[dict[str, Any]],
    reason: str | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    row = (
        await db.execute(
            select(QcInspection, Order)
            .join(Order, Order.id == QcInspection.order_id)
            .where(QcInspection.qc_code == qc_code, QcInspection.assigned_to == qc_id)
            .with_for_update()
        )
    ).first()
    if row is None:
        raise AppError("NOT_FOUND", "QC inspection not found", http_status=404)
    qc, order = row

    if qc.status == "passed" and decision == "pass":
        return {
            "qcCode": qc.qc_code,
            "orderCode": order.order_code,
            "status": "passed",
            "orderStatus": order.status,
            "invoiceNo": order.invoice_no,
            "idempotent": True,
        }
    if qc.status not in ("assigned",):
        raise AppError("INVALID_TASK_STATE", f"QC inspection is '{qc.status}'", http_status=409)

    for c in checks:
        db.add(
            QcResult(
                source=order.source,
                qc_inspection_id=qc.id,
                check_key=str(c.get("checkKey", "general")),
                passed=bool(c.get("passed", decision == "pass")),
                note=c.get("note"),
            )
        )
    qc.checklist_json = checks
    qc.completed_at = now
    qc.completed_by = qc_id

    if decision == "fail":
        fail_reason = (reason or "QC inspection failed").strip()
        qc.status = "failed"
        qc.failure_reason = fail_reason
        # Reopen packages & return order to packing
        pkgs = list(
            (await db.execute(select(Package).where(Package.order_id == order.id))).scalars()
        )
        for p in pkgs:
            p.sealed = False
            p.sealed_at = None
        pack_task = await db.scalar(
            select(PackingTask)
            .where(PackingTask.order_id == order.id)
            .order_by(PackingTask.created_at.desc())
        )
        if pack_task is not None:
            pack_task.status = "in_progress"
            pack_task.send_back_reason = fail_reason

        prev = order.status
        order.status = "packing"
        db.add(
            OrderStatusHistory(
                source=order.source,
                order_id=order.id,
                from_status=prev,
                to_status="packing",
                actor_id=qc_id,
                actor_role="quality_checker",
                note=f"QC failed ({qc.qc_code}): {fail_reason}",
                at=now,
            )
        )
        audit_code = await next_business_code(db, "AUD", pad=5)
        db.add(
            AuditLog(
                audit_code=audit_code,
                source=order.source,
                actor_id=qc_id,
                actor_role="quality_checker",
                action="qc.fail",
                entity="qc_inspection",
                entity_code=qc.qc_code,
                after_state=json.dumps({"orderStatus": "packing"}),
                reason=fail_reason,
                at=now,
            )
        )
        return {
            "qcCode": qc.qc_code,
            "orderCode": order.order_code,
            "status": "failed",
            "orderStatus": "packing",
            "invoiceNo": None,
            "idempotent": False,
        }

    # QC PASS: assign gap-free per-FY GST invoice number + create credit refund request
    qc.status = "passed"
    prev = order.status
    order.status = "ready_for_dispatch"

    fy = _current_fy(now)
    invoice_no = await next_business_code(db, f"INV-{fy}", pad=5)
    order.invoice_fy = fy
    order.invoice_no = invoice_no

    items = list(
        (
            await db.execute(
                select(OrderItem, Sku, Product)
                .join(Sku, Sku.id == OrderItem.sku_id)
                .join(Product, Product.id == Sku.product_id)
                .where(OrderItem.order_id == order.id)
            )
        ).all()
    )
    order.invoice_json = {
        "invoiceNo": invoice_no,
        "fy": fy,
        "orderCode": order.order_code,
        "invoiceType": getattr(order, "invoice_type", "b2c"),
        "buyerGstin": getattr(order, "buyer_gstin", None),
        "buyerLegalName": getattr(order, "buyer_legal_name", None),
        "buyerBillingAddress": getattr(order, "buyer_billing_address", None),
        "issuedAt": now.isoformat(),
        "items": [
            {
                "lineCode": oi.line_code,
                "name": oi.name,
                "hsnCode": prod.hsn_code,
                "gstRatePct": prod.gst_rate_pct,
                "qtyOrdered": oi.qty_ordered,
                "pickedQty": oi.picked_qty,
                "unitPricePaise": oi.unit_price_paise,
                "lineTotalPaise": oi.line_total_paise,
            }
            for oi, _sku, prod in items
        ],
        "gstIncludedPaise": order.gst_included_paise,
        "cgstPaise": order.gst_included_paise // 2,
        "sgstPaise": order.gst_included_paise - (order.gst_included_paise // 2),
        "creditPaise": order.credit_paise,
        "finalPayablePaise": order.final_payable_paise,
    }

    credit_refund_code: str | None = None
    if order.credit_paise > 0 and order.payment_status == "successful":
        payment = await db.scalar(
            select(Payment)
            .where(Payment.order_id == order.id, Payment.status == "successful")
            .order_by(Payment.created_at.desc())
        )
        # Weight / shortage credits require Finance approval in Phase 5E (auto_release=False)
        has_weight_adj = any(oi.item_status == "weight_adjusted" for oi, _, _ in items)
        rf = await create_refund(
            db,
            order=order,
            payment=payment,
            amount_paise=order.credit_paise,
            reason=f"Weight/shortage credit on {order.order_code}",
            refund_source="weight_adjustment" if has_weight_adj else "shortage",
            initiated_by=qc_id,
            auto_release=False,
            at=now,
        )
        credit_refund_code = rf.refund_code

    db.add(
        OrderStatusHistory(
            source=order.source,
            order_id=order.id,
            from_status=prev,
            to_status="ready_for_dispatch",
            actor_id=qc_id,
            actor_role="quality_checker",
            note=f"QC passed ({qc.qc_code}), invoice {invoice_no}",
            at=now,
        )
    )
    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=qc_id,
            actor_role="quality_checker",
            action="qc.pass",
            entity="qc_inspection",
            entity_code=qc.qc_code,
            after_state=json.dumps(
                {
                    "orderStatus": "ready_for_dispatch",
                    "invoiceNo": invoice_no,
                    "creditRefundCode": credit_refund_code,
                }
            ),
            at=now,
        )
    )
    return {
        "qcCode": qc.qc_code,
        "orderCode": order.order_code,
        "status": "passed",
        "orderStatus": "ready_for_dispatch",
        "invoiceNo": invoice_no,
        "creditRefundCode": credit_refund_code,
        "idempotent": False,
    }
