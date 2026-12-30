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
from app.db.session import get_redis, get_session_factory
from app.jobs.scheduled_jobs import (
    JOB_CATALOG,
    acquire_job_lock,
    cleanup_expired_records_in_session,
    monitor_sla_breaches_in_session,
    record_job_run,
    release_job_lock,
    scan_low_stock_alerts_in_session,
    send_daily_manager_summary_in_session,
    send_near_expiry_digest_in_session,
)
from app.models.governance import AuditLog
from app.models.orders import Order, OrderStatusHistory
from app.models.payments import Payment, WebhookEvent
from app.services.inventory_service import release_reservation
from app.services.notification_service import dispatch_outbox_in_session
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


async def _run_locked_job(
    job_name: str,
    fn: Any,
    *,
    at: datetime | None = None,
) -> Any:
    redis = get_redis()
    token = await acquire_job_lock(redis, job_name)
    if token is None:
        logger.info("Skipping %s because another worker holds the lock", job_name)
        return None
    started = datetime.now(UTC)
    factory = get_session_factory()
    try:
        async with factory() as db:
            async with db.begin():
                result = await fn(db, redis=redis, at=at)
            finished = datetime.now(UTC)
            res_payload = result if isinstance(result, dict) else {"value": result}
            await record_job_run(
                db,
                job_name=job_name,
                status="ok",
                started_at=started,
                finished_at=finished,
                result=res_payload,
            )
            return result
    except Exception as exc:
        async with factory() as err_db:
            await record_job_run(
                err_db,
                job_name=job_name,
                status="error",
                started_at=started,
                finished_at=datetime.now(UTC),
                error=f"{type(exc).__name__}: {str(exc)[:300]}",
            )
        raise
    finally:
        await release_job_lock(redis, job_name, token)


