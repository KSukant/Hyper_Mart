from __future__ import annotations

import json
import logging
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.security import decrypt_secret, encrypt_secret
from app.integrations.razorpay import RazorpayGateway
from app.models.governance import AuditLog, Setting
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
        source="sample" if order.source == "sample" else "real",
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
            source="sample" if order.source == "sample" else "real",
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
                from app.services.notification_service import enqueue_event

                await enqueue_event(
                    db,
                    event_type="refund.failed_escalation",
                    recipient_type="role",
                    target_role="finance_manager",
                    entity_code=refund.refund_code,
                    link=f"/finance/refunds/{refund.refund_code}",
                    data={
                        "refundCode": refund.refund_code,
                        "orderCode": order.order_code,
                        "message": (
                            f"Automatic refund {refund.refund_code} for {order.order_code} "
                            f"failed after {AUTO_REFUND_MAX_RETRIES} retries"
                        ),
                    },
                    channels=("in_app",),
                    dedupe_key=f"refund-retry-max:{refund.refund_code}",
                    source="sample" if order.source == "sample" else "real",
                    notif_type="error",
                    at=now,
                )
            else:
                backoff_mins = 2**refund.retry_count
                refund.next_retry_at = now + timedelta(minutes=backoff_mins)
    return processed


_ENC_PAYOUT_PREFIX = "enc_payout:"


def _mask_payout(val: str) -> str:
    if "@" in val:
        local, dom = val.split("@", 1)
        return f"{local[:2]}***@{dom}"
    if len(val) <= 4:
        return "****"
    return f"****{val[-4:]}"


def _refund_summary(ref: Refund, order_code: str) -> dict[str, Any]:
    has_payout = bool(ref.failure_reason and ref.failure_reason.startswith(_ENC_PAYOUT_PREFIX))
    return {
        "refundCode": ref.refund_code,
        "orderCode": order_code,
        "refundSource": ref.refund_source,
        "amountPaise": ref.amount_paise,
        "method": ref.method,
        "status": ref.status,
        "reason": ref.reason,
        "needsSupportReview": ref.needs_support_review,
        "preparedBy": ref.prepared_by,
        "approvedBy": ref.approved_by,
        "releasedBy": ref.released_by,
        "releasedAt": ref.released_at.isoformat() if ref.released_at else None,
        "gatewayRefundId": ref.gateway_refund_id,
        "hasPayoutDetails": has_payout,
        "createdAt": ref.created_at.isoformat(),
    }


async def list_refunds_queue(
    db: AsyncSession,
    *,
    source_filter: str | None = None,
    status_filter: str | None = None,
    method_filter: str | None = None,
) -> dict[str, Any]:
    stmt = (
        select(Refund, Order.order_code)
        .join(Order, Order.id == Refund.order_id)
        .order_by(Refund.created_at.desc())
    )
    if source_filter:
        stmt = stmt.where(Refund.refund_source == source_filter)
    if status_filter:
        stmt = stmt.where(Refund.status == status_filter)
    if method_filter:
        stmt = stmt.where(Refund.method == method_filter)

    rows = (await db.execute(stmt)).all()
    items = [_refund_summary(r, oc) for r, oc in rows]
    by_status: dict[str, dict[str, int]] = {}
    total_paise = 0
    for r, _ in rows:
        total_paise += r.amount_paise
        bucket = by_status.setdefault(r.status, {"count": 0, "totalPaise": 0})
        bucket["count"] += 1
        bucket["totalPaise"] += r.amount_paise
    return {
        "items": items,
        "totalCount": len(items),
        "totalAmountPaise": total_paise,
        "byStatus": by_status,
    }


async def prepare_refund(
    db: AsyncSession,
    *,
    refund_code: str,
    note: str | None,
    payout_upi_id: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    ref = await db.scalar(select(Refund).where(Refund.refund_code == refund_code).with_for_update())
    if ref is None:
        raise AppError(code="NOT_FOUND", message="Refund not found", http_status=404)
    if ref.status == "under_review":
        order = await db.scalar(select(Order).where(Order.id == ref.order_id))
        return _refund_summary(ref, order.order_code if order else "")
    if ref.status != "requested":
        raise AppError(
            code="INVALID_STATE",
            message=f"Refund cannot be prepared from status {ref.status}",
            http_status=409,
        )
    prev = ref.status
    ref.status = "under_review"
    ref.prepared_by = actor.employee_id
    if payout_upi_id:
        enc_key = get_settings().TOTP_ENCRYPTION_KEY
        if not enc_key:
            raise AppError(
                code="CONFIG_ERROR", message="Encryption key not configured", http_status=500
            )
        ref.failure_reason = f"{_ENC_PAYOUT_PREFIX}{encrypt_secret(payout_upi_id.strip(), enc_key)}"

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD"),
            source=ref.source,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="refund.prepare",
            entity="refund",
            entity_code=ref.refund_code,
            before_state=json.dumps({"status": prev}),
            after_state=json.dumps({"status": ref.status}),
            reason=note,
        )
    )
    await db.commit()
    order = await db.scalar(select(Order).where(Order.id == ref.order_id))
    return _refund_summary(ref, order.order_code if order else "")


