from __future__ import annotations

import hashlib
import json
import logging
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.integrations.razorpay import (
    RazorpayGateway,
    verify_checkout_signature,
    verify_webhook_signature,
)
from app.models.governance import AuditLog
from app.models.identity import Customer
from app.models.orders import Order, OrderStatusHistory
from app.models.payments import Payment, PaymentAttempt, WebhookEvent
from app.models.refunds import Refund
from app.services.refund_service import create_refund

logger = logging.getLogger("hypermart.payments")


def _popup_payload(
    *,
    order: Order,
    payment: Payment,
    customer_name: str,
    customer_phone: str | None,
    settings: Settings,
) -> dict[str, Any]:
    return {
        "paymentCode": payment.payment_code,
        "method": payment.method,
        "status": payment.status,
        "keyId": settings.razorpay_key_id,
        "gatewayOrderId": payment.gateway_order_id,
        "amountPaise": order.payable_paise,
        "currency": "INR",
        "orderCode": order.order_code,
        "reservationExpiresAt": (
            order.reservation_expires_at.isoformat() if order.reservation_expires_at else None
        ),
        "prefill": {
            "name": customer_name,
            "contact": customer_phone or "",
        },
    }


async def start_online_payment(
    db: AsyncSession,
    *,
    order: Order,
    payment: Payment,
    customer: Customer,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    """Create a gateway order for an online checkout and return Razorpay popup payload."""
    cfg = settings or get_settings()
    gw = gateway or RazorpayGateway(cfg)
    now = at or datetime.now(UTC)

    gw_order = await gw.create_order(
        amount_paise=order.payable_paise,
        receipt=order.order_code,
        notes={"orderCode": order.order_code, "paymentCode": payment.payment_code},
    )
    gw_order_id = str(gw_order["id"])

    payment.gateway_order_id = gw_order_id
    payment.status = "pending"
    order.payment_status = "pending"

    max_attempt = int(
        (
            await db.scalar(
                select(func.coalesce(func.max(PaymentAttempt.attempt_no), 0)).where(
                    PaymentAttempt.payment_id == payment.id
                )
            )
        )
        or 0
    )
    db.add(
        PaymentAttempt(
            source="sample" if order.source == "sample" else "real",
            payment_id=payment.id,
            attempt_no=max_attempt + 1,
            gateway="razorpay",
            gateway_order_id=gw_order_id,
            status="initiated",
            amount_paise=order.payable_paise,
        )
    )

    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source="sample" if order.source == "sample" else "real",
            actor_id=customer.customer_code,
            actor_role="customer",
            action="payment.order_created",
            entity="payment",
            entity_code=payment.payment_code,
            after_state=json.dumps(
                {
                    "orderCode": order.order_code,
                    "gatewayOrderId": gw_order_id,
                    "amountPaise": order.payable_paise,
                    "status": payment.status,
                }
            ),
            at=now,
        )
    )

    return _popup_payload(
        order=order,
        payment=payment,
        customer_name=customer.full_name,
        customer_phone=customer.phone_e164,
        settings=cfg,
    )


