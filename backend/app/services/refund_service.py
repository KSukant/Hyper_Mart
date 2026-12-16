from __future__ import annotations

import json
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.integrations.razorpay import RazorpayGateway
from app.models.governance import AuditLog, Notification
from app.models.orders import Order
from app.models.payments import Payment
from app.models.refunds import Refund

logger = logging.getLogger("hypermart.refunds")

AUTO_REFUND_MAX_RETRIES = 5


async def create_refund(
    db: AsyncSession,
    *,
    order: Order,
    payment: Payment | None,
    amount_paise: int,
    reason: str,
    refund_source: str,
    initiated_by: str,
    auto_release: bool = False,
    needs_support_review: bool = False,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> Refund:
    """Create refund record; auto-release only for timeout or pre-release cancel."""
    now = at or datetime.now(UTC)
    if amount_paise <= 0:
        raise AppError("VALIDATION_ERROR", "Refund amount must be positive", http_status=422)

    if payment is not None:
        locked_pay = (
            await db.execute(select(Payment).where(Payment.id == payment.id).with_for_update())
        ).scalar_one()
        prior_refunded = int(
            (
                await db.scalar(
                    select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                        Refund.payment_id == locked_pay.id,
                        Refund.status != "rejected",
                    )
                )
            )
            or 0
        )
        if prior_refunded + amount_paise > locked_pay.amount_paise:
            raise AppError(
                "REFUND_EXCEEDS_CAPTURED",
                "Total refunds cannot exceed the captured payment amount",
                http_status=422,
            )
    else:
        locked_pay = None

    refund_code = await next_business_code(db, "REF", pad=4)
    refund = Refund(
        refund_code=refund_code,
        source=order.source,
        order_id=order.id,
        payment_id=locked_pay.id if locked_pay else None,
        refund_source=refund_source,
        amount_paise=amount_paise,
        method=order.payment_method,
        status="requested",
        needs_support_review=needs_support_review,
        reason=reason.strip(),
        prepared_by=initiated_by,
    )
    db.add(refund)
    await db.flush()

    if auto_release and locked_pay is not None and locked_pay.gateway_payment_id:
        gw = gateway or RazorpayGateway()
        try:
            gw_res = await gw.create_refund(
                payment_id=locked_pay.gateway_payment_id,
                amount_paise=amount_paise,
                notes={"orderCode": order.order_code, "refundCode": refund_code},
                receipt=refund_code,
            )
            refund.gateway_refund_id = str(gw_res.get("id") or "")
            refund.status = "successful" if gw_res.get("status") == "processed" else "processing"
            refund.released_by = initiated_by
            refund.released_at = now
            await _sync_payment_refund_status(db, locked_pay, order)
        except Exception as exc:
            logger.warning(
                "Auto-refund gateway call failed refund_code=%s err=%s",
                refund_code,
                type(exc).__name__,
            )
            refund.status = "failed"
            refund.retry_count = 1
            refund.next_retry_at = now + timedelta(minutes=2)
            refund.failure_reason = str(exc)[:300]
    elif auto_release:
        refund.status = "failed"
        refund.retry_count = 1
        refund.next_retry_at = now + timedelta(minutes=2)
        refund.failure_reason = "Missing gateway_payment_id"

    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=initiated_by,
            actor_role="system" if initiated_by == "system" else "customer",
            action="refund.create",
            entity="refund",
            entity_code=refund_code,
            after_state=json.dumps(
                {
                    "orderCode": order.order_code,
                    "amountPaise": amount_paise,
                    "status": refund.status,
                    "autoRelease": auto_release,
                    "refundSource": refund_source,
                }
            ),
            reason=reason.strip(),
            at=now,
        )
    )
    return refund


async def _sync_payment_refund_status(db: AsyncSession, payment: Payment, order: Order) -> None:
    total_ok = int(
        (
            await db.scalar(
                select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                    Refund.payment_id == payment.id,
                    Refund.status.in_(("processing", "successful")),
                )
            )
        )
        or 0
    )
    if total_ok >= payment.amount_paise:
        payment.status = "refunded"
    elif total_ok > 0:
        payment.status = "partially_refunded"
    order.payment_status = payment.status


async def retry_failed_refunds_in_session(
    db: AsyncSession,
    *,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> int:
    """Retry failed automatic refunds with exponential backoff."""
    now = at or datetime.now(UTC)
    gw = gateway or RazorpayGateway()
    failed_refunds = list(
        (
            await db.execute(
                select(Refund)
                .where(
                    Refund.status == "failed",
                    Refund.retry_count < AUTO_REFUND_MAX_RETRIES,
                    Refund.next_retry_at.is_not(None),
                    Refund.next_retry_at <= now,
                )
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )

    processed = 0
    for refund in failed_refunds:
        order = await db.scalar(select(Order).where(Order.id == refund.order_id))
        payment = (
            await db.scalar(select(Payment).where(Payment.id == refund.payment_id))
            if refund.payment_id
            else None
        )
        if order is None or payment is None or not payment.gateway_payment_id:
            refund.retry_count = AUTO_REFUND_MAX_RETRIES
            refund.needs_support_review = True
            continue

        try:
            gw_res = await gw.create_refund(
                payment_id=payment.gateway_payment_id,
                amount_paise=refund.amount_paise,
                notes={"orderCode": order.order_code, "refundCode": refund.refund_code},
                receipt=refund.refund_code,
            )
            refund.gateway_refund_id = str(gw_res.get("id") or "")
            refund.status = "successful" if gw_res.get("status") == "processed" else "processing"
            refund.released_by = "system"
            refund.released_at = now
            refund.failure_reason = None
            refund.next_retry_at = None
            await _sync_payment_refund_status(db, payment, order)
            processed += 1
        except Exception as exc:
            refund.retry_count += 1
            refund.failure_reason = str(exc)[:300]
            if refund.retry_count >= AUTO_REFUND_MAX_RETRIES:
                refund.needs_support_review = True
                refund.next_retry_at = None
                notif_code = await next_business_code(db, "NTF", pad=5)
                db.add(
                    Notification(
                        notification_code=notif_code,
                        source=order.source,
                        target_role="finance_manager",
                        notif_type="error",
                        message=(
                            f"Automatic refund {refund.refund_code} for {order.order_code} "
                            f"failed after {AUTO_REFUND_MAX_RETRIES} retries"
                        ),
                        link=f"/finance/refunds/{refund.refund_code}",
                        at=now,
                    )
                )
            else:
                backoff_mins = 2**refund.retry_count
                refund.next_retry_at = now + timedelta(minutes=backoff_mins)
    return processed
