"""Single item-adjustment ledger so shortages, swaps, and weight credits never double-count."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.order_edits import OrderPaymentAdjustment
from app.models.orders import Order, OrderItem

ITEM_ADJUSTMENT_REASONS = frozenset(
    {
        "oos_removed",
        "substituted",
        "underweight",
        "short_pick",
        "quality_claim",
        "edit_remove",
    }
)
SETTLED_ORDER_STATUSES = frozenset({"delivered", "returned_to_warehouse", "cancelled"})


async def apply_item_adjustment(
    db: AsyncSession,
    *,
    order_item_id: UUID,
    reason: str,
    amount_paise: int,
    qty: int | None = None,
    grams: int | None = None,
    source_ref: str | None = None,
    idempotency_key: str | None = None,
    direction: str = "refund",
    substitution_id: UUID | None = None,
) -> OrderPaymentAdjustment:
    """Idempotently record/update one adjustment per (order_item_id, reason) and recompute."""
    if reason not in ITEM_ADJUSTMENT_REASONS:
        raise AppError(
            "VALIDATION_ERROR", f"Unsupported adjustment reason: {reason}", http_status=422
        )
    if amount_paise < 0:
        raise AppError(
            "VALIDATION_ERROR", "Adjustment amount must be non-negative", http_status=422
        )

    oi = await db.get(OrderItem, order_item_id)
    if oi is None:
        raise AppError("NOT_FOUND", "Order item not found", http_status=404)
    order = (
        await db.execute(select(Order).where(Order.id == oi.order_id).with_for_update())
    ).scalar_one()

    existing = await db.scalar(
        select(OrderPaymentAdjustment).where(
            OrderPaymentAdjustment.order_item_id == order_item_id,
            OrderPaymentAdjustment.reason == reason,
        )
    )
    if existing is not None:
        if order.status in SETTLED_ORDER_STATUSES or (
            existing.amount_paise == amount_paise
            and existing.qty == qty
            and existing.grams == grams
        ):
            return existing
        existing.amount_paise = amount_paise
        existing.qty = qty
        existing.grams = grams
        if source_ref:
            existing.source_ref = source_ref
        await recompute_order_owed(db, order)
        return existing

    adj_method = (
        "cod_due"
        if order.payment_method == "cod"
        else ("wallet" if order.payment_method == "wallet" else "original")
    )
    adj = OrderPaymentAdjustment(
        adjustment_code=await next_business_code(db, "ADJ"),
        order_id=order.id,
        order_item_id=order_item_id,
        reason=reason,
        qty=qty,
        grams=grams,
        source_ref=source_ref,
        idempotency_key=idempotency_key,
        substitution_id=substitution_id,
        direction=direction,
        amount_paise=amount_paise,
        method=adj_method,
        status="succeeded",
    )
    db.add(adj)
    await db.flush()
    await recompute_order_owed(db, order)
    return adj


async def already_adjusted_qty(db: AsyncSession, order_item_id: UUID) -> int:
    """Return qty already handled by oos_removed, substituted, or edit_remove."""
    val = await db.scalar(
        select(func.coalesce(func.sum(OrderPaymentAdjustment.qty), 0)).where(
            OrderPaymentAdjustment.order_item_id == order_item_id,
            OrderPaymentAdjustment.reason.in_(("oos_removed", "substituted", "edit_remove")),
        )
    )
    return int(val or 0)


async def recompute_order_owed(db: AsyncSession, order: Order) -> int:
    """Recompute order.credit_paise and order.final_payable_paise from item adjustments."""
    total_credit = int(
        (
            await db.scalar(
                select(func.coalesce(func.sum(OrderPaymentAdjustment.amount_paise), 0)).where(
                    OrderPaymentAdjustment.order_id == order.id,
                    OrderPaymentAdjustment.order_item_id.is_not(None),
                    OrderPaymentAdjustment.direction == "refund",
                )
            )
        )
        or 0
    )
    order.credit_paise = total_credit
    order.final_payable_paise = max(0, int(order.payable_paise) - total_credit)
    if order.payment_method == "cod":
        order.cod_due_paise = max(0, int(order.final_payable_paise) - int(order.advance_paid_paise))
    return total_credit
