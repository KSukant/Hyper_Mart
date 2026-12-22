from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.governance import AuditLog
from app.models.identity import Customer
from app.models.orders import Order, OrderStatusHistory
from app.models.support import CaseMessage, SupportCase
from app.models.trust import CodConfirmToken, CustomerTrust, TrustEvent
from app.services.inventory_service import release_reservation
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.pricing_engine import get_effective_settings

COD_ADVANCE_THRESHOLD_PAISE = 300_000  # Rs.3,000 (only if cod.highValueAdvanceEnabled=true)
COD_CONFIRM_WINDOW_MINUTES = 20
COUNTED_REFUSAL_CODES = ("changed_mind", "refused_no_reason", "fake_address")

RIDER_FAIL_REASON_MAP: dict[str, str] = {
    "Changed mind": "changed_mind",
    "Refused without reason": "refused_no_reason",
    "Fake / wrong address": "fake_address",
    "Customer refused": "refused_no_reason",
    "Refused at doorstep": "refused_no_reason",
    "Customer no-show": "no_show",
    "Customer unavailable": "no_show",
    "COD cash not ready": "cash_not_ready",
    "Address not found": "fake_address",
    "Phone unreachable": "unreachable",
}


async def _counted_refusals_90d(
    db: AsyncSession, customer_id: UUID, *, at: datetime | None = None
) -> int:
    now = at or datetime.now(UTC)
    cutoff = now - timedelta(days=90)
    cnt = await db.scalar(
        select(func.count())
        .select_from(TrustEvent)
        .where(
            TrustEvent.customer_id == customer_id,
            TrustEvent.event_type.in_(COUNTED_REFUSAL_CODES),
            TrustEvent.created_at >= cutoff,
        )
    )
    return int(cnt or 0)


def compute_cod_tier_from_stats(
    *,
    successful_cod_count: int,
    counted_refusals_90d: int,
) -> str:
    if counted_refusals_90d >= 2:
        return "risky"
    if successful_cod_count >= 3 and counted_refusals_90d == 0:
        return "trusted"
    return "new"


async def get_or_create_trust(db: AsyncSession, customer_id: UUID) -> CustomerTrust:
    row = await db.scalar(select(CustomerTrust).where(CustomerTrust.customer_id == customer_id))
    if row is None:
        row = CustomerTrust(
            customer_id=customer_id, score=100, cod_tier="new", manual_override=False
        )
        db.add(row)
        await db.flush()
    return row


async def record_trust_event(
    db: AsyncSession,
    *,
    customer_id: UUID,
    event_type: str,
    delta: int = 0,
    reason: str,
    order_code: str | None = None,
    actor_id: str = "system",
    at: datetime | None = None,
) -> CustomerTrust:
    now = at or datetime.now(UTC)
    trust = await db.scalar(
        select(CustomerTrust).where(CustomerTrust.customer_id == customer_id).with_for_update()
    )
    if trust is None:
        trust = CustomerTrust(
            customer_id=customer_id, score=100, cod_tier="new", manual_override=False
        )
        db.add(trust)
        await db.flush()

    trust.last_event_at = now
    if event_type == "cod_delivered":
        trust.successful_cod_count += 1
    elif event_type in COUNTED_REFUSAL_CODES:
        trust.failed_cod_count += 1
        if event_type == "fake_address":
            trust.no_show_30d += 1
        else:
            trust.fake_refusal_30d += 1

    db.add(
        TrustEvent(
            customer_id=customer_id,
            order_code=order_code,
            event_type=event_type,
            delta=0,
            reason=reason[:240],
            actor_id=actor_id,
            created_at=now,
        )
    )
    await db.flush()

    if not trust.manual_override:
        refusals_90d = await _counted_refusals_90d(db, customer_id, at=now)
        trust.cod_tier = compute_cod_tier_from_stats(
            successful_cod_count=trust.successful_cod_count,
            counted_refusals_90d=refusals_90d,
        )
    await db.flush()
    return trust


async def evaluate_cod_gate(
    db: AsyncSession,
    *,
    customer_id: UUID,
    payable_paise: int,
    redis: Redis | None = None,
) -> dict[str, Any]:
    trust = await get_or_create_trust(db, customer_id)
    tier = trust.cod_tier
    high_value_enabled = False
    if redis is not None:
        eff = await get_effective_settings(db, redis)
        high_value_enabled = bool(eff.get("cod.highValueAdvanceEnabled", False))

    require_advance = (tier == "risky") or (
        high_value_enabled and payable_paise > COD_ADVANCE_THRESHOLD_PAISE
    )
    advance_paise = (
        int(
            (Decimal(payable_paise) * Decimal("0.20")).quantize(
                Decimal("1"), rounding=ROUND_HALF_UP
            )
        )
        if require_advance
        else 0
    )
    cod_due_paise = payable_paise - advance_paise
    require_confirm = (tier == "new") and (not require_advance)
    return {
        "allowed": True,
        "tier": tier,
        "score": trust.score,
        "manualOverride": trust.manual_override,
        "require20PctAdvance": require_advance,
        "advancePaise": advance_paise,
        "codDuePaise": cod_due_paise,
        "requireConfirm": require_confirm,
        "reason": (
            "20% online advance required for this COD order; balance due on delivery."
            if require_advance
            else None
        ),
    }


