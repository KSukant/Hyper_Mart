from __future__ import annotations

import json
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.masking import mask_name
from app.core.security import mask_phone
from app.models.fulfilment import PickingLine, PickingTask
from app.models.governance import AuditLog
from app.models.inventory import StockLevel, StockMovement
from app.models.locations import Pincode, Warehouse
from app.models.orders import Order, OrderItem, OrderStatusHistory
from app.models.payments import Payment
from app.services.inventory_service import release_reservation
from app.services.order_service import get_staff_order_detail
from app.services.refund_service import create_refund
from app.services.serviceability import release_slot_capacity, reserve_slot_capacity

PRE_PACK_STAGES = (
    "placed",
    "confirmed",
    "on_hold",
    "released",
    "picking",
    "exception",
    "picked",
    "packing",
    "sent_back",
)
POST_PACK_STAGES = (
    "qc_pending",
    "qc_failed",
    "qc_hold",
    "qc_passed",
    "ready_for_dispatch",
    "assigned_to_partner",
    "handed_over",
    "out_for_delivery",
    "delivery_failed",
    "reattempt_scheduled",
)


def _is_paid_or_cod(order: Order) -> bool:
    return order.payment_method == "cod" or order.payment_status == "successful"


async def list_operations_orders(
    db: AsyncSession,
    *,
    status_filter: str | None = None,
    slot_date: date | None = None,
    payment_method: str | None = None,
    payment_status: str | None = None,
    warehouse_code: str | None = None,
    domain: str | None = None,
    q: str | None = None,
    release_eligible: bool = False,
    page: int = 1,
    size: int = 20,
) -> dict[str, Any]:
    conds: list[Any] = []
    if status_filter:
        conds.append(Order.status == status_filter.strip())
    if slot_date:
        conds.append(Order.slot_date == slot_date)
    if payment_method:
        conds.append(Order.payment_method == payment_method.strip())
    if payment_status:
        conds.append(Order.payment_status == payment_status.strip())
    if warehouse_code:
        conds.append(Order.warehouse_code == warehouse_code.strip())
    if release_eligible:
        conds.append(Order.status.in_(("confirmed", "on_hold")))
        conds.append(or_(Order.payment_method == "cod", Order.payment_status == "successful"))
    if domain:
        subq = select(OrderItem.order_id).where(OrderItem.department == domain.strip())
        conds.append(Order.id.in_(subq))
    if q:
        cleaned = q.strip()
        conds.append(
            or_(
                Order.order_code.ilike(f"%{cleaned}%"),
                Order.customer_phone.ilike(f"%{cleaned}%"),
            )
        )

    total = int((await db.scalar(select(func.count()).select_from(Order).where(*conds))) or 0)
    offset = (page - 1) * size
    orders = list(
        (
            await db.execute(
                select(Order)
                .where(*conds)
                .order_by(Order.slot_date.asc(), Order.created_at.asc())
                .offset(offset)
                .limit(size)
            )
        )
        .scalars()
        .all()
    )

    counts_rows = (
        await db.execute(select(Order.status, func.count()).group_by(Order.status))
    ).all()
    counts_by_status = {str(st): int(cnt) for st, cnt in counts_rows}

    items = [
        {
            "orderCode": o.order_code,
            "status": o.status,
            "paymentMethod": o.payment_method,
            "paymentStatus": o.payment_status,
            "releaseEligible": o.status in ("confirmed", "on_hold") and _is_paid_or_cod(o),
            "payablePaise": o.payable_paise,
            "warehouseCode": o.warehouse_code,
            "slot": {"date": o.slot_date.isoformat(), "code": o.slot_code},
            "customer": {
                "name": mask_name(o.customer_name),
                "phone": mask_phone(o.customer_phone),
                "masked": True,
            },
            "createdAt": o.created_at.isoformat(),
        }
        for o in orders
    ]

    return {
        "items": items,
        "countsByStatus": counts_by_status,
        "page": page,
        "size": size,
        "total": total,
    }


