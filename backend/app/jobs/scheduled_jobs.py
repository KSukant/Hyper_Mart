from __future__ import annotations

import logging
from datetime import UTC, date, datetime, timedelta
from typing import Any, cast
from uuid import uuid4

from redis.asyncio import Redis
from sqlalchemy import CursorResult, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.catalogue import Sku
from app.models.fulfilment import PackingTask, PickingTask
from app.models.governance import JobRun, Notification
from app.models.idempotency import IdempotencyKey
from app.models.identity import OtpCode, Session
from app.models.inventory import StockBatch, StockLevel
from app.models.orders import Order
from app.models.payments import WebhookEvent
from app.models.support import SupportCase
from app.services.notification_service import IST, enqueue_event

logger = logging.getLogger("hypermart.jobs")

JOB_CATALOG: list[dict[str, str]] = [
    {
        "jobName": "dispatch_notification_outbox",
        "scheduleIst": "Every 10s (continuous)",
        "purpose": "Send queued in-app, SMS, and email notifications with retries and backoff",
    },
    {
        "jobName": "expire_unpaid_reservations",
        "scheduleIst": "Every 1 min",
        "purpose": (
            "Cancel unpaid online orders past 15-min reservation hold and release stock/slots"
        ),
    },
    {
        "jobName": "retry_failed_webhooks",
        "scheduleIst": "Every 2 min",
        "purpose": "Retry failed Razorpay webhook events idempotently",
    },
    {
        "jobName": "retry_failed_refunds",
        "scheduleIst": "Every 2 min",
        "purpose": "Retry failed automatic refunds with exponential backoff",
    },
    {
        "jobName": "monitor_sla_breaches",
        "scheduleIst": "Every 5 min",
        "purpose": (
            "Detect unreleased orders past slot cut-off, stuck tasks, and SLA-breached cases"
        ),
    },
    {
        "jobName": "scan_low_stock_alerts",
        "scheduleIst": "Every 15 min",
        "purpose": (
            "Alert warehouse managers and inventory officers on low-stock SKUs (daily dedupe)"
        ),
    },
    {
        "jobName": "send_near_expiry_digest",
        "scheduleIst": "Daily 08:30 IST",
        "purpose": "Send morning digest of stock batches expiring within near-expiry threshold",
    },
    {
        "jobName": "send_daily_manager_summary",
        "scheduleIst": "Daily 08:00 IST",
        "purpose": "Send yesterday's IST orders, revenue, and open cases summary to managers",
    },
    {
        "jobName": "cleanup_expired_records",
        "scheduleIst": "Daily 02:30 IST",
        "purpose": (
            "Purge expired sessions, OTPs, idempotency keys > 24h, old notifs, and old webhooks"
        ),
    },
]


async def acquire_job_lock(
    redis: Redis | None,
    job_name: str,
    *,
    ttl_seconds: int = 120,
) -> str | None:
    """Acquire a distributed Redis lock so two workers never run the same job concurrently."""
    if redis is None:
        return "no-redis"
    token = uuid4().hex
    ok = await redis.set(f"hm:job:lock:{job_name}", token, ex=ttl_seconds, nx=True)
    return token if ok else None


async def release_job_lock(redis: Redis | None, job_name: str, token: str | None) -> None:
    if redis is None or not token or token == "no-redis":
        return
    key = f"hm:job:lock:{job_name}"
    try:
        current = await redis.get(key)
        if isinstance(current, bytes):
            current = current.decode("utf-8", errors="ignore")
        if current == token:
            await redis.delete(key)
    except Exception:
        pass


async def record_job_run(
    db: AsyncSession,
    *,
    job_name: str,
    status: str,
    started_at: datetime,
    finished_at: datetime | None = None,
    error: str | None = None,
    result: dict[str, Any] | None = None,
) -> None:
    row = await db.scalar(select(JobRun).where(JobRun.job_name == job_name))
    if row is None:
        row = JobRun(job_name=job_name)
        db.add(row)
    row.last_started_at = started_at
    row.last_finished_at = finished_at
    row.status = status
    row.last_error = error
    row.last_result_json = result
    await db.commit()