async def issue_cod_confirm_token(
    db: AsyncSession,
    *,
    order: Order,
    at: datetime | None = None,
) -> str:
    now = at or datetime.now(UTC)
    raw = secrets.token_urlsafe(24)
    token_hash = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    deadline = order.cod_confirm_deadline or (now + timedelta(minutes=COD_CONFIRM_WINDOW_MINUTES))
    order.cod_confirm_required = True
    order.cod_confirm_deadline = deadline
    existing = await db.scalar(select(CodConfirmToken).where(CodConfirmToken.order_id == order.id))
    if existing is None:
        db.add(
            CodConfirmToken(
                order_id=order.id,
                token_hash=token_hash,
                expires_at=deadline,
            )
        )
    cust = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
    if cust is not None:
        await enqueue_event(
            db,
            event_type="cod.confirm_required",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(cust),
            entity_code=order.order_code,
            link=f"/orders/{order.order_code}?confirmCod=1",
            data={
                "orderCode": order.order_code,
                "deadline": deadline.isoformat(),
                "message": (
                    f"Please confirm your COD order {order.order_code} within 20 minutes "
                    "to avoid auto-cancellation."
                ),
            },
            channels=("in_app",),
            dedupe_key=f"cod.confirm:{order.order_code}",
            at=now,
        )
    await db.flush()
    return raw