async def hold_order(
    db: AsyncSession,
    *,
    order_code: str,
    reason: str,
    actor_id: str,
    actor_role: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    clean_reason = reason.strip()
    order = (
        await db.execute(select(Order).where(Order.order_code == order_code).with_for_update())
    ).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status not in ("confirmed",):
        raise AppError(
            "INVALID_ORDER_STATE",
            f"Cannot put order on hold from '{order.status}'",
            http_status=409,
        )

    prev = order.status
    order.status = "on_hold"
    db.add(
        OrderStatusHistory(
            source=order.source,
            order_id=order.id,
            from_status=prev,
            to_status="on_hold",
            actor_id=actor_id,
            actor_role=actor_role,
            note=clean_reason,
            at=now,
        )
    )
    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=actor_id,
            actor_role=actor_role,
            action="order.hold",
            entity="order",
            entity_code=order.order_code,
            before_state=json.dumps({"status": prev}),
            after_state=json.dumps({"status": "on_hold"}),
            reason=clean_reason,
            at=now,
        )
    )
    return {"orderCode": order.order_code, "status": order.status}


async def unhold_order(
    db: AsyncSession,
    *,
    order_code: str,
    note: str | None,
    actor_id: str,
    actor_role: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    order = (
        await db.execute(select(Order).where(Order.order_code == order_code).with_for_update())
    ).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status != "on_hold":
        raise AppError(
            "INVALID_ORDER_STATE",
            f"Order is '{order.status}', not 'on_hold'",
            http_status=409,
        )

    order.status = "confirmed"
    db.add(
        OrderStatusHistory(
            source=order.source,
            order_id=order.id,
            from_status="on_hold",
            to_status="confirmed",
            actor_id=actor_id,
            actor_role=actor_role,
            note=(note or "Hold removed by Operations").strip(),
            at=now,
        )
    )
    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=actor_id,
            actor_role=actor_role,
            action="order.unhold",
            entity="order",
            entity_code=order.order_code,
            before_state=json.dumps({"status": "on_hold"}),
            after_state=json.dumps({"status": "confirmed"}),
            reason=(note or "Hold removed").strip(),
            at=now,
        )
    )
    return {"orderCode": order.order_code, "status": order.status}


async def release_order_to_warehouse(
    db: AsyncSession,
    *,
    order_code: str,
    warehouse_code: str | None,
    note: str | None,
    actor_id: str,
    actor_role: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    """Release a paid-or-COD order to the warehouse and generate its PickingTask."""
    now = at or datetime.now(UTC)
    order = (
        await db.execute(select(Order).where(Order.order_code == order_code).with_for_update())
    ).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    if not _is_paid_or_cod(order) or order.status == "placed":
        raise AppError(
            "PAYMENT_PENDING",
            "Online payment must be captured before releasing this order to the warehouse",
            http_status=409,
        )
    if order.status not in ("confirmed", "on_hold"):
        raise AppError(
            "INVALID_ORDER_STATE",
            f"Cannot release order from '{order.status}'",
            http_status=409,
        )

    if warehouse_code and warehouse_code.strip() != order.warehouse_code:
        wh = await db.scalar(
            select(Warehouse).where(
                Warehouse.code == warehouse_code.strip(), Warehouse.active.is_(True)
            )
        )
        if wh is None:
            raise AppError("NOT_FOUND", "Target warehouse not found or inactive", http_status=404)
        order.warehouse_code = wh.code

    order_items = list(
        (
            await db.execute(
                select(OrderItem)
                .where(OrderItem.order_id == order.id)
                .order_by(OrderItem.line_code.asc())
            )
        )
        .scalars()
        .all()
    )
    if not order_items:
        raise AppError("VALIDATION_ERROR", "Order has no items", http_status=422)

    prev = order.status
    order.status = "released"

    task_code = await next_business_code(db, "PCK", pad=4)
    pick_task = PickingTask(
        task_code=task_code,
        source=order.source,
        order_id=order.id,
        warehouse_code=order.warehouse_code,
        status="unassigned",
        notes=note,
    )
    db.add(pick_task)
    await db.flush()

    for oi in order_items:
        db.add(
            PickingLine(
                source=order.source,
                picking_task_id=pick_task.id,
                order_item_id=oi.id,
                bin_code=oi.bin_code or "UNASSIGNED",
                required_qty=oi.qty_ordered,
            )
        )

    db.add(
        OrderStatusHistory(
            source=order.source,
            order_id=order.id,
            from_status=prev,
            to_status="released",
            actor_id=actor_id,
            actor_role=actor_role,
            note=(note or f"Released to {order.warehouse_code} ({task_code})").strip(),
            at=now,
        )
    )

    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=actor_id,
            actor_role=actor_role,
            action="order.release",
            entity="order",
            entity_code=order.order_code,
            before_state=json.dumps({"status": prev}),
            after_state=json.dumps(
                {
                    "status": "released",
                    "warehouseCode": order.warehouse_code,
                    "pickingTaskCode": task_code,
                }
            ),
            reason=(note or "Released to warehouse").strip(),
            at=now,
        )
    )

    from app.services.notification_service import (
        enqueue_event,
        queue_customer_order_status_event,
    )

    await queue_customer_order_status_event(
        db,
        customer_id=order.customer_id,
        order_code=order.order_code,
        status=order.status,
    )
    await enqueue_event(
        db,
        event_type="order.released",
        recipient_type="role",
        target_role="warehouse_manager",
        warehouse_code=order.warehouse_code,
        entity_code=order.order_code,
        link=f"/warehouse/assignments?order={order.order_code}",
        data={
            "orderCode": order.order_code,
            "warehouseCode": order.warehouse_code,
            "message": f"Order {order.order_code} released to {order.warehouse_code} ({task_code})",
        },
        channels=("in_app",),
        dedupe_key=f"order-released-wh:{order.order_code}:{task_code}",
        source=order.source,
        at=now,
    )

    return {
        "orderCode": order.order_code,
        "status": order.status,
        "warehouseCode": order.warehouse_code,
        "pickingTaskCode": task_code,
    }