async def expire_unpaid_reservations(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: expire unpaid online reservations every minute."""

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await expire_unpaid_reservations_in_session(db, at=at)

    res = await _run_locked_job("expire_unpaid_reservations", _job, at=at)
    return int(res or 0)


async def revert_unpaid_order_edits(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: revert order edits whose extra payment never arrived (every minute)."""

    async def _job(db: AsyncSession, *, redis: Any = None, **_kw: Any) -> int:
        from app.services.order_edit_service import revert_unpaid_order_edits_in_session

        return await revert_unpaid_order_edits_in_session(db, redis, at=at)

    res = await _run_locked_job("revert_unpaid_order_edits", _job, at=at)
    return int(res or 0)


async def expire_substitution_requests(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: apply the customer's preference to unanswered swaps (every minute)."""

    async def _job(db: AsyncSession, *, redis: Any = None, **_kw: Any) -> int:
        from app.services.substitution_service import expire_substitution_requests_in_session

        return await expire_substitution_requests_in_session(db, redis, at=at)

    res = await _run_locked_job("expire_substitution_requests", _job, at=at)
    return int(res or 0)


async def expire_return_pickup_codes(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: invalidate return pickup codes past their TTL (hourly)."""

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        from app.services.returns_v2_service import expire_pickup_codes_in_session

        return await expire_pickup_codes_in_session(db, at)

    res = await _run_locked_job("expire_return_pickup_codes", _job, at=at)
    return int(res or 0)


async def qc_sla_alerts(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: alert the warehouse manager when a return is past its QC deadline."""

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        from app.services.returns_v2_service import qc_sla_alerts_in_session

        return await qc_sla_alerts_in_session(db, at)

    res = await _run_locked_job("qc_sla_alerts", _job, at=at)
    return int(res or 0)


async def retry_failed_webhooks(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: retry failed webhook events every 2 minutes."""

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await retry_failed_webhooks_in_session(db, at=at)

    res = await _run_locked_job("retry_failed_webhooks", _job, at=at)
    return int(res or 0)


async def retry_failed_refunds(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: retry failed automatic refunds with exponential backoff."""

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await retry_failed_refunds_in_session(db, at=at)

    res = await _run_locked_job("retry_failed_refunds", _job, at=at)
    return int(res or 0)


async def dispatch_notification_outbox(
    _ctx: dict[str, Any], *, at: datetime | None = None
) -> dict[str, int]:
    """ARQ cron task: send queued notifications every 10 seconds."""

    async def _job(db: AsyncSession, *, redis: Any = None, **_kw: Any) -> dict[str, int]:
        return await dispatch_outbox_in_session(db, redis=redis, at=at)

    res = await _run_locked_job("dispatch_notification_outbox", _job, at=at)
    return res or {"sent": 0, "deferred": 0, "failed": 0, "dead": 0}


async def monitor_sla_breaches(
    _ctx: dict[str, Any], *, at: datetime | None = None
) -> dict[str, int]:
    """ARQ cron task: monitor SLA breaches every 5 minutes."""

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        return await monitor_sla_breaches_in_session(db, at=at)

    res = await _run_locked_job("monitor_sla_breaches", _job, at=at)
    return res or {"orders": 0, "tasks": 0, "cases": 0}


async def scan_low_stock_alerts(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: scan low-stock SKUs every 15 minutes (daily dedupe)."""

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await scan_low_stock_alerts_in_session(db, at=at)

    res = await _run_locked_job("scan_low_stock_alerts", _job, at=at)
    return int(res or 0)


async def send_near_expiry_digest(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: send near-expiry digest at 08:30 IST (03:00 UTC)."""

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await send_near_expiry_digest_in_session(db, at=at)

    res = await _run_locked_job("send_near_expiry_digest", _job, at=at)
    return int(res or 0)


async def send_daily_manager_summary(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: send daily manager summary at 08:00 IST (02:30 UTC)."""

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await send_daily_manager_summary_in_session(db, at=at)

    res = await _run_locked_job("send_daily_manager_summary", _job, at=at)
    return int(res or 0)


async def scan_beauty_routine_low_stock(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: notify customers when beauty routine items are <= 5 days from run-out."""
    from app.services.batch4_routine_service import process_routine_low_stock_notifications

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await process_routine_low_stock_notifications(db)

    res = await _run_locked_job("scan_beauty_routine_low_stock", _job, at=at)
    return int(res) if res is not None else 0


async def scan_freshness_spot_check(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ weekly cron task: spot-check packed produce grade photos."""
    from app.services.batch4_freshness_service import run_weekly_freshness_spot_check

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await run_weekly_freshness_spot_check(db)

    res = await _run_locked_job("scan_freshness_spot_check", _job, at=at)
    return int(res) if res is not None else 0


async def send_smart_slot_nudges(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: send delivery slot confirmation nudges every 10 minutes."""
    from app.services.batch4_slot_nudge_service import process_smart_slot_nudges

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await process_smart_slot_nudges(db)

    res = await _run_locked_job("send_smart_slot_nudges", _job, at=at)
    return int(res) if res is not None else 0


async def reconcile_pending_checkout_payments(
    _ctx: dict[str, Any], *, at: datetime | None = None
) -> int:
    """ARQ cron task: reconcile payment_pending checkout sessions every 5 minutes."""
    from app.services.checkout_v2_service import reconcile_pending_checkout_payments_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await reconcile_pending_checkout_payments_in_session(db, at=at)

    res = await _run_locked_job("reconcile_pending_checkout_payments", _job, at=at)
    return int(res) if res is not None else 0


async def send_abandoned_checkout_reminders(
    _ctx: dict[str, Any], *, at: datetime | None = None
) -> int:
    """ARQ cron task: remind customers of idle open checkout sessions every 15 minutes."""
    from app.services.checkout_v2_service import send_abandoned_checkout_reminders_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await send_abandoned_checkout_reminders_in_session(db, at=at)

    res = await _run_locked_job("send_abandoned_checkout_reminders", _job, at=at)
    return int(res) if res is not None else 0


async def run_subscription_cutoff(
    _ctx: dict[str, Any], *, at: datetime | None = None
) -> dict[str, int]:
    """ARQ cron task: build tomorrow's Morning Basket orders at 22:00 IST (16:30 UTC)."""
    from app.services.subscription_service import run_subscription_cutoff_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        return await run_subscription_cutoff_in_session(db, get_redis(), at=at)

    res = await _run_locked_job("run_subscription_cutoff", _job, at=at)
    return res or {"built": 0, "skipped_paused": 0, "skipped_low_balance": 0, "skipped_no_items": 0}


async def run_subscription_low_balance_alerts(
    _ctx: dict[str, Any], *, at: datetime | None = None
) -> int:
    """ARQ cron task: alert low-balance Morning Basket customers at 18:00 IST (12:30 UTC)."""
    from app.services.subscription_service import run_low_balance_alerts_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await run_low_balance_alerts_in_session(db, get_redis(), at=at)

    res = await _run_locked_job("run_subscription_low_balance_alerts", _job, at=at)
    return int(res) if res is not None else 0


async def cancel_unconfirmed_cod_orders(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: auto-cancel unconfirmed COD orders every 5 minutes."""
    from app.services.cod_protection_service import cancel_unconfirmed_cod_orders_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await cancel_unconfirmed_cod_orders_in_session(db, at=at)

    res = await _run_locked_job("cancel_unconfirmed_cod_orders", _job, at=at)
    return int(res) if res is not None else 0


async def nightly_trust_recovery(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: nightly COD trust score recovery for clean 30-day customers."""
    from app.services.cod_protection_service import nightly_trust_recovery_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await nightly_trust_recovery_in_session(db, at=at)

    res = await _run_locked_job("nightly_trust_recovery", _job, at=at)
    return int(res) if res is not None else 0


async def daily_warranty_reminders(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: daily warranty expiry & reminder check."""
    from app.services.warranty_service import daily_warranty_reminders_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await daily_warranty_reminders_in_session(db, at=at)

    res = await _run_locked_job("daily_warranty_reminders", _job, at=at)
    return int(res) if res is not None else 0


async def expire_exchange_quotes(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: expire unapplied phone exchange quotes past 48h."""
    from app.services.exchange_service import expire_exchange_quotes_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await expire_exchange_quotes_in_session(db, at=at)

    res = await _run_locked_job("expire_exchange_quotes", _job, at=at)
    return int(res) if res is not None else 0


async def expire_phone_order_drafts(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: expire unconfirmed phone order drafts past draftTtlMinutes."""
    from app.services.phone_orders_service import expire_phone_order_drafts_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await expire_phone_order_drafts_in_session(db, at=at)

    res = await _run_locked_job("expire_phone_order_drafts", _job, at=at)
    return int(res) if res is not None else 0


async def expire_payment_links(_ctx: dict[str, Any], *, at: datetime | None = None) -> int:
    """ARQ cron task: expire unpaid phone-order payment links and release stock."""
    from app.services.phone_orders_service import expire_payment_links_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> int:
        return await expire_payment_links_in_session(db, at=at)

    res = await _run_locked_job("expire_payment_links", _job, at=at)
    return int(res) if res is not None else 0


async def expire_bank_transfer_holds(
    _ctx: dict[str, Any], *, at: datetime | None = None
) -> dict[str, int]:
    """ARQ cron task (10 min): expire unpaid bank transfer holds and release stock."""
    from app.services.bank_transfer_service import expire_bank_transfer_holds_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        return await expire_bank_transfer_holds_in_session(db, now=at)

    res = await _run_locked_job("expire_bank_transfer_holds", _job, at=at)
    return res or {"cancelled": 0, "refundTasks": 0}


async def scan_reorder_suggestions(
    _ctx: dict[str, Any], *, at: datetime | None = None
) -> dict[str, int]:
    """ARQ cron task (daily 6:00 IST / 00:30 UTC): compute reorder suggestions."""
    from app.services.offers_promise_service import scan_reorder_suggestions_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        return await scan_reorder_suggestions_in_session(db, get_redis(), now=at)

    res = await _run_locked_job("scan_reorder_suggestions", _job, at=at)
    return res or {"created": 0}


async def expire_b2b_quotes(_ctx: dict[str, Any], *, at: datetime | None = None) -> dict[str, int]:
    """ARQ cron task (hourly): expire priced B2B quotes past valid_until."""
    from app.services.b2b_service import expire_b2b_quotes_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        return await expire_b2b_quotes_in_session(db, now=at)

    res = await _run_locked_job("expire_b2b_quotes", _job, at=at)
    return res or {"expired": 0}


async def cleanup_expired_records(
    _ctx: dict[str, Any], *, at: datetime | None = None
) -> dict[str, int]:
    """ARQ cron task: daily cleanup at 02:30 IST (21:00 UTC)."""

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        return await cleanup_expired_records_in_session(db, at=at)

    res = await _run_locked_job("cleanup_expired_records", _job, at=at)
    return res or {
        "sessions": 0,
        "otps": 0,
        "idempotencyKeys": 0,
        "readNotifications": 0,
        "webhooks": 0,
    }


async def late_pack_alerts(_ctx: dict[str, Any]) -> dict[str, int]:
    """ARQ cron task: alert Warehouse Managers 15m before ready-by if not packed."""
    from app.services.readiness_service import late_pack_alerts_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        sent = await late_pack_alerts_in_session(db)
        return {"sent": sent}

    res = await _run_locked_job("late_pack_alerts", _job)
    return res or {"sent": 0}


async def installation_sla_alerts(_ctx: dict[str, Any]) -> dict[str, int]:
    """ARQ cron task: alert Support Lead when brand installation exceeds SLA."""
    from app.services.installation_service import installation_sla_alerts_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        breached = await installation_sla_alerts_in_session(db)
        return {"breached": breached}

    res = await _run_locked_job("installation_sla_alerts", _job)
    return res or {"breached": 0}


async def expire_brand_documents(_ctx: dict[str, Any]) -> dict[str, int]:
    """ARQ cron task: daily expiry of brand_documents past valid_until."""
    from app.services.beauty_real_service import expire_brand_documents_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        expired = await expire_brand_documents_in_session(db)
        return {"expired": expired}

    res = await _run_locked_job("expire_brand_documents", _job)
    return res or {"expired": 0}


async def expire_sample_credits(_ctx: dict[str, Any]) -> dict[str, int]:
    """ARQ cron task: daily expiry of sample_credits past valid_until."""
    from app.services.beauty_real_service import expire_sample_credits_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        expired = await expire_sample_credits_in_session(db)
        return {"expired": expired}

    res = await _run_locked_job("expire_sample_credits", _job)
    return res or {"expired": 0}


async def auth_claim_sla_alerts(_ctx: dict[str, Any]) -> dict[str, int]:
    """ARQ cron task: hourly SLA alerts for open authenticity claims."""
    from app.services.genuine_proof_service import auth_claim_sla_alerts_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        breached = await auth_claim_sla_alerts_in_session(db)
        return {"breached": breached}

    res = await _run_locked_job("auth_claim_sla_alerts", _job)
    return res or {"breached": 0}


async def fetch_daily_weather(_ctx: dict[str, Any]) -> dict[str, Any]:
    """ARQ cron task: fetch Coimbatore daily forecast max temp for heat-safe delivery."""
    from app.services.heat_delivery_service import fetch_daily_weather_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, Any]:
        return await fetch_daily_weather_in_session(db)

    res = await _run_locked_job("fetch_daily_weather", _job)
    return res or {}


async def heat_recheck_notifications(_ctx: dict[str, Any]) -> dict[str, int]:
    """ARQ cron task: remind customers with leave-at-door beauty orders on hot days."""
    from app.services.heat_delivery_service import heat_recheck_notifications_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        sent = await heat_recheck_notifications_in_session(db)
        return {"sent": sent}

    res = await _run_locked_job("heat_recheck_notifications", _job)
    return res or {"sent": 0}


async def heat_box_timers(_ctx: dict[str, Any]) -> dict[str, int]:
    """ARQ cron task: alert Ops Manager if opened cool box exceeds max minutes."""
    from app.services.heat_delivery_service import heat_box_timers_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        overdue = await heat_box_timers_in_session(db)
        return {"overdue": overdue}

    res = await _run_locked_job("heat_box_timers", _job)
    return res or {"overdue": 0}


async def coach_night_reminders(_ctx: dict[str, Any]) -> dict[str, int]:
    """ARQ cron task: send opted-in PM routine reminders before quiet hours."""
    from app.services.routine_coach_service import coach_night_reminders_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        sent = await coach_night_reminders_in_session(db)
        return {"sent": sent}

    res = await _run_locked_job("coach_night_reminders", _job)
    return res or {"sent": 0}


async def coach_checkins(_ctx: dict[str, Any]) -> dict[str, int]:
    """ARQ cron task: send 14-day active intro skin check-in prompts."""
    from app.services.routine_coach_service import coach_checkins_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        sent = await coach_checkins_in_session(db)
        return {"sent": sent}

    res = await _run_locked_job("coach_checkins", _job)
    return res or {"sent": 0}


async def expiry_status_daily(_ctx: dict[str, Any]) -> dict[str, int]:
    """ARQ cron task: nightly 00:15 IST batch expiry classification and disposal task creation."""
    from app.services.expiry_service import run_expiry_status_daily_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        return await run_expiry_status_daily_in_session(db)

    res = await _run_locked_job("expiry_status_daily", _job)
    return res or {"shortDated": 0, "expired": 0, "disposalTasks": 0}


async def recompute_estimated_distances(_ctx: dict[str, Any]) -> dict[str, int]:
    """ARQ cron task: upgrade haversine_estimate address distances via Google Routes API."""
    from app.services.distance_service import recompute_estimated_distances_in_session

    async def _job(db: AsyncSession, **_kw: Any) -> dict[str, int]:
        updated = await recompute_estimated_distances_in_session(db)
        return {"updated": updated}

    res = await _run_locked_job("recompute_estimated_distances", _job)
    return res or {"updated": 0}


class WorkerSettings:
    """ARQ worker settings using Redis URL from application configuration."""

    redis_settings = RedisSettings.from_dsn(get_settings().REDIS_URL)
    cron_jobs = [
        cron(heartbeat, minute=set(range(60)), second=0),  # type: ignore[arg-type]
        cron(dispatch_notification_outbox, minute=set(range(60)), second={5, 15, 25, 35, 45, 55}),  # type: ignore[arg-type]
        cron(expire_unpaid_reservations, minute=set(range(60)), second=15),  # type: ignore[arg-type]
        cron(revert_unpaid_order_edits, minute=set(range(60)), second=20),  # type: ignore[arg-type]
        cron(expire_substitution_requests, minute=set(range(60)), second=25),  # type: ignore[arg-type]
        cron(expire_return_pickup_codes, minute=5, second=0),  # type: ignore[arg-type]
        cron(qc_sla_alerts, minute=35, second=0),  # type: ignore[arg-type]
        cron(retry_failed_webhooks, minute=set(range(0, 60, 2)), second=30),  # type: ignore[arg-type]
        cron(retry_failed_refunds, minute=set(range(0, 60, 2)), second=45),  # type: ignore[arg-type]
        cron(monitor_sla_breaches, minute=set(range(0, 60, 5)), second=20),  # type: ignore[arg-type]
        cron(scan_low_stock_alerts, minute={0, 15, 30, 45}, second=40),  # type: ignore[arg-type]
        cron(send_daily_manager_summary, hour=2, minute=30, second=0),  # type: ignore[arg-type]
        cron(send_near_expiry_digest, hour=3, minute=0, second=0),  # type: ignore[arg-type]
        cron(cancel_unconfirmed_cod_orders, minute=set(range(0, 60, 5)), second=10),  # type: ignore[arg-type]
        cron(nightly_trust_recovery, hour=21, minute=15, second=0),  # type: ignore[arg-type]
        cron(daily_warranty_reminders, hour=3, minute=15, second=0),  # type: ignore[arg-type]
        cron(expire_exchange_quotes, minute=25, second=0),  # type: ignore[arg-type]
        cron(cleanup_expired_records, hour=21, minute=0, second=0),  # type: ignore[arg-type]
        cron(scan_beauty_routine_low_stock, hour=3, minute=30, second=0),  # type: ignore[arg-type]
        cron(scan_freshness_spot_check, weekday=0, hour=4, minute=0, second=0),  # type: ignore[arg-type]
        cron(send_smart_slot_nudges, minute=set(range(0, 60, 10)), second=10),  # type: ignore[arg-type]
        cron(reconcile_pending_checkout_payments, minute=set(range(0, 60, 5)), second=35),  # type: ignore[arg-type]
        cron(send_abandoned_checkout_reminders, minute={0, 15, 30, 45}, second=50),  # type: ignore[arg-type]
        cron(run_subscription_cutoff, hour=16, minute=30, second=0),  # type: ignore[arg-type]
        cron(run_subscription_low_balance_alerts, hour=12, minute=30, second=0),  # type: ignore[arg-type]
        cron(expire_phone_order_drafts, minute=set(range(0, 60, 5)), second=40),  # type: ignore[arg-type]
        cron(expire_payment_links, minute=set(range(0, 60, 5)), second=45),  # type: ignore[arg-type]
        cron(expire_bank_transfer_holds, minute=set(range(0, 60, 10)), second=50),  # type: ignore[arg-type]
        cron(scan_reorder_suggestions, hour=0, minute=30, second=0),  # type: ignore[arg-type]
        cron(expire_b2b_quotes, minute=10, second=0),  # type: ignore[arg-type]
        cron(late_pack_alerts, minute=set(range(60)), second=30),  # type: ignore[arg-type]
        cron(installation_sla_alerts, minute=set(range(0, 60, 15)), second=40),  # type: ignore[arg-type]
        cron(expire_brand_documents, hour=2, minute=5, second=0),  # type: ignore[arg-type]
        cron(expire_sample_credits, hour=2, minute=10, second=0),  # type: ignore[arg-type]
        cron(auth_claim_sla_alerts, minute=45, second=0),  # type: ignore[arg-type]
        cron(fetch_daily_weather, hour={0, 6}, minute=5, second=0),  # type: ignore[arg-type]
        cron(heat_recheck_notifications, minute=20, second=0),  # type: ignore[arg-type]
        cron(heat_box_timers, minute=set(range(0, 60, 10)), second=15),  # type: ignore[arg-type]
        cron(coach_night_reminders, hour=15, minute=30, second=0),  # type: ignore[arg-type]
        cron(coach_checkins, hour=4, minute=30, second=0),  # type: ignore[arg-type]
        cron(expiry_status_daily, hour=18, minute=45, second=0),  # type: ignore[arg-type]
        cron(recompute_estimated_distances, hour=19, minute=15, second=0),  # type: ignore[arg-type]
    ]


__all__ = ["JOB_CATALOG", "WorkerSettings"]