async def confirm_cod_order(
    db: AsyncSession,
    *,
    customer_id: UUID,
    order_code: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    order = await db.scalar(
        select(Order)
        .where(Order.order_code == order_code, Order.customer_id == customer_id)
        .with_for_update()
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status == "cancelled":
        raise AppError("INVALID_STATE", "Order is already cancelled", http_status=409)
    if order.cod_confirmed_at is None:
        order.cod_confirmed_at = now
        tok = await db.scalar(select(CodConfirmToken).where(CodConfirmToken.order_id == order.id))
        if tok is not None:
            tok.confirmed_at = now
    await db.flush()
    return {
        "orderCode": order.order_code,
        "codConfirmedAt": order.cod_confirmed_at.isoformat(),
    }


async def cancel_unconfirmed_cod_orders_in_session(
    db: AsyncSession, *, at: datetime | None = None
) -> int:
    now = at or datetime.now(UTC)
    orders = list(
        (
            await db.scalars(
                select(Order)
                .where(
                    Order.cod_confirm_required.is_(True),
                    Order.cod_confirmed_at.is_(None),
                    Order.cod_confirm_deadline.is_not(None),
                    Order.cod_confirm_deadline <= now,
                    Order.status.in_(("confirmed", "on_hold")),
                )
                .with_for_update(skip_locked=True)
            )
        ).all()
    )
    cancelled = 0
    for order in orders:
        prev = order.status
        order.status = "cancelled"
        order.cancellation_json = {
            "cancelledBy": "system",
            "reason": "COD order not confirmed within 20 minutes",
            "at": now.isoformat(),
        }
        await release_reservation(db, order_code=order.order_code)
        tok = await db.scalar(select(CodConfirmToken).where(CodConfirmToken.order_id == order.id))
        if tok is not None:
            tok.cancelled_at = now
        db.add(
            OrderStatusHistory(
                source=order.source,
                order_id=order.id,
                from_status=prev,
                to_status="cancelled",
                actor_id="system",
                actor_role="system",
                note="Auto-cancelled: COD confirmation deadline expired",
                at=now,
            )
        )
        cust = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
        if cust is not None:
            await enqueue_event(
                db,
                event_type="cod.auto_cancelled",
                recipient_type="customer",
                recipient_id=notification_target_for_customer(cust),
                entity_code=order.order_code,
                link=f"/orders/{order.order_code}",
                data={
                    "orderCode": order.order_code,
                    "message": (
                        f"Order {order.order_code} was cancelled because COD was not confirmed."
                    ),
                },
                channels=("in_app",),
                dedupe_key=f"cod.autocancel:{order.order_code}",
                at=now,
            )
        cancelled += 1
    await db.flush()
    return cancelled


async def nightly_trust_recovery_in_session(db: AsyncSession, *, at: datetime | None = None) -> int:
    """Re-evaluate non-manually-overridden risky customers whose 90-day refusal window cleared."""
    now = at or datetime.now(UTC)
    rows = list(
        (
            await db.scalars(
                select(CustomerTrust).where(
                    CustomerTrust.cod_tier == "risky",
                    CustomerTrust.manual_override.is_(False),
                )
            )
        ).all()
    )
    recovered = 0
    for tr in rows:
        cnt = await _counted_refusals_90d(db, tr.customer_id, at=now)
        if cnt < 2:
            tr.cod_tier = compute_cod_tier_from_stats(
                successful_cod_count=tr.successful_cod_count,
                counted_refusals_90d=cnt,
            )
            recovered += 1
    await db.flush()
    return recovered


async def submit_cod_appeal(
    db: AsyncSession,
    *,
    customer_id: UUID,
    order_code: str | None,
    reason: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    order_id: UUID | None = None
    if order_code:
        order = await db.scalar(
            select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
        )
        if order is not None:
            order_id = order.id
    case_code = await next_business_code(db, "CASE", pad=4)
    sc = SupportCase(
        case_code=case_code,
        source="real",
        customer_id=customer_id,
        order_id=order_id,
        category="cod_appeal",
        priority="normal",
        status="open",
    )
    db.add(sc)
    await db.flush()
    db.add(
        CaseMessage(
            source="real",
            case_id=sc.id,
            author_id=str(customer_id),
            author_role="customer",
            internal=False,
            body=reason.strip(),
        )
    )
    await enqueue_event(
        db,
        event_type="cod.appeal_opened",
        recipient_type="role",
        target_role="operations_manager",
        warehouse_code="wh-cbe-01",
        entity_code=case_code,
        link="/portal/cod-protection",
        data={"caseCode": case_code},
        channels=("in_app",),
        dedupe_key=f"cod.appeal:{case_code}",
        at=now,
    )
    await db.flush()
    return {"caseCode": case_code, "status": "open"}


async def ops_cod_protection_overview(db: AsyncSession) -> dict[str, Any]:
    rows = (
        await db.execute(
            select(CustomerTrust, Customer)
            .join(Customer, Customer.id == CustomerTrust.customer_id)
            .order_by(CustomerTrust.failed_cod_count.desc(), CustomerTrust.updated_at.desc())
            .limit(100)
        )
    ).all()
    customers = [
        {
            "customerCode": c.customer_code,
            "name": c.full_name,
            "score": tr.score,
            "codTier": tr.cod_tier,
            "manualOverride": tr.manual_override,
            "successfulCodCount": tr.successful_cod_count,
            "failedCodCount": tr.failed_cod_count,
            "noShow30d": tr.no_show_30d,
            "fakeRefusal30d": tr.fake_refusal_30d,
        }
        for tr, c in rows
    ]
    appeals = list(
        (
            await db.scalars(
                select(SupportCase)
                .where(SupportCase.category == "cod_appeal")
                .order_by(SupportCase.created_at.desc())
                .limit(50)
            )
        ).all()
    )
    return {
        "customers": customers,
        "appeals": [
            {
                "caseCode": a.case_code,
                "status": a.status,
                "createdAt": a.created_at.isoformat(),
            }
            for a in appeals
        ],
    }


async def ops_override_customer_trust(
    db: AsyncSession,
    *,
    customer_code: str,
    tier: str,
    reason: str,
    actor_id: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    if tier not in ("trusted", "new", "risky"):
        raise AppError(
            "VALIDATION_ERROR", "Invalid COD tier (trusted, new, risky)", http_status=422
        )
    cust = await db.scalar(select(Customer).where(Customer.customer_code == customer_code))
    if cust is None:
        raise AppError("NOT_FOUND", "Customer not found", http_status=404)
    tr = await get_or_create_trust(db, cust.id)
    tr.manual_override = True
    tr.cod_tier = tier
    await record_trust_event(
        db,
        customer_id=cust.id,
        event_type="ops_override",
        delta=0,
        reason=f"Ops override to {tier}: {reason.strip()}",
        actor_id=actor_id,
        at=at,
    )
    aud_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=aud_code,
            actor_id=actor_id,
            actor_role="operations_manager",
            action="cod.trust_override",
            entity="customer",
            entity_code=cust.customer_code,
            after_state=f'{{"tier":"{tier}","manualOverride":true}}',
            reason=reason.strip(),
        )
    )
    await db.flush()
    return {
        "customerCode": cust.customer_code,
        "score": tr.score,
        "codTier": tr.cod_tier,
        "manualOverride": tr.manual_override,
    }