async def monitor_sla_breaches_in_session(
    db: AsyncSession, *, at: datetime | None = None
) -> dict[str, int]:
    """Detect unreleased orders past slot date, stuck tasks, and overdue support cases."""
    now = at or datetime.now(UTC)
    ist_today = (now + IST).date()
    day_key = ist_today.isoformat()
    counts = {"orders": 0, "tasks": 0, "cases": 0}

    # 1. Confirmed orders whose slot_date is already in the past and still unreleased
    overdue_orders = (
        await db.scalars(
            select(Order).where(
                Order.status == "confirmed",
                Order.slot_date < ist_today,
            )
        )
    ).all()
    for o in overdue_orders:
        res = await enqueue_event(
            db,
            event_type="sla.breach",
            recipient_type="role",
            target_role="operations_manager",
            warehouse_code=o.warehouse_code,
            entity_code=o.order_code,
            link=f"/operations/orders?order={o.order_code}",
            data={
                "entityCode": o.order_code,
                "reason": f"Confirmed order past slot date {o.slot_date.isoformat()} not released",
            },
            channels=("in_app",),
            dedupe_key=f"sla:order:{o.order_code}:{day_key}",
            at=now,
        )
        if res:
            counts["orders"] += 1

    # 2. Picking/packing tasks stuck in_progress for > 2 hours
    cutoff = now - timedelta(hours=2)
    stuck_picks = (
        await db.scalars(
            select(PickingTask).where(
                PickingTask.status == "in_progress",
                PickingTask.started_at.is_not(None),
                PickingTask.started_at < cutoff,
            )
        )
    ).all()
    for pt in stuck_picks:
        res = await enqueue_event(
            db,
            event_type="sla.breach",
            recipient_type="role",
            target_role="warehouse_manager",
            warehouse_code=pt.warehouse_code,
            entity_code=pt.task_code,
            link="/warehouse/assignments",
            data={
                "entityCode": pt.task_code,
                "reason": "Picking task stuck in progress > 2h",
            },
            channels=("in_app",),
            dedupe_key=f"sla:pick:{pt.task_code}:{day_key}",
            at=now,
        )
        if res:
            counts["tasks"] += 1

    stuck_packs = (
        await db.scalars(
            select(PackingTask).where(
                PackingTask.status == "in_progress",
                PackingTask.started_at.is_not(None),
                PackingTask.started_at < cutoff,
            )
        )
    ).all()
    for pk in stuck_packs:
        res = await enqueue_event(
            db,
            event_type="sla.breach",
            recipient_type="role",
            target_role="warehouse_manager",
            warehouse_code=pk.warehouse_code,
            entity_code=pk.task_code,
            link="/warehouse/assignments",
            data={
                "entityCode": pk.task_code,
                "reason": "Packing task stuck in progress > 2h",
            },
            channels=("in_app",),
            dedupe_key=f"sla:pack:{pk.task_code}:{day_key}",
            at=now,
        )
        if res:
            counts["tasks"] += 1

    # 3. Open support cases past sla_due_at
    overdue_cases = (
        await db.scalars(
            select(SupportCase).where(
                SupportCase.status.in_(("open", "in_progress", "escalated")),
                SupportCase.sla_due_at.is_not(None),
                SupportCase.sla_due_at < now,
            )
        )
    ).all()
    for sc in overdue_cases:
        res = await enqueue_event(
            db,
            event_type="sla.breach",
            recipient_type="role",
            target_role="support_lead",
            entity_code=sc.case_code,
            link=f"/support/cases/{sc.case_code}",
            data={
                "entityCode": sc.case_code,
                "reason": "Support case past SLA deadline",
            },
            channels=("in_app",),
            dedupe_key=f"sla:case:{sc.case_code}:{day_key}",
            at=now,
        )
        if res:
            counts["cases"] += 1

    return counts


async def scan_low_stock_alerts_in_session(db: AsyncSession, *, at: datetime | None = None) -> int:
    """Alert warehouse_manager and inventory_officer on low stock, de-duplicated per day."""
    now = at or datetime.now(UTC)
    day_key = (now + IST).date().isoformat()
    rows = (
        await db.execute(
            select(StockLevel, Sku)
            .join(Sku, Sku.id == StockLevel.sku_id)
            .where((StockLevel.on_hand - StockLevel.reserved) <= StockLevel.reorder_level)
        )
    ).all()

    sent = 0
    for st, sku in rows:
        avail = max(0, int(st.on_hand) - int(st.reserved))
        for role in ("warehouse_manager", "inventory_officer"):
            res = await enqueue_event(
                db,
                event_type="inventory.low_stock",
                recipient_type="role",
                target_role=role,
                warehouse_code=st.warehouse_code,
                entity_code=sku.sku_code,
                link="/warehouse/inventory?lowStock=true",
                data={
                    "skuCode": sku.sku_code,
                    "warehouseCode": st.warehouse_code,
                    "qty": avail,
                },
                channels=("in_app",),
                dedupe_key=f"low-stock:{st.warehouse_code}:{sku.sku_code}:{role}:{day_key}",
                at=now,
            )
            if res:
                sent += 1
    return sent


