from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models.batch4 import PartnerEarningEntry
from app.models.delivery import DeliveryAssignment
from app.models.orders import Order, OrderItem
from app.services.notification_service import enqueue_event

BASE_DELIVERY_EARNING_PAISE = 4000  # ₹40
HEAVY_LOAD_BONUS_PAISE = 5000  # ₹50
HEAVY_THRESHOLD_KG = 10.0


class LoadDecisionIn(BaseModel):
    accept: bool
    reason: str | None = Field(default=None, max_length=240)


def compute_order_load(order: Order, items: list[OrderItem]) -> dict[str, Any]:
    total_grams = 0
    for oi in items:
        if oi.actual_weight_grams:
            total_grams += oi.actual_weight_grams
        elif oi.estimated_weight_grams:
            total_grams += oi.estimated_weight_grams
        else:
            total_grams += oi.qty_ordered * 500
    weight_kg = round(total_grams / 1000.0, 2)
    is_heavy = weight_kg >= HEAVY_THRESHOLD_KG or order.heavy_fee_paise > 0
    bonus_paise = HEAVY_LOAD_BONUS_PAISE if is_heavy else 0
    return {
        "orderCode": order.order_code,
        "weightKg": weight_kg,
        "itemCount": sum(oi.qty_ordered for oi in items),
        "isHeavy": is_heavy,
        "heavyBonusPaise": bonus_paise,
        "badge": f"Heavy Load ({weight_kg} kg) · +₹{bonus_paise // 100} bonus"
        if is_heavy
        else f"Standard Load ({weight_kg} kg)",
    }


async def get_assignment_load(
    db: AsyncSession, *, order_code: str, staff_emp_id: str
) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    asg = await db.scalar(
        select(DeliveryAssignment)
        .where(DeliveryAssignment.order_id == order.id)
        .order_by(DeliveryAssignment.assigned_at.desc())
        .limit(1)
    )
    if asg is None or asg.partner_id != staff_emp_id:
        raise AppError("FORBIDDEN", "Assignment not found for this partner", http_status=403)
    items = (await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all()
    info = compute_order_load(order, list(items))
    info["status"] = asg.status
    return info


async def respond_assignment_load(
    db: AsyncSession,
    *,
    order_code: str,
    staff_emp_id: str,
    payload: LoadDecisionIn,
) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    asg = await db.scalar(
        select(DeliveryAssignment)
        .where(DeliveryAssignment.order_id == order.id)
        .order_by(DeliveryAssignment.assigned_at.desc())
        .limit(1)
    )
    if asg is None or asg.partner_id != staff_emp_id:
        raise AppError("FORBIDDEN", "Assignment not found for this partner", http_status=403)
    items = (await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all()
    load_info = compute_order_load(order, list(items))

    now = datetime.now(UTC)
    if payload.accept:
        asg.status = "accepted"
        asg.accepted_at = now
        asg.heavy_bonus_paise = int(load_info["heavyBonusPaise"])
        asg.decline_reason = None
    else:
        if not payload.reason or len(payload.reason.strip()) < 3:
            raise AppError(
                "REASON_REQUIRED",
                "Please provide a short reason when declining a load",
                http_status=422,
            )
        asg.status = "rejected"
        asg.decline_reason = payload.reason.strip()
        await enqueue_event(
            db,
            event_type="delivery.load_declined",
            recipient_type="role",
            target_role="operations_manager",
            link="/portal/fulfilment",
            data={
                "message": (
                    f"Partner {staff_emp_id} declined {order.order_code}: {asg.decline_reason}"
                ),
                "orderCode": order.order_code,
            },
            channels=("in_app",),
            dedupe_key=f"delivery.declined:{order.order_code}:{uuid4().hex[:8]}",
            source=order.source,
            notif_type="load_declined",
        )

    await db.commit()
    return {
        "orderCode": order.order_code,
        "status": asg.status,
        "heavyBonusPaise": asg.heavy_bonus_paise,
        "declineReason": asg.decline_reason,
    }


async def record_partner_earning_for_order(
    db: AsyncSession, *, order: Order, asg: DeliveryAssignment
) -> PartnerEarningEntry:
    existing = await db.scalar(
        select(PartnerEarningEntry).where(
            PartnerEarningEntry.partner_id == asg.partner_id,
            PartnerEarningEntry.order_id == order.id,
        )
    )
    if existing is not None:
        return existing
    items = (await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all()
    load_info = compute_order_load(order, list(items))
    bonus = max(asg.heavy_bonus_paise, int(load_info["heavyBonusPaise"]))
    entry = PartnerEarningEntry(
        partner_id=asg.partner_id,
        order_id=order.id,
        order_code=order.order_code,
        base_fee_paise=BASE_DELIVERY_EARNING_PAISE,
        heavy_bonus_paise=bonus,
        total_paise=BASE_DELIVERY_EARNING_PAISE + bonus,
        status="credited",
    )
    db.add(entry)
    return entry


async def list_partner_earnings(db: AsyncSession, *, staff_emp_id: str) -> dict[str, Any]:
    rows = (
        await db.scalars(
            select(PartnerEarningEntry)
            .where(PartnerEarningEntry.partner_id == staff_emp_id)
            .order_by(PartnerEarningEntry.created_at.desc())
        )
    ).all()
    total_paise = sum(r.total_paise for r in rows)
    bonus_paise = sum(r.heavy_bonus_paise for r in rows)
    return {
        "totalEarnedPaise": total_paise,
        "heavyBonusTotalPaise": bonus_paise,
        "deliveriesCount": len(rows),
        "items": [
            {
                "id": str(r.id),
                "orderCode": r.order_code,
                "baseFeePaise": r.base_fee_paise,
                "heavyBonusPaise": r.heavy_bonus_paise,
                "totalPaise": r.total_paise,
                "status": r.status,
                "createdAt": r.created_at.isoformat(),
            }
            for r in rows
        ],
    }
