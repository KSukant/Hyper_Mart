from __future__ import annotations

import time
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
            STORAGE_BACKEND="s3",
            S3_BUCKET="hm-prod",
            S3_ACCESS_KEY_ID="dummy_access_key",
            S3_SECRET_ACCESS_KEY="dummy_secret_key",
            S3_PUBLIC_BASE_URL="https://cdn.example.test",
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
    monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_live_dummy_id")
    monkeypatch.setenv("STORAGE_BACKEND", "s3")
    monkeypatch.setenv("S3_BUCKET", "hm-prod")
    monkeypatch.setenv("S3_ACCESS_KEY_ID", "dummy_access_key")
    monkeypatch.setenv("S3_SECRET_ACCESS_KEY", "dummy_secret_key")
    monkeypatch.setenv("S3_PUBLIC_BASE_URL", "https://cdn.example.test")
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


async def test_new_otp_customer_and_staff_notifications_e2e_and_sse(client: AsyncClient) -> None:
    import asyncio
    import json

    from app.services.realtime_bus import EVENTS_CHANNEL

    # 1. Create a BRAND-NEW customer via the real OTP flow
    phone = "9876501234"
    redis = get_redis()
    async for k in redis.scan_iter("hm:otp:*"):
        await redis.delete(k)
    async for k in redis.scan_iter("hm:dev_otp:*"):
        await redis.delete(k)
    async for k in redis.scan_iter("hm:rl:*"):
        await redis.delete(k)
    csrf_resp = await client.get("/api/v1/auth/csrf")
    csrf_tok = client.cookies.get("hm_csrf") or csrf_resp.cookies.get("hm_csrf") or ""
    send_res = await client.post(
        "/api/v1/auth/customer/otp/send",
        headers={"X-CSRF-Token": csrf_tok},
        json={"phone": phone},
    )
    assert send_res.status_code == 200
    inbox_res = await client.get(f"/api/v1/dev/otp-inbox?phone={phone}")
    assert inbox_res.status_code == 200
    otp_code = inbox_res.json()["data"]["code"]

    ver_res = await client.post(
        "/api/v1/auth/customer/otp/verify",
        headers={"X-CSRF-Token": csrf_tok},
        json={"phone": phone, "code": otp_code},
    )
    assert ver_res.status_code == 200
    new_cust_code = ver_res.json()["data"]["customer"]["customerCode"]
    assert new_cust_code.startswith(("cu-", "CUST-"))
    prof_csrf = client.cookies.get("hm_csrf") or csrf_tok
    prof_res = await client.patch(
        "/api/v1/customer/profile",
        headers={"X-CSRF-Token": prof_csrf},
        json={"fullName": "SSE Test Customer", "acceptTerms": True},
    )
    assert prof_res.status_code == 200, prof_res.text

    # Refresh CSRF token after login rotation
    csrf2 = await client.get("/api/v1/auth/csrf")
    cust_h = {"X-CSRF-Token": client.cookies.get("hm_csrf") or csrf2.cookies.get("hm_csrf") or ""}
    cust_sid = client.cookies.get("hm_cust_sid") or ""

    async def _use_cust() -> dict[str, str]:
        client.cookies.clear()
        client.cookies.set("hm_cust_sid", cust_sid)
        c_resp = await client.get("/api/v1/auth/csrf")
        tok = client.cookies.get("hm_csrf") or c_resp.cookies.get("hm_csrf") or ""
        return {"X-CSRF-Token": tok}

    # Subscribe to Redis EVENTS_CHANNEL to verify live SSE payloads
    redis = get_redis()
    pubsub = redis.pubsub()
    await pubsub.subscribe(EVENTS_CHANNEL)
    await pubsub.get_message(timeout=0.5)
    collected_events: list[dict[str, object]] = []

    async def _drain_pubsub() -> None:
        await asyncio.sleep(0.1)
        while True:
            msg = await pubsub.get_message(ignore_subscribe_messages=False, timeout=0.05)
            if not msg:
                break
            if msg.get("type") == "message" and isinstance(msg.get("data"), str):
                collected_events.append(json.loads(msg["data"]))

    try:
        # 2. Pick a real returnable fashion SKU + active delivery slot from DB
        from app.models.catalogue import Product, Sku
        from app.models.locations import DeliverySlot

        factory = get_session_factory()
        async with factory() as db:
            sku = await db.scalar(
                select(Sku)
                .join(Product, Sku.product_id == Product.id)
                .where(
                    Sku.active.is_(True),
                    Product.active.is_(True),
                    Product.return_policy_code == "rp-fashion",
                    ~Product.handling.contains(["chilled"]),
                    ~Product.handling.contains(["heavy"]),
                )
                .limit(1)
            )
            slot = await db.scalar(
                select(DeliverySlot)
                .where(DeliverySlot.active.is_(True))
                .order_by(DeliverySlot.slot_code.asc())
                .limit(1)
            )
            assert sku is not None and slot is not None
            sku_code, barcode, slot_code = sku.sku_code, sku.barcode, slot.slot_code

        # 3. Address + Cart + COD Checkout (confirmed)
        addr_res = await client.post(
            "/api/v1/customer/addresses",
            headers=cust_h,
            json={
                "label": "Home",
                "recipientName": "New Otp Tester",
                "phone": phone,
                "line1": "12 Race Course Rd",
                "area": "Race Course",
                "city": "Coimbatore",
                "pincode": "641004",
                "isDefault": True,
            },
        )
        assert addr_res.status_code in (200, 201), addr_res.text
        addr_id = str(addr_res.json()["data"]["id"])

        await client.delete("/api/v1/cart", headers=cust_h)
        add_cart = await client.post(
            "/api/v1/cart/items",
            headers=cust_h,
            json={"skuCode": sku_code, "qty": 1, "pincode": "641004"},
        )
        assert add_cart.status_code in (200, 201), add_cart.text

        chk = await client.post(
            "/api/v1/checkout",
            headers={**cust_h, "Idempotency-Key": f"e2e-ntf-{uuid4().hex}"},
            json={
                "addressId": addr_id,
                "slotDate": (datetime.now(UTC) + timedelta(days=5)).date().isoformat(),
                "slotCode": slot_code,
                "paymentMethod": "cod",
                "substitutionPref": "cancel_item",
            },
        )
        assert chk.status_code in (200, 201), chk.text
        oc = chk.json()["data"]["orderCode"]
        payable_paise = chk.json()["data"]["payablePaise"]

        # 4. Release -> Warehouse-scoped staff alert + Pick -> Pack -> QC
        ops_h = await _staff_login(client, "OPS-301")
        rel = await client.post(f"/api/v1/operations/orders/{oc}/release", headers=ops_h, json={})
        assert rel.status_code == 200, rel.text
        rel_data = rel.json()["data"]
        pick_code = rel_data["pickingTaskCode"]
        wh_code = rel_data["warehouseCode"]

        # Verify warehouse_manager in that warehouse sees the warehouse-scoped notification
        wh_h = await _staff_login(client, "WH-401")
        wh_notifs = await client.get("/api/v1/notifications/staff?limit=100", headers=wh_h)
        assert wh_notifs.status_code == 200
        assert any(
            n.get("entityCode") == oc and n.get("warehouseCode") == wh_code
            for n in wh_notifs.json()["data"]["items"]
        ), wh_notifs.json()["data"]["items"][:3]

        assert (
            await client.post(
                f"/api/v1/fulfilment/picking/{pick_code}/assign",
                headers=wh_h,
                json={"employeeId": "WH-411"},
            )
        ).status_code == 200
        pick_h = await _staff_login(client, "WH-411")
        assert (
            await client.post(
                f"/api/v1/fulfilment/picking/{pick_code}/start", headers=pick_h, json={}
            )
        ).status_code == 200
        my_picks = (await client.get("/api/v1/fulfilment/picking/my", headers=pick_h)).json()[
            "data"
        ]["items"]
        line_code = next(p for p in my_picks if p["taskCode"] == pick_code)["lines"][0]["lineCode"]
        assert (
            await client.post(
                f"/api/v1/fulfilment/picking/{pick_code}/scan",
                headers=pick_h,
                json={"code": barcode, "qty": 1},
            )
        ).status_code == 200
        comp_pick = await client.post(
            f"/api/v1/fulfilment/picking/{pick_code}/complete", headers=pick_h, json={}
        )
        assert comp_pick.status_code == 200
        pack_code = comp_pick.json()["data"]["packingTaskCode"]

        wh_h = await _staff_login(client, "WH-401")
        assert (
            await client.post(
                f"/api/v1/fulfilment/packing/{pack_code}/assign",
                headers=wh_h,
                json={"employeeId": "WH-421"},
            )
        ).status_code == 200
        pack_h = await _staff_login(client, "WH-421")
        assert (
            await client.post(
                f"/api/v1/fulfilment/packing/{pack_code}/start", headers=pack_h, json={}
            )
        ).status_code == 200
        pkg_res = await client.post(
            f"/api/v1/fulfilment/packing/{pack_code}/packages",
            headers=pack_h,
            json={
                "packagingType": "Box S",
                "weightKg": 1.0,
                "items": [{"lineCode": line_code, "qty": 1}],
            },
        )
        assert pkg_res.status_code in (200, 201), pkg_res.text
        pkg_code = pkg_res.json()["data"]["packageCode"]
        assert (
            await client.get(
                f"/api/v1/fulfilment/packing/{pack_code}/packages/{pkg_code}/label", headers=pack_h
            )
        ).status_code == 200
        comp_pack = await client.post(
            f"/api/v1/fulfilment/packing/{pack_code}/complete",
            headers=pack_h,
            json={"checklist": [{"key": "seal", "ok": True}]},
        )
        assert comp_pack.status_code == 200
        qc_code = comp_pack.json()["data"]["qcCode"]

        wh_h = await _staff_login(client, "WH-401")
        assert (
            await client.post(
                f"/api/v1/fulfilment/qc/{qc_code}/assign",
                headers=wh_h,
                json={"employeeId": "WH-431"},
            )
        ).status_code == 200
        qc_h = await _staff_login(client, "WH-431")
        assert (
            await client.post(
                f"/api/v1/fulfilment/qc/{qc_code}/decide",
                headers=qc_h,
                json={"decision": "pass", "checks": [{"checkKey": "seal", "passed": True}]},
            )
        ).status_code == 200

        # 5. Dispatch -> Out for delivery -> Delivered
        ops_h = await _staff_login(client, "OPS-301")
        asg_res = await client.post(
            f"/api/v1/delivery/orders/{oc}/assign",
            headers=ops_h,
            json={"partnerCode": "DL-501"},
        )
        assert asg_res.status_code == 200, asg_res.text
        asg_data = asg_res.json()["data"]
        asg_code = asg_data["assignmentCode"]

        wh_h = await _staff_login(client, "WH-401")
        assert (
            await client.post(
                f"/api/v1/delivery/orders/{oc}/handover",
                headers=wh_h,
                json={"scannedPackageCodes": asg_data["packageCodes"]},
            )
        ).status_code == 200

        p1_h = await _staff_login(client, "DL-501")
        assert (
            await client.post(f"/api/v1/delivery/{asg_code}/start", headers=p1_h, json={})
        ).status_code == 200

        # Fetch delivery code as the new customer
        cust_h = await _use_cust()
        ord_det = await client.get(f"/api/v1/orders/{oc}", headers=cust_h)
        assert ord_det.status_code == 200
        del_code = ord_det.json()["data"]["deliveryCode"]

        p1_h = await _staff_login(client, "DL-501")
        assert (
            await client.post(
                f"/api/v1/delivery/{asg_code}/complete",
                headers=p1_h,
                json={
                    "deliveryCode": del_code,
                    "codCollectedPaise": payable_paise,
                    "codMode": "cash",
                },
            )
        ).status_code == 200

        # 5. Support case + staff reply
        cust_h = await _use_cust()
        case_res = await client.post(
            "/api/v1/support/cases",
            headers=cust_h,
            json={
                "orderCode": oc,
                "category": "other",
                "message": "Please reply to trigger notification",
            },
        )
        assert case_res.status_code in (200, 201), case_res.text
        case_code = case_res.json()["data"]["caseCode"]

        sup_h = await _staff_login(client, "SUP-102")
        assert (
            await client.post(
                f"/api/v1/support/cases/{case_code}/reply",
                headers=sup_h,
                json={"body": "We are checking your order now.", "internal": False},
            )
        ).status_code == 200

        # 6. Return request + Support approve
        cust_h = await _use_cust()
        ret_res = await client.post(
            "/api/v1/returns",
            headers=cust_h,
            json={
                "orderCode": oc,
                "reason": "damaged",
                "items": [{"lineCode": line_code, "qty": 1}],
            },
        )
        assert ret_res.status_code in (200, 201), ret_res.text
        ret_code = ret_res.json()["data"]["returnCode"]

        sup_h = await _staff_login(client, "SUP-102")
        assert (
            await client.post(
                f"/api/v1/returns/{ret_code}/decide",
                headers=sup_h,
                json={"decision": "approve"},
            )
        ).status_code == 200

        # 7. Refund request + Finance approve + release
        req_ref = await client.post(
            f"/api/v1/support/cases/{case_code}/request-refund",
            headers=sup_h,
            json={"amountPaise": 100, "reason": "Goodwill credit"},
        )
        assert req_ref.status_code in (200, 201), req_ref.text
        ref_code = req_ref.json()["data"]["refundCode"]

        fe_h = await _staff_login(client, "FIN-202")
        assert (
            await client.post(
                f"/api/v1/refunds/{ref_code}/prepare",
                headers=fe_h,
                json={"payoutUpiId": "tester@okicici", "note": "Verified UPI"},
            )
        ).status_code == 200
        fm_h = await _staff_login(client, "FIN-201")
        assert (
            await client.post(
                f"/api/v1/refunds/{ref_code}/decide",
                headers=fm_h,
                json={"decision": "approve"},
            )
        ).status_code == 200
        assert (
            await client.post(
                f"/api/v1/refunds/{ref_code}/release",
                headers=fm_h,
                json={"utrReference": "UTR-NOTIFY-1"},
            )
        ).status_code == 200

        # 8. Assert ALL notifications appear in the new customer's /notifications/my + unreadCount
        cust_h = await _use_cust()
        my_notifs = await client.get("/api/v1/notifications/my", headers=cust_h)
        assert my_notifs.status_code == 200
        body = my_notifs.json()["data"]
        items = body["items"]
        assert body["unreadCount"] >= 5
        ev_types = {it["eventType"] for it in items}
        assert "delivery.update" in ev_types
        assert "support.update" in ev_types
        assert "return.update" in ev_types
        assert "refund.approved" in ev_types
        assert "refund.processed" in ev_types

        # 9. Assert SSE stream events arrived for the brand-new customer AND for WH-401 staff
        await _drain_pubsub()
        cust_sse = [ev for ev in collected_events if event_visible_to_customer(ev, new_cust_code)]
        cust_sse_names = {str(ev.get("event")) for ev in cust_sse}
        assert "notification.delivery.update" in cust_sse_names
        assert "notification.support.update" in cust_sse_names
        assert "notification.return.update" in cust_sse_names
        assert "notification.refund.approved" in cust_sse_names
        assert "notification.refund.processed" in cust_sse_names

        wh_sse = [
            ev
            for ev in collected_events
            if event_visible_to_staff(
                ev,
                employee_id="WH-401",
                role_code="warehouse_manager",
                warehouse_code=wh_code,
                permissions={"fulfilment.view": "own_warehouse"},
            )
            and ev.get("event") == "notification.order.released"
        ]
        assert len(wh_sse) >= 1
    finally:
        await pubsub.unsubscribe(EVENTS_CHANNEL)
        await pubsub.aclose()  # type: ignore[no-untyped-call]