async def bulk_release_orders(
    db: AsyncSession,
    *,
    order_codes: list[str],
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    released: list[dict[str, Any]] = []
    failed: list[dict[str, str]] = []
    for code in order_codes:
        try:
            async with db.begin_nested():
                res = await release_order_to_warehouse(
                    db,
                    order_code=code,
                    warehouse_code=None,
                    note="Bulk release",
                    actor_id=actor_id,
                    actor_role=actor_role,
                )
                released.append(res)
        except AppError as exc:
            failed.append({"orderCode": code, "code": exc.code, "message": exc.message})
    return {"released": released, "failed": failed}


async def staff_cancel_order(
    db: AsyncSession,
    *,
    order_code: str,
    reason: str,
    actor_id: str,
    actor_role: str,
    allow_pre_pack: bool,
    allow_post_pack: bool,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    clean_reason = reason.strip()
    order = (
        await db.execute(select(Order).where(Order.order_code == order_code).with_for_update())
    ).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status == "cancelled":
        raise AppError("ORDER_ALREADY_CANCELLED", "Order is already cancelled", http_status=409)

    is_pre = order.status in PRE_PACK_STAGES
    is_post = order.status in POST_PACK_STAGES
    if is_pre and not allow_pre_pack:
        raise AppError("FORBIDDEN", "Pre-pack cancellation permission required", http_status=403)
    if is_post and not allow_post_pack:
        raise AppError("FORBIDDEN", "Post-pack cancellation permission required", http_status=403)
    if not (is_pre or is_post):
        raise AppError(
            "CANCEL_NOT_ALLOWED",
            f"Order cannot be cancelled in '{order.status}' stage",
            http_status=409,
        )

    prev = order.status
    # 1. Release any remaining reservations
    await release_reservation(db, order_code=order.order_code, actor_id=actor_id)
    # 2. Return any picked/packed quantities back to available stock
    items = list(
        (await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))).scalars().all()
    )
    if items:
        sku_ids = sorted({it.sku_id for it in items})
        sls = {
            sl.sku_id: sl
            for sl in (
                await db.execute(
                    select(StockLevel)
                    .where(
                        StockLevel.sku_id.in_(sku_ids),
                        StockLevel.warehouse_code == order.warehouse_code,
                    )
                    .order_by(StockLevel.sku_id.asc())
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        }
        for it in items:
            sl = sls.get(it.sku_id)
            if sl is None:
                continue
            restore_picked = min(sl.picked, max(0, it.picked_qty - it.scanned_at_pack_qty))
            restore_packed = min(sl.packed, it.scanned_at_pack_qty)
            if restore_picked > 0:
                sl.picked -= restore_picked
                db.add(
                    StockMovement(
                        source=order.source,
                        sku_id=it.sku_id,
                        warehouse_code=order.warehouse_code,
                        qty=restore_picked,
                        from_state="picked",
                        to_state="available",
                        reason="released",
                        reference_code=order.order_code,
                        actor_id=actor_id,
                    )
                )
            if restore_packed > 0:
                sl.packed -= restore_packed
                db.add(
                    StockMovement(
                        source=order.source,
                        sku_id=it.sku_id,
                        warehouse_code=order.warehouse_code,
                        qty=restore_packed,
                        from_state="packed",
                        to_state="available",
                        reason="released",
                        reference_code=order.order_code,
                        actor_id=actor_id,
                    )
                )

    await release_slot_capacity(
        db,
        warehouse_code=order.warehouse_code,
        slot_date=order.slot_date,
        slot_code=order.slot_code,
    )

    refund_code: str | None = None
    if order.payment_status == "successful":
        payment = await db.scalar(
            select(Payment)
            .where(Payment.order_id == order.id, Payment.status == "successful")
            .order_by(Payment.created_at.desc())
        )
        # Post-release cancellations ALWAYS go to Finance approval (auto_release=False)
        auto_rel = prev in ("placed", "confirmed", "on_hold")
        refund = await create_refund(
            db,
            order=order,
            payment=payment,
            amount_paise=payment.amount_paise if payment else order.payable_paise,
            reason=f"Staff cancellation ({prev}): {clean_reason}",
            refund_source="cancellation",
            initiated_by=actor_id,
            auto_release=auto_rel,
            at=now,
        )
        refund_code = refund.refund_code

    order.status = "cancelled"
    order.reservation_expires_at = None
    order.cancellation_json = {
        "reason": clean_reason,
        "cancelledBy": actor_id,
        "cancelledRole": actor_role,
        "at": now.isoformat(),
        "refundCode": refund_code,
    }

    db.add(
        OrderStatusHistory(
            source=order.source,
            order_id=order.id,
            from_status=prev,
            to_status="cancelled",
            actor_id=actor_id,
            actor_role=actor_role,
            note=clean_reason,
            at=now,
        )
    )
    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=actor_id,
            actor_role=actor_role,
            action="order.cancel.staff",
            entity="order",
            entity_code=order.order_code,
            before_state=json.dumps({"status": prev}),
            after_state=json.dumps({"status": "cancelled", "refundCode": refund_code}),
            reason=clean_reason,
            at=now,
        )
    )
    return {
        "orderCode": order.order_code,
        "status": "cancelled",
        "refundCode": refund_code,
    }


