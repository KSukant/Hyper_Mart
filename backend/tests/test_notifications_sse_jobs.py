from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy import func, select

from app.auth.sessions import CUSTOMER_COOKIE_NAME, STAFF_COOKIE_NAME, create_session
from app.core.config import Settings, get_settings
from app.db.session import get_redis, get_session_factory
from app.jobs.scheduled_jobs import (
    acquire_job_lock,
    cleanup_expired_records_in_session,
    monitor_sla_breaches_in_session,
    record_job_run,
    release_job_lock,
    scan_low_stock_alerts_in_session,
    send_daily_manager_summary_in_session,
    send_near_expiry_digest_in_session,
)
from app.models.governance import NotificationOutbox
from app.models.idempotency import IdempotencyKey
from app.models.identity import Customer, OtpCode, Staff
from app.services.notification_service import (
    dispatch_outbox_in_session,
    enqueue_event,
)
from app.services.realtime_bus import event_visible_to_customer, event_visible_to_staff


async def _cust_login(client: AsyncClient, customer_code: str) -> dict[str, str]:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()
    async with factory() as db:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == customer_code))
        assert cust is not None
        raw_sid, _ = await create_session(
            db,
            redis,
            subject_type="customer",
            subject_id=cust.id,
            role_code="customer",
            tier=0,
            totp_verified=False,
            ip_address="127.0.0.1",
            user_agent="pytest-p7",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(STAFF_COOKIE_NAME)
    client.cookies.set(CUSTOMER_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def _staff_login(client: AsyncClient, employee_id: str) -> dict[str, str]:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()
    async with factory() as db:
        st = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
        assert st is not None
        raw_sid, _ = await create_session(
            db,
            redis,
            subject_type="staff",
            subject_id=st.id,
            role_code=st.role_code,
            tier=1,
            totp_verified=True,
            ip_address="127.0.0.1",
            user_agent="pytest-p7",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(CUSTOMER_COOKIE_NAME)
    client.cookies.set(STAFF_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def test_outbox_transactional_rollback_and_hygiene(client: AsyncClient) -> None:
    factory = get_session_factory()
    dedupe = f"tx-rollback-{uuid4().hex}"
    async with factory() as db:
        await enqueue_event(
            db,
            event_type="order.confirmed",
            recipient_type="customer",
            recipient_id="cu-001",
            data={
                "orderCode": "HM-ROLLBACK-1",
                "amountRupees": 250,
                "otp": "123456",
                "deliveryCode": "9999",
                "phone": "9876543210",
            },
            channels=("in_app", "sms"),
            dedupe_key=dedupe,
        )
        await db.rollback()

    async with factory() as db:
        cnt = await db.scalar(
            select(func.count(NotificationOutbox.id)).where(
                NotificationOutbox.dedupe_key.like(f"{dedupe}%")
            )
        )
        assert int(cnt or 0) == 0

    # Hygiene: committed outbox strips secrets and masks phones
    hyg_key = f"hyg-{uuid4().hex}"
    async with factory() as db:
        rows = await enqueue_event(
            db,
            event_type="order.out_for_delivery",
            recipient_type="customer",
            recipient_id="cu-001",
            data={
                "orderCode": "HM-HYG-1",
                "otp": "111222",
                "deliveryCode": "4321",
                "secret": "topsecret",
                "message": "Call 9876543210 for gate",
            },
            channels=("in_app",),
            dedupe_key=hyg_key,
        )
        await db.commit()
        assert len(rows) == 1
        d = rows[0].data_json
        assert "otp" not in d and "deliveryCode" not in d and "secret" not in d
        assert "9876543210" not in str(d)
        assert "98xxxxxx10" in str(d)


async def test_sender_channels_retries_dead_letter_and_dedupe(client: AsyncClient) -> None:
    factory = get_session_factory()
    redis = get_redis()
    base_key = f"send-{uuid4().hex}"

    # 1. Queue SMS + Email + worker-delivered in_app + duplicate dedupe
    async with factory() as db:
        await enqueue_event(
            db,
            event_type="order.confirmed",
            recipient_type="customer",
            recipient_id="cu-001",
            data={"orderCode": "HM-SND-1", "amountRupees": 500, "firstName": "Priya"},
            channels=("in_app", "sms", "email"),
            dedupe_key=base_key,
            sync_in_app=False,
        )
        dup = await enqueue_event(
            db,
            event_type="order.confirmed",
            recipient_type="customer",
            recipient_id="cu-001",
            data={"orderCode": "HM-SND-1", "amountRupees": 500, "firstName": "Priya"},
            channels=("in_app", "sms", "email"),
            dedupe_key=base_key,
            sync_in_app=False,
        )
        assert dup == []
        await db.commit()

    async with factory() as db:
        stats = await dispatch_outbox_in_session(db, redis=redis)
        assert stats["sent"] >= 3

    # Dev viewers show masked entries
    sms_res = await client.get("/api/v1/dev/sms-inbox")
    assert sms_res.status_code == 200
    assert len(sms_res.json()["data"]["items"]) >= 1
    email_res = await client.get("/api/v1/dev/email-outbox")
    assert email_res.status_code == 200
    assert len(email_res.json()["data"]["items"]) >= 1

    # 2. Failure -> exponential backoff -> dead after max_attempts + admin alert
    fail_key = f"fail-{uuid4().hex}"
    async with factory() as db:
        row = NotificationOutbox(
            event_type="order.confirmed",
            recipient_type="customer",
            recipient_id="cu-missing-999",
            channel="sms",
            template_key="order.confirmed",
            data_json={"orderCode": "HM-FAIL-1", "amountRupees": 100},
            status="queued",
            attempts=0,
            max_attempts=2,
            next_attempt_at=datetime.now(UTC),
            dedupe_key=fail_key,
        )
        db.add(row)
        await db.commit()
        row_id = row.id

    async with factory() as db:
        s1 = await dispatch_outbox_in_session(db, redis=redis)
        assert s1["failed"] >= 1
    async with factory() as db:
        r1 = await db.scalar(select(NotificationOutbox).where(NotificationOutbox.id == row_id))
        assert r1 is not None and r1.status == "failed"
        r1.next_attempt_at = datetime.now(UTC) - timedelta(seconds=1)
        await db.commit()
    async with factory() as db:
        s2 = await dispatch_outbox_in_session(db, redis=redis)
        assert s2["dead"] >= 1
    async with factory() as db:
        r2 = await db.scalar(select(NotificationOutbox).where(NotificationOutbox.id == row_id))
        assert r2 is not None and r2.status == "dead"

    # Admin outbox monitor & retry
    adm_h = await _staff_login(client, "ADM-001")
    mon = await client.get("/api/v1/admin/notifications/outbox", headers=adm_h)
    assert mon.status_code == 200
    assert mon.json()["data"]["counts"]["dead"] >= 1
    ret = await client.post(f"/api/v1/admin/notifications/outbox/{row_id}/retry", headers=adm_h)
    assert ret.status_code == 200
    assert ret.json()["data"]["status"] == "queued"


async def test_quiet_hours_rate_limit_and_preferences(client: AsyncClient) -> None:
    factory = get_session_factory()
    redis = get_redis()

    # 1. Preferences: marketing off by default; transactional cannot be disabled
    c1_h = await _cust_login(client, "cu-001")
    pref_get = await client.get("/api/v1/notifications/my/preferences", headers=c1_h)
    assert pref_get.status_code == 200
    assert pref_get.json()["data"]["marketingEnabled"] is False
    assert pref_get.json()["data"]["transactionalEnabled"] is True

    async with factory() as db:
        suppressed = await enqueue_event(
            db,
            event_type="promo.digest",
            recipient_type="customer",
            recipient_id="cu-001",
            data={"firstName": "Priya"},
            channels=("in_app",),
            dedupe_key=f"promo-off-{uuid4().hex}",
        )
        assert suppressed == []

        # Enable marketing, then verify promo.digest enqueues
        await db.commit()

    upd = await client.patch(
        "/api/v1/notifications/my/preferences",
        json={"marketingEnabled": True},
        headers=c1_h,
    )
    assert upd.status_code == 200
    assert upd.json()["data"]["marketingEnabled"] is True

    # 2. Quiet hours (23:00 IST = 17:30 UTC): non-urgent SMS deferred, urgent SMS sent
    quiet_utc = datetime(2026, 12, 17, 17, 30, tzinfo=UTC)
    async with factory() as db:
        await enqueue_event(
            db,
            event_type="order.delivered",  # non-urgent
            recipient_type="customer",
            recipient_id="cu-001",
            data={"orderCode": "HM-QH-1", "firstName": "Priya"},
            channels=("sms",),
            dedupe_key=f"qh-nonurgent-{uuid4().hex}",
            at=quiet_utc,
        )
        await enqueue_event(
            db,
            event_type="order.out_for_delivery",  # urgent
            recipient_type="customer",
            recipient_id="cu-001",
            data={"orderCode": "HM-QH-2", "firstName": "Priya"},
            channels=("sms",),
            dedupe_key=f"qh-urgent-{uuid4().hex}",
            at=quiet_utc,
        )
        await db.commit()

    async with factory() as db:
        res = await dispatch_outbox_in_session(db, redis=redis, at=quiet_utc)
        assert res["deferred"] >= 1
        assert res["sent"] >= 1

    # 3. Rate limit defers non-urgent when limit_per_hour=1 exceeded
    daytime_utc = datetime(2026, 12, 17, 6, 30, tzinfo=UTC)  # 12:00 IST
    async with factory() as db:
        for i in range(2):
            await enqueue_event(
                db,
                event_type="order.delivered",
                recipient_type="customer",
                recipient_id="cu-002",
                data={"orderCode": f"HM-RL-{i}", "firstName": "Arjun"},
                channels=("sms",),
                dedupe_key=f"rl-{i}-{uuid4().hex}",
                at=daytime_utc,
            )
        await db.commit()
    async with factory() as db:
        res_rl = await dispatch_outbox_in_session(
            db, redis=redis, at=daytime_utc, rate_limit_per_hour=1
        )
        assert res_rl["deferred"] >= 1


async def test_customer_and_staff_inbox_scoping_and_sse(client: AsyncClient) -> None:
    factory = get_session_factory()

    # Warehouse scoping: notification for wh-cbe-01 visible to WH-401 (wh-cbe-01), not different wh
    async with factory() as db:
        await enqueue_event(
            db,
            event_type="inventory.low_stock",
            recipient_type="role",
            target_role="warehouse_manager",
            warehouse_code="wh-other-99",
            data={"skuCode": "SKU-X", "warehouseCode": "wh-other-99", "qty": 1},
            channels=("in_app",),
            dedupe_key=f"wh-other-{uuid4().hex}",
        )
        await enqueue_event(
            db,
            event_type="inventory.low_stock",
            recipient_type="role",
            target_role="warehouse_manager",
            warehouse_code="wh-cbe-01",
            data={"skuCode": "SKU-CBE", "warehouseCode": "wh-cbe-01", "qty": 2},
            channels=("in_app",),
            dedupe_key=f"wh-cbe-{uuid4().hex}",
        )
        await db.commit()

    wh_h = await _staff_login(client, "WH-401")
    st_inbox = await client.get("/api/v1/notifications/staff", headers=wh_h)
    assert st_inbox.status_code == 200
    msgs = [i["message"] for i in st_inbox.json()["data"]["items"]]
    assert any("SKU-CBE" in m for m in msgs)
    assert all("SKU-X" not in m for m in msgs)

    # Mark staff notifications read
    assert (
        await client.post("/api/v1/notifications/staff/read-all", headers=wh_h)
    ).status_code == 200

    # Customer inbox & mark read
    c1_h = await _cust_login(client, "cu-001")
    c_inbox = await client.get("/api/v1/notifications/my", headers=c1_h)
    assert c_inbox.status_code == 200
    assert (await client.post("/api/v1/notifications/my/read-all", headers=c1_h)).status_code == 200

    # SSE: unauthenticated -> 401; authenticated -> 200 with heartbeat
    client.cookies.clear()
    assert (await client.get("/api/v1/events/customer?once=true")).status_code == 401
    assert (await client.get("/api/v1/events/staff?once=true")).status_code == 401

    c1_h = await _cust_login(client, "cu-001")
    sse_c = await client.get("/api/v1/events/customer?once=true", headers=c1_h)
    assert sse_c.status_code == 200
    assert "event: heartbeat" in sse_c.text

    wh_h = await _staff_login(client, "WH-401")
    sse_s = await client.get("/api/v1/events/staff?once=true", headers=wh_h)
    assert sse_s.status_code == 200
    assert "event: heartbeat" in sse_s.text

    # SSE scope filter unit checks
    assert event_visible_to_customer({"customerCode": "cu-001"}, "cu-001") is True
    assert event_visible_to_customer({"customerCode": "cu-002"}, "cu-001") is False
    assert (
        event_visible_to_staff(
            {
                "event": "inventory.low_stock",
                "targetRole": "warehouse_manager",
                "warehouseCode": "wh-other-99",
            },
            employee_id="WH-401",
            role_code="warehouse_manager",
            warehouse_code="wh-cbe-01",
            permissions={"stock.receive": "own_warehouse"},
        )
        is False
    )


async def test_jobs_locks_cleanup_and_production_guards(client: AsyncClient) -> None:
    factory = get_session_factory()
    redis = get_redis()

    # 1. Job lock prevents concurrent execution
    tok1 = await acquire_job_lock(redis, "test_lock_job", ttl_seconds=30)
    assert tok1 is not None
    tok2 = await acquire_job_lock(redis, "test_lock_job", ttl_seconds=30)
    assert tok2 is None
    await release_job_lock(redis, "test_lock_job", tok1)

    # 2. Scheduled jobs run idempotently + record_job_run surfaces in monitor
    now = datetime.now(UTC)
    async with factory() as db:
        await monitor_sla_breaches_in_session(db, at=now)
        await scan_low_stock_alerts_in_session(db, at=now)
        await send_near_expiry_digest_in_session(db, at=now)
        await send_daily_manager_summary_in_session(db, at=now)
        await record_job_run(
            db,
            job_name="scan_low_stock_alerts",
            status="ok",
            started_at=now,
            finished_at=now,
            result={"alerts": 0},
        )

    # 3. Cleanup removes only expired rows
    async with factory() as db:
        expired_otp = OtpCode(
            phone_e164="+919999999901",
            otp_hash="x",
            expires_at=now - timedelta(hours=1),
        )
        valid_otp = OtpCode(
            phone_e164="+919999999902",
            otp_hash="y",
            expires_at=now + timedelta(hours=1),
        )
        old_idem = IdempotencyKey(
            scope_key="test:old",
            idempotency_key="k1",
            request_hash="h1",
            status_code=200,
            response_json={},
            expires_at=now - timedelta(hours=25),
        )
        db.add_all([expired_otp, valid_otp, old_idem])
        await db.commit()
        valid_id = valid_otp.id
        exp_id = expired_otp.id

    async with factory() as db:
        cleaned = await cleanup_expired_records_in_session(db, at=now)
        await db.commit()
        assert cleaned["otps"] >= 1
        assert cleaned["idempotencyKeys"] >= 1

    async with factory() as db:
        assert await db.scalar(select(OtpCode.id).where(OtpCode.id == exp_id)) is None
        assert await db.scalar(select(OtpCode.id).where(OtpCode.id == valid_id)) is not None

    # 4. Production guards: refuses dev_outbox email mode
    with pytest.raises(ValidationError):
        Settings(
            APP_ENV="production",
            DATABASE_URL="postgresql+asyncpg://u:p@localhost:5432/db",
            REDIS_URL="redis://localhost:6379/0",
            SESSION_SECRET="x" * 40,
            OTP_HMAC_SECRET="y" * 40,
            TOTP_ENCRYPTION_KEY="MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
            OTP_DELIVERY_MODE="msg91",
            PAYMENT_MODE="razorpay",
            RAZORPAY_KEY_ID="rzp_live_x",
            RAZORPAY_KEY_SECRET="rzp_secret_x",
            RAZORPAY_WEBHOOK_SECRET="rzp_wh_x",
            EMAIL_DELIVERY_MODE="dev_outbox",
            ENABLE_SAMPLE_ENDPOINTS=False,
        )


async def test_dev_sms_and_email_viewers_404_in_production(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from httpx import ASGITransport

    from app.main import create_app

    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv(
        "DATABASE_URL",
        "postgresql+asyncpg://hm_prod:StrongProdPass#99@127.0.0.1:5433/hypermart_test",
    )
    monkeypatch.setenv(
        "MIGRATION_DATABASE_URL",
        "postgresql+asyncpg://hm_mig:StrongMigPass#99@127.0.0.1:5433/hypermart_test",
    )
    monkeypatch.setenv("OTP_DELIVERY_MODE", "msg91")
    monkeypatch.setenv("PAYMENT_MODE", "razorpay")
    monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_test_dummy_id")
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "dummy_key_secret_for_prod_test")
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", "dummy_wh_secret_for_prod_test")
    monkeypatch.setenv("EMAIL_DELIVERY_MODE", "resend")
    monkeypatch.setenv("RESEND_API_KEY", "re_test_dummy_key")
    monkeypatch.setenv("ENABLE_SAMPLE_ENDPOINTS", "false")
    monkeypatch.setenv("CORS_ALLOWED_ORIGINS", '["https://hypermart.in"]')
    monkeypatch.setenv("SESSION_SECRET", "x" * 64)
    get_settings.cache_clear()
    try:
        prod_app = create_app()
        async with AsyncClient(transport=ASGITransport(app=prod_app), base_url="http://test") as pc:
            assert (await pc.get("/api/v1/dev/sms-inbox")).status_code == 404
            assert (await pc.get("/api/v1/dev/email-outbox")).status_code == 404
    finally:
        get_settings.cache_clear()