async def send_near_expiry_digest_in_session(
    db: AsyncSession, *, at: datetime | None = None, threshold_days: int = 7
) -> int:
    """Daily morning IST digest of batches expiring within threshold_days."""
    now = at or datetime.now(UTC)
    ist_today: date = (now + IST).date()
    cutoff = ist_today + timedelta(days=threshold_days)
    day_key = ist_today.isoformat()

    rows = (
        await db.execute(
            select(StockLevel.warehouse_code, func.count(StockBatch.id))
            .join(StockLevel, StockLevel.id == StockBatch.stock_level_id)
            .where(
                StockBatch.qty > 0,
                StockBatch.expiry_date.is_not(None),
                StockBatch.expiry_date <= cutoff,
            )
            .group_by(StockLevel.warehouse_code)
        )
    ).all()

    sent = 0
    for wh_code, cnt in rows:
        if not cnt:
            continue
        for role in ("warehouse_manager", "inventory_officer"):
            res = await enqueue_event(
                db,
                event_type="inventory.near_expiry_digest",
                recipient_type="role",
                target_role=role,
                warehouse_code=str(wh_code),
                link="/warehouse/inventory",
                data={
                    "warehouseCode": str(wh_code),
                    "count": int(cnt),
                    "days": threshold_days,
                },
                channels=("in_app",),
                dedupe_key=f"near-expiry:{wh_code}:{role}:{day_key}",
                at=now,
            )
            if res:
                sent += 1
    return sent


async def send_daily_manager_summary_in_session(
    db: AsyncSession, *, at: datetime | None = None
) -> int:
    """Daily 08:00 IST summary for operations_manager & super_admin."""
    now = at or datetime.now(UTC)
    ist_today = (now + IST).date()
    yday_ist = ist_today - timedelta(days=1)
    yday_start_utc = datetime(yday_ist.year, yday_ist.month, yday_ist.day, tzinfo=UTC) - IST
    yday_end_utc = yday_start_utc + timedelta(days=1)

    orders_count = int(
        (
            await db.scalar(
                select(func.count(Order.id)).where(
                    Order.created_at >= yday_start_utc,
                    Order.created_at < yday_end_utc,
                )
            )
        )
        or 0
    )
    revenue_paise = int(
        (
            await db.scalar(
                select(func.coalesce(func.sum(Order.final_payable_paise), 0)).where(
                    Order.created_at >= yday_start_utc,
                    Order.created_at < yday_end_utc,
                    Order.status != "cancelled",
                )
            )
        )
        or 0
    )
    open_cases = int(
        (
            await db.scalar(
                select(func.count(SupportCase.id)).where(
                    SupportCase.status.in_(("open", "in_progress", "escalated"))
                )
            )
        )
        or 0
    )

    sent = 0
    for role in ("operations_manager", "super_admin"):
        res = await enqueue_event(
            db,
            event_type="summary.daily_manager",
            recipient_type="role",
            target_role=role,
            link="/admin",
            data={
                "ordersCount": orders_count,
                "revenueRupees": round(revenue_paise / 100),
                "openCases": open_cases,
            },
            channels=("in_app",),
            dedupe_key=f"daily-summary:{role}:{ist_today.isoformat()}",
            at=now,
        )
        if res:
            sent += 1
    return sent


async def cleanup_expired_records_in_session(
    db: AsyncSession,
    *,
    at: datetime | None = None,
    read_notif_retention_days: int = 90,
    webhook_retention_days: int = 30,
) -> dict[str, int]:
    """Delete expired sessions, OTPs, old idempotency keys, read notifs, and old webhooks."""
    now = at or datetime.now(UTC)
    res_sessions = await db.execute(delete(Session).where(Session.expires_at < now))
    res_otps = await db.execute(delete(OtpCode).where(OtpCode.expires_at < now))
    res_idem = await db.execute(
        delete(IdempotencyKey).where(IdempotencyKey.expires_at < now - timedelta(hours=24))
    )
    res_notifs = await db.execute(
        delete(Notification).where(
            Notification.read.is_(True),
            Notification.at < now - timedelta(days=read_notif_retention_days),
        )
    )
    res_webhooks = await db.execute(
        delete(WebhookEvent).where(
            WebhookEvent.result == "processed",
            WebhookEvent.processed_at.is_not(None),
            WebhookEvent.processed_at < now - timedelta(days=webhook_retention_days),
        )
    )
    return {
        "sessions": int(cast(CursorResult[Any], res_sessions).rowcount or 0),
        "otps": int(cast(CursorResult[Any], res_otps).rowcount or 0),
        "idempotencyKeys": int(cast(CursorResult[Any], res_idem).rowcount or 0),
        "readNotifications": int(cast(CursorResult[Any], res_notifs).rowcount or 0),
        "webhooks": int(cast(CursorResult[Any], res_webhooks).rowcount or 0),
    }
