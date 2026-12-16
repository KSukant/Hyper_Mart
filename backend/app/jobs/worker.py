from __future__ import annotations

import json
import logging
from datetime import UTC, datetime
from typing import Any

from arq import cron
from arq.connections import RedisSettings
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.ids import next_business_code
from app.db.session import get_session_factory
from app.models.governance import AuditLog
from app.models.orders import Order, OrderStatusHistory
from app.models.payments import Payment, WebhookEvent
from app.services.inventory_service import release_reservation
from app.services.payment_service import apply_webhook_event
from app.services.refund_service import retry_failed_refunds_in_session
from app.services.serviceability import release_slot_capacity

logger = logging.getLogger("hypermart.worker")


async def heartbeat(_ctx: dict[str, Any]) -> str:
    """Periodic worker heartbeat task (every minute)."""
    logger.info("ARQ worker heartbeat ok")
    return "ok"


async def expire_unpaid_reservations_in_session(
    db: AsyncSession, *, at: datetime | None = None
) -> int:
    """Cancel expired unpaid online orders and release their stock & slot capacity."""
    now = at or datetime.now(UTC)
    expired_orders = list(
        (
            await db.execute(
                select(Order)
                .where(
                    Order.status == "placed",
                    Order.payment_status.in_(("initiated", "pending", "failed")),
                    Order.reservation_expires_at.is_not(None),
                    Order.reservation_expires_at <= now,
                )
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )

    cancelled_count = 0
    for order in expired_orders:
        payments = list(
            (
                await db.execute(
                    select(Payment)
                    .where(
                        Payment.order_id == order.id,
                        Payment.status.in_(("initiated", "pending", "failed")),
                    )
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        )
        # Double-check payment wasn't concurrently marked successful
        successful = await db.scalar(
            select(Payment.id).where(Payment.order_id == order.id, Payment.status == "successful")
        )
        if successful is not None:
            continue

        prev_status = order.status
        await release_reservation(db, order_code=order.order_code, actor_id="system")
        await release_slot_capacity(
            db,
            warehouse_code=order.warehouse_code,
            slot_date=order.slot_date,
            slot_code=order.slot_code,
        )

        order.status = "cancelled"
        order.payment_status = "failed"
        order.reservation_expires_at = None
        order.cancellation_json = {
            "reason": "payment_timeout",
            "cancelledBy": "system",
            "at": now.isoformat(),
        }

        for p in payments:
            p.status = "failed"
            p.failure_reason = "payment_timeout"

        db.add(
            OrderStatusHistory(
                source=order.source,
                order_id=order.id,
                from_status=prev_status,
                to_status="cancelled",
                actor_id="system",
                actor_role="system",
                note="payment_timeout",
                at=now,
            )
        )

        audit_code = await next_business_code(db, "AUD", pad=5)
        db.add(
            AuditLog(
                audit_code=audit_code,
                source=order.source,
                actor_id="system",
                actor_role="system",
                action="order.expire_reservation",
                entity="order",
                entity_code=order.order_code,
                before_state=json.dumps({"status": prev_status}),
                after_state=json.dumps({"status": "cancelled", "paymentStatus": "failed"}),
                reason="payment_timeout",
                at=now,
            )
        )
        cancelled_count += 1

    return cancelled_count


async def retry_failed_webhooks_in_session(
    db: AsyncSession, *, at: datetime | None = None, max_retries: int = 5
) -> int:
    """Retry failed Razorpay webhook events stored in webhook_events."""
    now = at or datetime.now(UTC)
    events = list(
        (
            await db.execute(
                select(WebhookEvent)
                .where(WebhookEvent.result == "failed", WebhookEvent.retry_count < max_retries)
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )
    retried = 0
    for ev in events:
        try:
            res = await apply_webhook_event(db, event=ev, at=now)
            ev.result = res
            ev.processed_at = now
            ev.error_message = None
            retried += 1
        except Exception as exc:
            ev.retry_count += 1
            ev.error_message = str(exc)[:300]
    return retried


async def expire_unpaid_reservations(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: expire unpaid online reservations every minute."""
    factory = get_session_factory()
    async with factory() as db, db.begin():
        count = await expire_unpaid_reservations_in_session(db, at=at)
    if count:
        logger.info("Expired unpaid reservations count=%d", count)
    return count


async def retry_failed_webhooks(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: retry failed webhook events every 2 minutes."""
    factory = get_session_factory()
    async with factory() as db, db.begin():
        return await retry_failed_webhooks_in_session(db, at=at)


async def retry_failed_refunds(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: retry failed automatic refunds with exponential backoff."""
    factory = get_session_factory()
    async with factory() as db, db.begin():
        return await retry_failed_refunds_in_session(db, at=at)


class WorkerSettings:
    """ARQ worker settings using Redis URL from application configuration."""

    redis_settings = RedisSettings.from_dsn(get_settings().REDIS_URL)
    cron_jobs = [
        cron(heartbeat, minute=set(range(60)), second=0),  # type: ignore[arg-type]
        cron(expire_unpaid_reservations, minute=set(range(60)), second=15),  # type: ignore[arg-type]
        cron(retry_failed_webhooks, minute=set(range(0, 60, 2)), second=30),  # type: ignore[arg-type]
        cron(retry_failed_refunds, minute=set(range(0, 60, 2)), second=45),  # type: ignore[arg-type]
    ]