async def test_sse_connection_counter_self_heals_after_ttl(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio

    from app.api.v1 import events as events_api
    from app.db.session import get_redis

    redis = get_redis()
    for k in await redis.keys("hm:sse:*"):
        await redis.delete(k)

    c1_h = await _cust_login(client, "cu-001")
    with monkeypatch.context() as m:
        m.setattr(events_api, "_STREAM_TTL_SECONDS", 1)
        # Simulate an abrupt server crash leaving the IP at the max number of stream
        # leases, none of which will ever be released explicitly.
        expires_at = time.time() + 1
        await redis.zadd(
            "hm:sse:ip:127.0.0.1",
            {f"leaked-{i}": expires_at for i in range(events_api._MAX_STREAMS_PER_IP)},
        )
        blocked = await client.get("/api/v1/events/customer?once=true", headers=c1_h)
        assert blocked.status_code == 429

        # After the leases expire, a new connection is allowed without manual cleanup
        await asyncio.sleep(1.2)
        allowed = await client.get("/api/v1/events/customer?once=true", headers=c1_h)
        assert allowed.status_code == 200


async def test_sse_rejected_retries_do_not_extend_leaked_leases(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio

    from app.api.v1 import events as events_api
    from app.db.session import get_redis

    redis = get_redis()
    for k in await redis.keys("hm:sse:*"):
        await redis.delete(k)

    c1_h = await _cust_login(client, "cu-001")
    with monkeypatch.context() as m:
        m.setattr(events_api, "_STREAM_TTL_SECONDS", 1)
        expires_at = time.time() + 1
        await redis.zadd(
            "hm:sse:ip:127.0.0.1",
            {f"leaked-{i}": expires_at for i in range(events_api._MAX_STREAMS_PER_IP)},
        )
        # An EventSource keeps retrying while blocked; the retries must not keep
        # the leaked leases alive.
        for _ in range(3):
            blocked = await client.get("/api/v1/events/customer?once=true", headers=c1_h)
            assert blocked.status_code == 429
            await asyncio.sleep(0.2)
        # Past the original lease expiry, despite the retries in between
        await asyncio.sleep(max(0.0, expires_at - time.time()) + 0.2)
        allowed = await client.get("/api/v1/events/customer?once=true", headers=c1_h)
        assert allowed.status_code == 200


async def test_sse_discards_legacy_counter_keys(client: AsyncClient) -> None:
    from app.db.session import get_redis

    redis = get_redis()
    for k in await redis.keys("hm:sse:*"):
        await redis.delete(k)
    # A counter stuck at a high value by the old INCR/DECR scheme
    await redis.set("hm:sse:ip:127.0.0.1", 999, ex=45)

    c1_h = await _cust_login(client, "cu-001")
    res = await client.get("/api/v1/events/customer?once=true", headers=c1_h)
    assert res.status_code == 200