async def decide_refund(
    db: AsyncSession,
    *,
    refund_code: str,
    decision: str,
    reason: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    ref = await db.scalar(select(Refund).where(Refund.refund_code == refund_code).with_for_update())
    if ref is None:
        raise AppError(code="NOT_FOUND", message="Refund not found", http_status=404)
    order = await db.scalar(select(Order).where(Order.id == ref.order_id).with_for_update())
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)

    target = "approved" if decision == "approve" else "rejected"
    if ref.status == target:
        return _refund_summary(ref, order.order_code)
    if decision == "approve" and ref.status not in ("requested", "under_review"):
        raise AppError(
            code="INVALID_STATE",
            message=f"Refund cannot be approved from status {ref.status}",
            http_status=409,
        )
    if decision == "reject":
        if ref.status not in ("requested", "under_review", "approved"):
            raise AppError(
                code="INVALID_STATE",
                message=f"Refund cannot be rejected from status {ref.status}",
                http_status=409,
            )
        if not reason:
            raise AppError(
                code="VALIDATION_ERROR", message="Rejection reason is required", http_status=422
            )

    if decision == "approve":
        other_sum = int(
            (
                await db.scalar(
                    select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                        Refund.order_id == order.id,
                        Refund.id != ref.id,
                        Refund.status != "rejected",
                    )
                )
            )
            or 0
        )
        paid_cap = order.final_payable_paise or order.payable_paise
        if other_sum + ref.amount_paise > paid_cap:
            raise AppError(
                code="REFUND_EXCEEDS_PAID",
                message="Total refunds for order cannot exceed paid amount",
                http_status=409,
            )

    prev = ref.status
    ref.status = target
    ref.approved_by = actor.employee_id
    if reason and decision == "reject":
        ref.reason = f"{ref.reason} | Rejected: {reason}"

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD"),
            source=ref.source,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action=f"refund.{decision}",
            entity="refund",
            entity_code=ref.refund_code,
            before_state=json.dumps({"status": prev}),
            after_state=json.dumps({"status": target}),
            reason=reason,
        )
    )
    from app.services.notification_service import (
        enqueue_event,
        resolve_customer_notification_target,
    )

    rec_code = await resolve_customer_notification_target(db, order.customer_id)
    if rec_code is not None:
        await enqueue_event(
            db,
            event_type="refund.approved" if target == "approved" else "refund.rejected",
            recipient_type="customer",
            recipient_id=rec_code,
            entity_code=ref.refund_code,
            link=f"/orders/{order.order_code}",
            data={
                "refundCode": ref.refund_code,
                "orderCode": order.order_code,
                "amountRupees": round(ref.amount_paise / 100),
                "message": f"Your refund {ref.refund_code} was {target}.",
            },
            channels=("in_app",),
            dedupe_key=f"refund-decide:{ref.refund_code}:{target}",
            source=ref.source,
        )
    await db.commit()
    return _refund_summary(ref, order.order_code)