async def reassign_order_slot(
    db: AsyncSession,
    *,
    order_code: str,
    new_slot_date: date,
    new_slot_code: str,
    actor_id: str,
    actor_role: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    order = (
        await db.execute(select(Order).where(Order.order_code == order_code).with_for_update())
    ).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    pincode = str((order.address_snapshot or {}).get("pincode") or "641004")
    pin = await db.scalar(select(Pincode).where(Pincode.pincode == pincode))
    wh = await db.scalar(select(Warehouse).where(Warehouse.code == order.warehouse_code))
    if pin is None:
        raise AppError("NOT_FOUND", "Pincode record not found", http_status=404)

    await release_slot_capacity(
        db,
        warehouse_code=order.warehouse_code,
        slot_date=order.slot_date,
        slot_code=order.slot_code,
    )
    await reserve_slot_capacity(
        db,
        warehouse_code=order.warehouse_code,
        slot_date=new_slot_date,
        slot_code=new_slot_code,
        pin=pin,
        wh=wh,
        handling=[],
        at=now,
    )

    old_slot = f"{order.slot_date.isoformat()}/{order.slot_code}"
    order.slot_date = new_slot_date
    order.slot_code = new_slot_code

    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=actor_id,
            actor_role=actor_role,
            action="order.slot_reassigned",
            entity="order",
            entity_code=order.order_code,
            before_state=json.dumps({"slot": old_slot}),
            after_state=json.dumps({"slot": f"{new_slot_date.isoformat()}/{new_slot_code}"}),
            at=now,
        )
    )
    return {
        "orderCode": order.order_code,
        "slot": {"date": new_slot_date.isoformat(), "code": new_slot_code},
    }


async def add_order_internal_note(
    db: AsyncSession,
    *,
    order_code: str,
    note: str,
    actor_id: str,
    actor_role: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    order = (
        await db.execute(select(Order).where(Order.order_code == order_code).with_for_update())
    ).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    notes = list(order.notes or [])
    notes.append(f"[{actor_id}] {note.strip()}")
    order.notes = notes

    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=actor_id,
            actor_role=actor_role,
            action="order.note_added",
            entity="order",
            entity_code=order.order_code,
            reason=note.strip(),
            at=now,
        )
    )
    return {"orderCode": order.order_code, "notes": notes}


async def get_operations_order_detail(db: AsyncSession, *, order_code: str) -> dict[str, Any]:
    return await get_staff_order_detail(db, order_code=order_code, scoped_warehouse=None)
