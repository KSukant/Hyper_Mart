from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any, Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.locations import DeliverySlot
from app.models.orders import Order
from app.models.payments import Payment
from app.services.notification_service import (
    enqueue_event,
    resolve_customer_notification_target,
)


class SlotActionIn(BaseModel):
    action: Literal["confirm", "reschedule"]
    newSlotDate: date | None = None
    newSlotCode: str | None = Field(default=None, max_length=16)


async def perform_slot_action(
    db: AsyncSession,
    *,
    order_code: str,
    customer_id: UUID,
    payload: SlotActionIn,
) -> dict[str, Any]:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status in ("delivered", "cancelled", "returned_to_warehouse"):
        raise AppError(
            "ORDER_FINALIZED",
            "Slot cannot be updated after delivery or cancellation",
            http_status=422,
        )

    now = datetime.now(UTC)
    if payload.action == "confirm":
        order.slot_confirmation = "confirmed"
        order.slot_confirmed_at = now
    else:
        if not payload.newSlotDate or not payload.newSlotCode:
            raise AppError(
                "INVALID_SLOT",
                "newSlotDate and newSlotCode are required to reschedule",
                http_status=422,
            )
        slot = await db.scalar(
            select(DeliverySlot).where(DeliverySlot.slot_code == payload.newSlotCode.strip())
        )
        if slot is None:
            raise AppError("NOT_FOUND", "Delivery slot not found", http_status=404)
        order.slot_date = payload.newSlotDate
        order.slot_code = slot.slot_code
        order.slot_confirmation = "rescheduled"
        order.slot_confirmed_at = now

    await db.commit()
    return {
        "orderCode": order.order_code,
        "slotDate": order.slot_date.isoformat(),
        "slotCode": order.slot_code,
        "slotConfirmation": order.slot_confirmation,
        "slotConfirmedAt": order.slot_confirmed_at.isoformat() if order.slot_confirmed_at else None,
    }


async def switch_cod_to_online(
    db: AsyncSession,
    *,
    order_code: str,
    customer_id: UUID,
) -> dict[str, Any]:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status in ("delivered", "cancelled", "returned_to_warehouse"):
        raise AppError(
            "ORDER_FINALIZED",
            "Cannot switch payment on a completed or cancelled order",
            http_status=422,
        )
    if order.payment_status == "paid":
        raise AppError("ALREADY_PAID", "Order is already paid", http_status=422)

    existing = await db.scalar(
        select(Payment)
        .where(
            Payment.order_id == order.id,
            Payment.status == "initiated",
            Payment.amount_paise == order.final_payable_paise,
        )
        .order_by(Payment.created_at.desc())
        .limit(1)
    )
    cfg = get_settings()
    if existing is not None:
        return {
            "orderCode": order.order_code,
            "paymentCode": existing.payment_code,
            "providerOrderId": existing.gateway_order_id,
            "amountPaise": existing.amount_paise,
            "mode": cfg.PAYMENT_MODE,
        }

    pay_code = await next_business_code(db, "PAY", pad=4)
    gateway_order_id = f"order_mock_{uuid4().hex[:14]}"
    pay = Payment(
        payment_code=pay_code,
        source=order.source,
        order_id=order.id,
        method="upi",
        gateway_order_id=gateway_order_id,
        amount_paise=order.final_payable_paise,
        status="initiated",
        reference=f"cod2upi:{order.order_code}:{order.final_payable_paise}",
    )
    db.add(pay)
    await db.commit()
    return {
        "orderCode": order.order_code,
        "paymentCode": pay.payment_code,
        "providerOrderId": pay.gateway_order_id,
        "amountPaise": pay.amount_paise,
        "mode": cfg.PAYMENT_MODE,
    }


async def process_smart_slot_nudges(db: AsyncSession) -> int:
    """ARQ job: send slot-confirmation nudges for ready/dispatched orders."""
    now = datetime.now(UTC)
    orders = (
        await db.scalars(
            select(Order).where(
                Order.status.in_(["ready_for_dispatch", "assigned_to_partner", "handed_over"]),
                Order.slot_nudge_sent_at.is_(None),
            )
        )
    ).all()
    sent = 0
    for order in orders:
        cust_target = await resolve_customer_notification_target(db, order.customer_id)
        if not cust_target:
            continue
        order.slot_nudge_sent_at = now
        if order.slot_confirmation is None:
            order.slot_confirmation = "pending"
        await enqueue_event(
            db,
            event_type="order.slot_nudge",
            recipient_type="customer",
            recipient_id=cust_target,
            link=f"/orders/{order.order_code}",
            data={
                "message": (
                    f"Your order {order.order_code} is scheduled for {order.slot_date} "
                    f"({order.slot_code}). Tap to confirm you'll be home."
                ),
                "orderCode": order.order_code,
            },
            channels=("in_app",),
            dedupe_key=f"slot.nudge:{order.order_code}",
            source=order.source,
            notif_type="slot_nudge",
        )
        sent += 1
    if sent > 0:
        await db.commit()
    return sent