async def release_refund_payout(
    db: AsyncSession,
    *,
    refund_code: str,
    utr_reference: str | None,
    note: str | None,
    actor: PermissionActor,
    gateway: RazorpayGateway | None = None,
) -> dict[str, Any]:
    ref = await db.scalar(select(Refund).where(Refund.refund_code == refund_code).with_for_update())
    if ref is None:
        raise AppError(code="NOT_FOUND", message="Refund not found", http_status=404)
    order = await db.scalar(select(Order).where(Order.id == ref.order_id).with_for_update())
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)

    # Idempotent release
    if ref.status in ("processing", "successful"):
        return _refund_summary(ref, order.order_code)
    if ref.status != "approved":
        raise AppError(
            code="INVALID_STATE",
            message=f"Refund must be approved before release (got {ref.status})",
            http_status=409,
        )

    sep_setting = await db.scalar(
        select(Setting.value_json).where(Setting.key == "finance.require_different_approver")
    )
    if bool(sep_setting) and ref.approved_by == actor.employee_id:
        raise AppError(
            code="SAME_APPROVER",
            message="Approver and releaser must be different staff members",
            http_status=403,
        )

    other_sum = int(
        (
            await db.scalar(
                select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                    Refund.order_id == order.id,
                    Refund.id != ref.id,
                    Refund.status != "rejected",
                )
            )
        )
        or 0
    )
    paid_cap = order.final_payable_paise or order.payable_paise
    if other_sum + ref.amount_paise > paid_cap:
        raise AppError(
            code="REFUND_EXCEEDS_PAID",
            message="Total refunds for order cannot exceed paid amount",
            http_status=409,
        )

    now = datetime.now(UTC)
    prev = ref.status

    if ref.method == "cod":
        if not utr_reference or len(utr_reference.strip()) < 4:
            raise AppError(
                code="VALIDATION_ERROR",
                message="UTR / bank transfer reference is required for COD manual refund release",
                http_status=422,
            )
        ref.gateway_refund_id = utr_reference.strip()
        ref.status = "successful"
        ref.released_by = actor.employee_id
        ref.released_at = now
    else:
        if ref.payment_id is None:
            raise AppError(
                code="INVALID_STATE",
                message="Online refund is missing payment reference",
                http_status=409,
            )
        locked_pay = await db.scalar(
            select(Payment).where(Payment.id == ref.payment_id).with_for_update()
        )
        if locked_pay is None or not locked_pay.gateway_payment_id:
            raise AppError(
                code="INVALID_STATE",
                message="Captured gateway payment not found",
                http_status=409,
            )
        gw = gateway or RazorpayGateway()
        gw_res = await gw.create_refund(
            payment_id=locked_pay.gateway_payment_id,
            amount_paise=ref.amount_paise,
            notes={"orderCode": order.order_code, "refundCode": ref.refund_code},
            receipt=ref.refund_code,
        )
        ref.gateway_refund_id = str(gw_res.get("id") or "")
        ref.status = "successful" if gw_res.get("status") == "processed" else "processing"
        ref.released_by = actor.employee_id
        ref.released_at = now
        await _sync_payment_refund_status(db, locked_pay, order)

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD"),
            source=ref.source,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="refund.release",
            entity="refund",
            entity_code=ref.refund_code,
            before_state=json.dumps({"status": prev}),
            after_state=json.dumps(
                {
                    "status": ref.status,
                    "method": ref.method,
                    "gatewayRefundId": ref.gateway_refund_id,
                }
            ),
            reason=note,
        )
    )
    from app.models.identity import Customer
    from app.services.notification_service import enqueue_event, notification_target_for_customer

    cust = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
    if cust is not None:
        rec_code = notification_target_for_customer(cust)
        first_name = (cust.full_name or "").strip().split(" ")[0] or "there"
        await enqueue_event(
            db,
            event_type="refund.processed",
            recipient_type="customer",
            recipient_id=rec_code,
            entity_code=ref.refund_code,
            link=f"/orders/{order.order_code}",
            data={
                "refundCode": ref.refund_code,
                "orderCode": order.order_code,
                "amountRupees": round(ref.amount_paise / 100),
                "firstName": first_name,
            },
            channels=("in_app", "email"),
            dedupe_key=f"refund-processed:{ref.refund_code}",
            source=ref.source,
        )
    await db.commit()
    return _refund_summary(ref, order.order_code)


async def reveal_cod_payout_details(
    db: AsyncSession,
    *,
    refund_code: str,
    reason: str,
    actor: PermissionActor,
) -> dict[str, Any]:
    ref = await db.scalar(select(Refund).where(Refund.refund_code == refund_code))
    if ref is None:
        raise AppError(code="NOT_FOUND", message="Refund not found", http_status=404)
    if not ref.failure_reason or not ref.failure_reason.startswith(_ENC_PAYOUT_PREFIX):
        raise AppError(
            code="NOT_FOUND", message="No encrypted COD payout details stored", http_status=404
        )
    enc_key = get_settings().TOTP_ENCRYPTION_KEY
    if not enc_key:
        raise AppError(
            code="CONFIG_ERROR", message="Encryption key not configured", http_status=500
        )
    plain = decrypt_secret(ref.failure_reason[len(_ENC_PAYOUT_PREFIX) :], enc_key)

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD"),
            source=ref.source,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="refund.payout.reveal",
            entity="refund",
            entity_code=ref.refund_code,
            reason=reason,
        )
    )
    await db.commit()
    return {
        "refundCode": ref.refund_code,
        "maskedPayout": _mask_payout(plain),
        "payoutDetails": plain,
    }