async def retry_online_payment(
    db: AsyncSession,
    *,
    customer_id: UUID,
    order_code: str,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    """Retry payment for a still-unexpired placed online order."""
    now = at or datetime.now(UTC)
    cfg = settings or get_settings()

    order = (
        await db.execute(
            select(Order)
            .where(Order.order_code == order_code, Order.customer_id == customer_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    if order.status != "placed" or order.payment_method == "cod":
        raise AppError(
            "PAYMENT_RETRY_NOT_ALLOWED",
            f"Payment cannot be retried for order in '{order.status}' status",
            http_status=409,
        )
    if order.reservation_expires_at is not None and order.reservation_expires_at <= now:
        raise AppError(
            "PAYMENT_WINDOW_EXPIRED",
            "The 15-minute payment window for this order has expired",
            http_status=409,
        )

    payment = (
        await db.execute(
            select(Payment)
            .where(Payment.order_id == order.id)
            .order_by(Payment.created_at.desc())
            .with_for_update()
        )
    ).scalar_one_or_none()
    if payment is None:
        raise AppError("NOT_FOUND", "Payment record not found", http_status=404)
    if payment.status == "successful":
        raise AppError("ALREADY_PAID", "Order is already paid", http_status=409)

    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    assert customer is not None

    if payment.gateway_order_id and payment.status == "pending":
        return _popup_payload(
            order=order,
            payment=payment,
            customer_name=customer.full_name,
            customer_phone=customer.phone_e164,
            settings=cfg,
        )

    return await start_online_payment(
        db,
        order=order,
        payment=payment,
        customer=customer,
        settings=cfg,
        gateway=gateway,
        at=now,
    )


async def mark_payment_successful(
    db: AsyncSession,
    *,
    order_id: UUID,
    payment_id: UUID,
    gateway_payment_id: str,
    actor_id: str,
    actor_role: str,
    gateway_method: str | None = None,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    """Single guarded payment-success transition shared by /verify and webhooks.

    Always acquires row locks in Order -> Payment order to avoid deadlocks with expiry worker.
    """
    now = at or datetime.now(UTC)

    order = (
        await db.execute(select(Order).where(Order.id == order_id).with_for_update())
    ).scalar_one()
    payment = (
        await db.execute(select(Payment).where(Payment.id == payment_id).with_for_update())
    ).scalar_one()

    if payment.status == "successful":
        return {
            "orderCode": order.order_code,
            "status": order.status,
            "paymentStatus": payment.status,
            "gatewayPaymentId": payment.gateway_payment_id,
            "idempotent": True,
            "latePayment": order.status == "cancelled",
        }

    payment.gateway_payment_id = gateway_payment_id
    if gateway_method and gateway_method in ("upi", "card", "netbanking", "wallet"):
        payment.method = gateway_method
        order.payment_method = gateway_method

    if order.status == "cancelled":
        # Late payment after reservation expiry: keep order cancelled, auto-refund & flag Support
        payment.status = "successful"
        notes = list(order.notes or [])
        if "late_payment_refund_flagged" not in notes:
            notes.append("late_payment_refund_flagged")
        order.notes = notes

        refund = await create_refund(
            db,
            order=order,
            payment=payment,
            amount_paise=payment.amount_paise,
            reason="Late payment received after 15-minute reservation timeout",
            refund_source="cancellation",
            initiated_by="system",
            auto_release=True,
            needs_support_review=True,
            gateway=gateway,
            at=now,
        )

        from app.services.notification_service import enqueue_event

        await enqueue_event(
            db,
            event_type="payment.late_flag",
            recipient_type="role",
            target_role="support_agent",
            entity_code=order.order_code,
            link=f"/support/orders/{order.order_code}",
            data={
                "orderCode": order.order_code,
                "amountRupees": round(payment.amount_paise / 100),
                "message": (
                    f"Late payment received on cancelled order {order.order_code}; "
                    f"automatic refund {refund.refund_code} ({refund.status})"
                ),
            },
            channels=("in_app",),
            dedupe_key=f"late-payment:{order.order_code}:{payment.id}",
            source="sample" if order.source == "sample" else "real",
            notif_type="warning",
            at=now,
        )

        audit_code = await next_business_code(db, "AUD", pad=5)
        db.add(
            AuditLog(
                audit_code=audit_code,
                source="sample" if order.source == "sample" else "real",
                actor_id=actor_id,
                actor_role=actor_role,
                action="payment.late_payment_refunded",
                entity="order",
                entity_code=order.order_code,
                after_state=json.dumps(
                    {
                        "orderStatus": order.status,
                        "refundCode": refund.refund_code,
                        "refundStatus": refund.status,
                    }
                ),
                reason="Late payment after timeout",
                at=now,
            )
        )

        return {
            "orderCode": order.order_code,
            "status": order.status,
            "paymentStatus": order.payment_status,
            "gatewayPaymentId": gateway_payment_id,
            "idempotent": False,
            "latePayment": True,
            "refundCode": refund.refund_code,
            "refundStatus": refund.status,
        }

    if order.status != "placed":
        raise AppError(
            "INVALID_ORDER_STATE",
            f"Cannot mark payment successful for order in '{order.status}' status",
            http_status=409,
        )

    payment.status = "successful"
    order.status = "confirmed"
    order.payment_status = "successful"
    order.reservation_expires_at = None

    latest_attempt = (
        await db.execute(
            select(PaymentAttempt)
            .where(PaymentAttempt.payment_id == payment.id)
            .order_by(PaymentAttempt.attempt_no.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if latest_attempt is not None:
        latest_attempt.status = "successful"
        latest_attempt.gateway_payment_id = gateway_payment_id

    db.add(
        OrderStatusHistory(
            source="sample" if order.source == "sample" else "real",
            order_id=order.id,
            from_status="placed",
            to_status="confirmed",
            actor_id=actor_id,
            actor_role=actor_role,
            note=f"Online payment captured ({payment.payment_code})",
            at=now,
        )
    )

    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source="sample" if order.source == "sample" else "real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="payment.captured",
            entity="payment",
            entity_code=payment.payment_code,
            after_state=json.dumps(
                {
                    "orderCode": order.order_code,
                    "orderStatus": "confirmed",
                    "paymentStatus": "successful",
                    "amountPaise": payment.amount_paise,
                }
            ),
            at=now,
        )
    )

    from app.models.identity import Customer
    from app.services.notification_service import enqueue_event, notification_target_for_customer

    cust = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
    if cust is not None:
        first_name = (cust.full_name or "").strip().split(" ")[0] or "there"
        await enqueue_event(
            db,
            event_type="order.confirmed",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(cust),
            entity_code=order.order_code,
            link=f"/orders/{order.order_code}",
            data={
                "orderCode": order.order_code,
                "amountRupees": round(order.payable_paise / 100),
                "firstName": first_name,
            },
            channels=("in_app", "email"),
            dedupe_key=f"order-confirmed:{order.order_code}",
            source="sample" if order.source == "sample" else "real",
            at=now,
        )

    return {
        "orderCode": order.order_code,
        "status": order.status,
        "paymentStatus": order.payment_status,
        "gatewayPaymentId": gateway_payment_id,
        "idempotent": False,
        "latePayment": False,
    }


async def verify_browser_payment(
    db: AsyncSession,
    *,
    customer_id: UUID,
    gateway_order_id: str,
    gateway_payment_id: str,
    signature: str,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    """Verify Razorpay browser callback signature, validate gateway payment, and confirm order."""
    cfg = settings or get_settings()
    gw = gateway or RazorpayGateway(cfg)

    if not verify_checkout_signature(
        gateway_order_id, gateway_payment_id, signature, cfg.razorpay_key_secret
    ):
        logger.warning(
            "Invalid Razorpay checkout signature gateway_order_id=%s",
            gateway_order_id,
        )
        raise AppError("INVALID_SIGNATURE", "Invalid payment signature", http_status=400)

    row = (
        await db.execute(
            select(Payment, Order)
            .join(Order, Order.id == Payment.order_id)
            .where(
                Payment.gateway_order_id == gateway_order_id,
                Order.customer_id == customer_id,
            )
        )
    ).first()
    if row is None:
        raise AppError("NOT_FOUND", "Payment order not found", http_status=404)
    payment, order = row

    gw_pay = await gw.fetch_payment(gateway_payment_id)
    gw_status = str(gw_pay.get("status") or "")
    gw_currency = str(gw_pay.get("currency") or "INR")
    gw_amount = gw_pay.get("amount")
    gw_ord = gw_pay.get("order_id")

    if gw_ord is not None and str(gw_ord) != gateway_order_id:
        raise AppError("PAYMENT_MISMATCH", "Payment order ID mismatch", http_status=400)
    if gw_amount is not None and int(gw_amount) != payment.amount_paise:
        raise AppError("PAYMENT_MISMATCH", "Payment amount mismatch", http_status=400)
    if gw_currency != "INR":
        raise AppError("PAYMENT_MISMATCH", "Payment currency mismatch", http_status=400)
    if gw_status not in ("authorized", "captured"):
        raise AppError("PAYMENT_MISMATCH", "Payment is not authorized or captured", http_status=400)

    if gw_status == "authorized":
        await gw.capture_payment(
            gateway_payment_id, amount_paise=payment.amount_paise, currency="INR"
        )

    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    actor_code = customer.customer_code if customer else str(customer_id)

    return await mark_payment_successful(
        db,
        order_id=order.id,
        payment_id=payment.id,
        gateway_payment_id=gateway_payment_id,
        actor_id=actor_code,
        actor_role="customer",
        gateway_method=str(gw_pay.get("method") or "") or None,
        gateway=gw,
        at=at,
    )


async def apply_webhook_event(
    db: AsyncSession,
    *,
    event: WebhookEvent,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> str:
    """Apply a stored WebhookEvent idempotently; returns 'processed' or 'ignored'."""
    now = at or datetime.now(UTC)
    payload = event.payload_json or {}
    event_type = event.event_type
    inner = payload.get("payload", {}) if isinstance(payload, dict) else {}

    if event_type in ("payment.authorized", "payment.captured", "order.paid"):
        pay_entity = inner.get("payment", {}).get("entity", {})
        ord_entity = inner.get("order", {}).get("entity", {})
        gw_payment_id = str(pay_entity.get("id") or "")
        gw_order_id = str(pay_entity.get("order_id") or ord_entity.get("id") or "")
        if not gw_order_id or not gw_payment_id:
            return "ignored"

        row = (
            await db.execute(
                select(Payment, Order)
                .join(Order, Order.id == Payment.order_id)
                .where(Payment.gateway_order_id == gw_order_id)
            )
        ).first()
        if row is None:
            from app.services.order_edit_service import apply_adjustment_payment_from_gateway

            amt = pay_entity.get("amount")
            handled = await apply_adjustment_payment_from_gateway(
                db,
                None,
                gateway_order_id=gw_order_id,
                gateway_payment_id=gw_payment_id,
                amount_paise=int(amt) if amt is not None else None,
                now=now,
            )
            return "processed" if handled else "ignored"
        payment, order = row

        gw_amount = pay_entity.get("amount")
        if gw_amount is not None and int(gw_amount) != payment.amount_paise:
            raise AppError("PAYMENT_MISMATCH", "Webhook payment amount mismatch", http_status=400)

        await mark_payment_successful(
            db,
            order_id=order.id,
            payment_id=payment.id,
            gateway_payment_id=gw_payment_id,
            actor_id="razorpay_webhook",
            actor_role="system",
            gateway_method=str(pay_entity.get("method") or "") or None,
            gateway=gateway,
            at=now,
        )
        return "processed"

    if event_type == "payment.failed":
        pay_entity = inner.get("payment", {}).get("entity", {})
        gw_order_id = str(pay_entity.get("order_id") or "")
        gw_payment_id = str(pay_entity.get("id") or "")
        err_code = str(pay_entity.get("error_code") or "PAYMENT_FAILED")
        err_desc = str(pay_entity.get("error_description") or "Payment failed")
        if not gw_order_id:
            return "ignored"

        failed_payment: Payment | None = (
            await db.execute(
                select(Payment).where(Payment.gateway_order_id == gw_order_id).with_for_update()
            )
        ).scalar_one_or_none()
        if failed_payment is None or failed_payment.status == "successful":
            return "ignored"

        failed_payment.status = "failed"
        failed_payment.failure_reason = f"{err_code}: {err_desc}"[:300]
        max_attempt = int(
            (
                await db.scalar(
                    select(func.coalesce(func.max(PaymentAttempt.attempt_no), 0)).where(
                        PaymentAttempt.payment_id == failed_payment.id
                    )
                )
            )
            or 0
        )
        db.add(
            PaymentAttempt(
                source=failed_payment.source,
                payment_id=failed_payment.id,
                attempt_no=max_attempt + 1,
                gateway="razorpay",
                gateway_order_id=gw_order_id,
                gateway_payment_id=gw_payment_id or None,
                status="failed",
                amount_paise=failed_payment.amount_paise,
                error_code=err_code[:64],
                error_description=err_desc[:300],
            )
        )
        return "processed"

    if event_type in ("refund.processed", "refund.failed"):
        rf_entity = inner.get("refund", {}).get("entity", {})
        gw_rf_id = str(rf_entity.get("id") or "")
        if not gw_rf_id:
            return "ignored"
        refund = (
            await db.execute(
                select(Refund).where(Refund.gateway_refund_id == gw_rf_id).with_for_update()
            )
        ).scalar_one_or_none()
        if refund is None:
            return "ignored"
        if event_type == "refund.processed":
            refund.status = "successful"
            refund.released_at = refund.released_at or now
        else:
            refund.status = "failed"
            refund.failure_reason = str(rf_entity.get("error_reason") or "Webhook refund.failed")
        return "processed"

    return "ignored"


async def handle_razorpay_webhook(
    db: AsyncSession,
    *,
    raw_body: bytes,
    signature: str,
    event_id_header: str | None,
    client_ip: str | None,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    """Verify webhook signature, deduplicate by event_id, store and process event."""
    cfg = settings or get_settings()
    now = at or datetime.now(UTC)

    if not verify_webhook_signature(raw_body, signature, cfg.razorpay_webhook_secret):
        logger.warning("Invalid Razorpay webhook signature ip=%s", client_ip or "unknown")
        raise AppError("INVALID_SIGNATURE", "Invalid webhook signature", http_status=400)

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception as exc:
        raise AppError("VALIDATION_ERROR", "Invalid JSON webhook payload", http_status=400) from exc

    payload_hash = hashlib.sha256(raw_body).hexdigest()
    event_id = (event_id_header or "").strip() or str(payload.get("event_id") or payload_hash)
    event_type = str(payload.get("event") or "unknown")

    existing = await db.scalar(select(WebhookEvent).where(WebhookEvent.event_id == event_id))
    if existing is not None:
        return {"received": True, "duplicate": True, "eventId": event_id}

    ev = WebhookEvent(
        event_id=event_id,
        provider="razorpay",
        event_type=event_type,
        payload_hash=payload_hash,
        payload_json=payload,
        result="pending",
        received_at=now,
    )
    db.add(ev)
    await db.flush()

    try:
        result = await apply_webhook_event(db, event=ev, gateway=gateway, at=now)
        ev.result = result
        ev.processed_at = now
    except Exception as exc:
        logger.warning(
            "Webhook processing failed event_id=%s type=%s err=%s",
            event_id,
            event_type,
            type(exc).__name__,
        )
        ev.result = "failed"
        ev.error_message = str(exc)[:300]

    return {"received": True, "duplicate": False, "eventId": event_id, "result": ev.result}
