from __future__ import annotations

import logging
from uuid import uuid4

import pytest
from cryptography.fernet import Fernet
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError
from sqlalchemy import select

from app.auth.sessions import CUSTOMER_COOKIE_NAME, STAFF_COOKIE_NAME, create_session
from app.core.config import Settings, get_settings
from app.core.logging import _RequestContextFilter, scrub_sensitive_text
from app.core.security import decrypt_secret, encrypt_secret
from app.core.upload_validator import validate_image_upload
from app.db.session import get_redis, get_session_factory
from app.main import create_app
from app.models.identity import Customer, CustomerAddress, Staff
from app.models.orders import Order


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
            user_agent="pytest-p8",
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
            user_agent="pytest-p8",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(CUSTOMER_COOKIE_NAME)
    client.cookies.set(STAFF_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def test_security_headers_cors_and_docs_disabled_in_prod(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    r = await client.get("/api/v1/health")
    assert r.status_code == 200
    assert r.headers.get("X-Content-Type-Options") == "nosniff"
    assert r.headers.get("X-Frame-Options") == "DENY"
    assert r.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
    assert r.headers.get("Cross-Origin-Opener-Policy") == "same-origin"
    assert "frame-ancestors 'none'" in (r.headers.get("Content-Security-Policy") or "")
    assert r.headers.get("Server") == "HyperMart"
    assert "Strict-Transport-Security" not in r.headers

    # Swagger works in dev
    assert (await client.get("/docs")).status_code == 200

    # CORS preflight
    pre = await client.options(
        "/api/v1/catalogue/products",
        headers={
            "Origin": "http://localhost:3001",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert pre.status_code == 200
    assert pre.headers.get("Access-Control-Allow-Origin") == "http://localhost:3001"
    assert pre.headers.get("Access-Control-Allow-Credentials") == "true"

    bad_pre = await client.options(
        "/api/v1/catalogue/products",
        headers={
            "Origin": "https://evil.example",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert bad_pre.headers.get("Access-Control-Allow-Origin") is None

    # Docs disabled & HSTS present in production
    with monkeypatch.context() as m:
        m.setenv("APP_ENV", "production")
        m.setenv(
            "DATABASE_URL",
            "postgresql+asyncpg://hm_prod:StrongProdPass#99@127.0.0.1:5433/hypermart_test",
        )
        m.setenv(
            "MIGRATION_DATABASE_URL",
            "postgresql+asyncpg://hm_mig:StrongMigPass#99@127.0.0.1:5433/hypermart_test",
        )
        m.setenv("OTP_DELIVERY_MODE", "msg91")
        m.setenv("PAYMENT_MODE", "razorpay")
        m.setenv("RAZORPAY_KEY_ID", "rzp_live_dummy_id")
        m.setenv("STORAGE_BACKEND", "s3")
        m.setenv("S3_BUCKET", "hm-prod")
        m.setenv("S3_ACCESS_KEY_ID", "dummy_access_key")
        m.setenv("S3_SECRET_ACCESS_KEY", "dummy_secret_key")
        m.setenv("S3_PUBLIC_BASE_URL", "https://cdn.example.test")
        m.setenv("RAZORPAY_KEY_SECRET", "dummy_key_secret_for_prod_test")
        m.setenv("RAZORPAY_WEBHOOK_SECRET", "dummy_wh_secret_for_prod_test")
        m.setenv("EMAIL_DELIVERY_MODE", "resend")
        m.setenv("RESEND_API_KEY", "re_test_dummy_key")
        m.setenv("ENABLE_SAMPLE_ENDPOINTS", "false")
        m.setenv("CORS_ALLOWED_ORIGINS", '["https://hypermart.in"]')
        m.setenv("SESSION_SECRET", "x" * 64)
        get_settings.cache_clear()
        prod_app = create_app()
        async with AsyncClient(transport=ASGITransport(app=prod_app), base_url="http://test") as pc:
            assert (await pc.get("/docs")).status_code == 404
            assert (await pc.get("/openapi.json")).status_code == 404
            hr = await pc.get("/api/v1/health")
            assert hr.status_code == 200
            assert "max-age=31536000" in (hr.headers.get("Strict-Transport-Security") or "")
    get_settings.cache_clear()


async def test_request_size_depth_strict_schemas_and_upload_validator(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    c1_h = await _cust_login(client, "cu-001")

    # 1. Unknown fields rejected (extra="forbid" mass-assignment guard)
    r_extra_cart = await client.post(
        "/api/v1/cart/items",
        json={"skuCode": "HM-PFOOD001-DEF", "qty": 1, "price": 1, "isMember": True},
        headers=c1_h,
    )
    assert r_extra_cart.status_code == 422

    r_extra_login = await client.post(
        "/api/v1/auth/staff/login",
        json={"employeeId": "ADM-001", "credential": "x", "role": "super_admin"},
        headers=c1_h,
    )
    assert r_extra_login.status_code == 422

    # 2. Oversized body -> 413 PAYLOAD_TOO_LARGE
    with monkeypatch.context() as m:
        m.setenv("MAX_JSON_BODY_BYTES", "128")
        get_settings.cache_clear()
        big = await client.post(
            "/api/v1/pricing/quote",
            json={"lines": [{"skuCode": "HM-PFOOD001-DEF", "qty": 1}], "padding": "x" * 200},
            headers=c1_h,
        )
        assert big.status_code == 413
        assert big.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"
    get_settings.cache_clear()

    # 3. Excessive JSON depth -> 422
    nested: dict[str, object] = {"a": 1}
    for _ in range(25):
        nested = {"n": nested}
    deep = await client.post("/api/v1/pricing/quote", json=nested, headers=c1_h)
    assert deep.status_code == 422

    # 4. Upload validator magic bytes
    jpeg = validate_image_upload(b"\xff\xd8\xff\xe0" + b"\x00" * 32, declared_mime="image/jpeg")
    assert jpeg.extension == "jpg"
    assert jpeg.object_key.startswith("evidence/")

    from app.core.errors import AppError

    with pytest.raises(AppError) as exc_info:
        validate_image_upload(b"<svg><script>alert(1)</script></svg>", declared_mime="image/png")
    assert exc_info.value.code == "INVALID_FILE_TYPE"

    # 5. SQL-looking input in search is safe
    sqli = await client.get("/api/v1/catalogue/products?q=' OR 1=1 --")
    assert sqli.status_code == 200


async def test_rate_limiter_origin_checks_logout_all_and_key_rotation(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    redis = get_redis()
    for k in await redis.keys("hm:rl:public:*"):
        await redis.delete(k)
    # 1. Global rate limiter returns 429 + Retry-After
    with monkeypatch.context() as m:
        m.setenv("RATE_LIMIT_PUBLIC_PER_MIN", "2")
        get_settings.cache_clear()
        assert (await client.get("/api/v1/catalogue/brands")).status_code == 200
        assert (await client.get("/api/v1/catalogue/brands")).status_code == 200
        r3 = await client.get("/api/v1/catalogue/brands")
        assert r3.status_code == 429
        assert r3.json()["error"]["code"] == "RATE_LIMITED"
        assert int(r3.headers.get("Retry-After", "0")) >= 1
    for k in await redis.keys("hm:rl:public:*"):
        await redis.delete(k)
    get_settings.cache_clear()

    # 2. Origin mismatch on state-changing POST & SSE -> 403
    c1_h = await _cust_login(client, "cu-001")
    bad_post = await client.post(
        "/api/v1/notifications/my/read-all",
        headers={**c1_h, "Origin": "https://evil.example"},
    )
    assert bad_post.status_code == 403
    assert bad_post.json()["error"]["code"] == "ORIGIN_MISMATCH"

    bad_sse = await client.get(
        "/api/v1/events/customer?once=true",
        headers={**c1_h, "Origin": "https://evil.example"},
    )
    assert bad_sse.status_code == 403

    # 3. Missing/wrong CSRF -> 403
    no_csrf = await client.post(
        "/api/v1/notifications/my/read-all", headers={"X-CSRF-Token": "bad"}
    )
    assert no_csrf.status_code == 403
    assert no_csrf.json()["error"]["code"] == "CSRF_FAILED"

    # 4. logout-all revokes all customer sessions
    lo = await client.post("/api/v1/auth/logout-all", headers=c1_h)
    assert lo.status_code == 200
    assert lo.json()["data"]["revokedCount"] >= 1
    assert (await client.get("/api/v1/orders")).status_code == 401

    # 5. MultiFernet key rotation
    old_key = Fernet.generate_key().decode("ascii")
    new_key = Fernet.generate_key().decode("ascii")
    ct = encrypt_secret("JBSWY3DPEHPK3PXP", old_key)
    assert decrypt_secret(ct, new_key, extra_keys=[old_key]) == "JBSWY3DPEHPK3PXP"

    # 6. Log scrubbing & request ID
    scrubbed = scrub_sensitive_text(
        "phone=9876543210 email=priya@example.com otp=123456 deliveryCode=8899 secret=abc"
    )
    assert "9876543210" not in scrubbed
    assert "priya@example.com" not in scrubbed
    assert "123456" not in scrubbed
    assert "8899" not in scrubbed
    assert "abc" not in scrubbed

    rec = logging.LogRecord("test", logging.INFO, __file__, 1, "otp=%s", ("654321",), None)
    _RequestContextFilter().filter(rec)
    assert "654321" not in rec.getMessage()
    assert hasattr(rec, "request_id")

    # 7. Production guard refuses DEBUG / weak DB password
    with pytest.raises(ValidationError):
        Settings(
            APP_ENV="production",
            LOG_LEVEL="DEBUG",
            DATABASE_URL="postgresql+asyncpg://u:p@localhost:5432/db",
            REDIS_URL="redis://localhost:6379/0",
            SESSION_SECRET="x" * 40,
            OTP_HMAC_SECRET="y" * 40,
            TOTP_ENCRYPTION_KEY=new_key,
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
            EMAIL_DELIVERY_MODE="resend",
            RESEND_API_KEY="re_live_x",
            ENABLE_SAMPLE_ENDPOINTS=False,
        )


async def test_idor_sweep_across_customer_and_staff_routes(client: AsyncClient) -> None:
    factory = get_session_factory()
    async with factory() as db:
        c1 = await db.scalar(select(Customer).where(Customer.customer_code == "cu-001"))
        assert c1 is not None
        addr1 = await db.scalar(select(CustomerAddress).where(CustomerAddress.customer_id == c1.id))
        ord1 = await db.scalar(select(Order).where(Order.customer_id == c1.id))

    c2_h = await _cust_login(client, "cu-002")
    if addr1 is not None:
        assert (
            await client.delete(f"/api/v1/customer/addresses/{addr1.id}", headers=c2_h)
        ).status_code == 404
    fake_code = f"HM-NOPE-{uuid4().hex[:6]}"
    assert (await client.get(f"/api/v1/orders/{fake_code}", headers=c2_h)).status_code == 404
    assert (
        await client.get(f"/api/v1/orders/{fake_code}/invoice", headers=c2_h)
    ).status_code == 404
    assert (await client.get("/api/v1/returns/my/RET-NOPE-1", headers=c2_h)).status_code == 404
    assert (
        await client.get("/api/v1/support/cases/my/SUP-NOPE-1", headers=c2_h)
    ).status_code == 404
    if ord1 is not None:
        assert (
            await client.get(f"/api/v1/orders/{ord1.order_code}", headers=c2_h)
        ).status_code == 404
        assert (
            await client.get(f"/api/v1/orders/{ord1.order_code}/invoice", headers=c2_h)
        ).status_code == 404

    # Wrong-role staff sweep
    pck_h = await _staff_login(client, "WH-411")
    for path in (
        "/api/v1/admin/staff",
        "/api/v1/admin/audit-logs",
        "/api/v1/admin/notifications/outbox",
        "/api/v1/reports/sales",
        "/api/v1/reports/gst",
        "/api/v1/refunds",
        "/api/v1/operations/orders",
    ):
        assert (await client.get(path, headers=pck_h)).status_code == 403


def test_uvicorn_access_log_scrubs_phone_query_and_prod_rate_limits_enforced() -> None:
    from app.core.logging import _RequestContextFilter, attach_uvicorn_log_scrubbers

    attach_uvicorn_log_scrubbers()
    uv_access = logging.getLogger("uvicorn.access")
    assert any(isinstance(f, _RequestContextFilter) for f in uv_access.filters)

    # Simulate uvicorn.access log record with ?phone=9876543210 in 5-tuple args
    rec = logging.LogRecord(
        "uvicorn.access",
        logging.INFO,
        __file__,
        1,
        '%s - "%s %s HTTP/%s" %d',
        ("127.0.0.1:51234", "GET", "/api/v1/dev/otp-inbox?phone=9876543210", "1.1", 200),
        None,
    )
    _RequestContextFilter().filter(rec)
    msg = rec.getMessage()
    assert "9876543210" not in msg
    assert "******3210" in msg
    assert isinstance(rec.args, tuple) and len(rec.args) == 5

    # Verify dev relaxes rate limits by default, while production enforces strict limits
    dev_cfg = Settings(
        APP_ENV="development",
        DATABASE_URL="postgresql+asyncpg://u:p@localhost:5432/db",
        REDIS_URL="redis://localhost:6379/0",
        SESSION_SECRET="x" * 40,
    )
    assert dev_cfg.RATE_LIMIT_AUTH_PER_MIN == 300
    assert dev_cfg.RATE_LIMIT_PUBLIC_PER_MIN == 1000
    assert dev_cfg.OTP_IP_MAX_SENDS == 2000

    prod_cfg = Settings(
        APP_ENV="production",
        DATABASE_URL="postgresql+asyncpg://hm_prod:StrongPass99@localhost:5432/db",
        MIGRATION_DATABASE_URL="postgresql+asyncpg://hm_mig:StrongMigPass99@localhost:5432/db",
        REDIS_URL="redis://localhost:6379/0",
        SESSION_SECRET="x" * 40,
        OTP_HMAC_SECRET="y" * 40,
        TOTP_ENCRYPTION_KEY=Fernet.generate_key().decode("ascii"),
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
        EMAIL_DELIVERY_MODE="resend",
        RESEND_API_KEY="re_live_x",
        ENABLE_SAMPLE_ENDPOINTS=False,
    )
    assert prod_cfg.RATE_LIMIT_AUTH_PER_MIN == 120
    assert prod_cfg.RATE_LIMIT_PUBLIC_PER_MIN == 600
    assert prod_cfg.OTP_IP_MAX_SENDS == 500
    assert prod_cfg.OTP_IP_MAX_PER_DAY == 2000
    assert prod_cfg.OTP_PHONE_MAX_SENDS == 3
    assert prod_cfg.STAFF_IP_MAX_ATTEMPTS == 200


async def test_logged_in_sessions_share_ip_without_blocking_each_other(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    redis = get_redis()
    for k in await redis.keys("hm:rl:public:*"):
        await redis.delete(k)
    with monkeypatch.context() as m:
        m.setenv("RATE_LIMIT_PUBLIC_PER_MIN", "2")
        get_settings.cache_clear()
        await _cust_login(client, "cu-001")
        assert (await client.get("/api/v1/catalogue/brands")).status_code == 200
        assert (await client.get("/api/v1/catalogue/brands")).status_code == 200
        assert (await client.get("/api/v1/catalogue/brands")).status_code == 429

        # Second customer on the exact same IP has an isolated session bucket
        await _cust_login(client, "cu-002")
        assert (await client.get("/api/v1/catalogue/brands")).status_code == 200
    for k in await redis.keys("hm:rl:public:*"):
        await redis.delete(k)
    get_settings.cache_clear()


_STRICT_BASE = {
    "DATABASE_URL": "postgresql+asyncpg://hm_app:StrongPass99@localhost:5432/db",
    "MIGRATION_DATABASE_URL": "postgresql+asyncpg://hm_mig:StrongMigPass99@localhost:5432/db",
    "REDIS_URL": "redis://localhost:6379/0",
    "SESSION_SECRET": "x" * 40,
    "OTP_HMAC_SECRET": "y" * 40,
    "OTP_DELIVERY_MODE": "msg91",
    "PAYMENT_MODE": "razorpay",
    "RAZORPAY_KEY_ID": "rzp_live_x",
    "RAZORPAY_KEY_SECRET": "rzp_secret_x",
    "RAZORPAY_WEBHOOK_SECRET": "rzp_wh_x",
    "EMAIL_DELIVERY_MODE": "resend",
    "RESEND_API_KEY": "re_live_x",
    "ENABLE_SAMPLE_ENDPOINTS": False,
    "STORAGE_BACKEND": "s3",
    "S3_BUCKET": "hm-prod",
    "S3_ACCESS_KEY_ID": "dummy_access_key",
    "S3_SECRET_ACCESS_KEY": "dummy_secret_key",
    "S3_PUBLIC_BASE_URL": "https://cdn.example.test",
}


@pytest.mark.parametrize("env", ["staging", "production"])
def test_shared_ip_limit_defaults_in_staging_and_production(env: str) -> None:
    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        APP_ENV=env,
        TOTP_ENCRYPTION_KEY=Fernet.generate_key().decode("ascii"),
        **_STRICT_BASE,  # type: ignore[arg-type]
    )
    # Anonymous traffic is limited per IP; the budgets are generous enough for many
    # shoppers browsing from one NAT address.
    assert cfg.RATE_LIMIT_PUBLIC_PER_MIN >= 600
    assert cfg.RATE_LIMIT_DEFAULT_PER_MIN >= 300
    assert cfg.RATE_LIMIT_AUTH_PER_MIN >= 120
    # OTP: the per-IP daily cap is a setting with a high default ...
    assert cfg.OTP_IP_MAX_PER_DAY == 2000
    assert cfg.OTP_IP_MAX_SENDS == 500
    # ... while the per-phone caps stay strict.
    assert cfg.OTP_RESEND_COOLDOWN_SECONDS == 30
    assert cfg.OTP_PHONE_MAX_SENDS == 3
    assert cfg.OTP_PHONE_WINDOW_SECONDS == 600
    assert cfg.OTP_PHONE_MAX_PER_DAY == 10
    # And the per-IP cap can be tuned per deployment.
    tuned = Settings(
        _env_file=None,  # type: ignore[call-arg]
        APP_ENV=env,
        TOTP_ENCRYPTION_KEY=Fernet.generate_key().decode("ascii"),
        OTP_IP_MAX_PER_DAY=10_000,
        **_STRICT_BASE,  # type: ignore[arg-type]
    )
    assert tuned.OTP_IP_MAX_PER_DAY == 10_000


async def test_forged_session_cookie_falls_back_to_ip_bucket(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A random cookie per request must not buy a fresh bucket (per-IP bypass)."""
    redis = get_redis()
    for k in await redis.keys("hm:rl:public:*"):
        await redis.delete(k)
    with monkeypatch.context() as m:
        m.setenv("RATE_LIMIT_PUBLIC_PER_MIN", "2")
        get_settings.cache_clear()
        statuses = []
        for _ in range(3):
            client.cookies.set(CUSTOMER_COOKIE_NAME, uuid4().hex)
            statuses.append((await client.get("/api/v1/catalogue/brands")).status_code)
        assert statuses == [200, 200, 429]
    client.cookies.delete(CUSTOMER_COOKIE_NAME)
    for k in await redis.keys("hm:rl:public:*"):
        await redis.delete(k)
    get_settings.cache_clear()


async def test_anonymous_traffic_is_limited_per_ip(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    redis = get_redis()
    for k in await redis.keys("hm:rl:public:*"):
        await redis.delete(k)
    with monkeypatch.context() as m:
        m.setenv("RATE_LIMIT_PUBLIC_PER_MIN", "2")
        get_settings.cache_clear()
        codes = [(await client.get("/api/v1/catalogue/brands")).status_code for _ in range(3)]
        assert codes == [200, 200, 429]
        assert await redis.keys("hm:rl:public:ip:*")
    for k in await redis.keys("hm:rl:public:*"):
        await redis.delete(k)
    get_settings.cache_clear()


async def test_otp_caps_many_phones_per_ip_but_strict_per_phone(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Production-strength OTP limits: one IP serves many phones; one phone is capped."""
    redis = get_redis()
    for pattern in ("hm:otp:*", "hm:rl:auth:*"):
        for k in await redis.keys(pattern):
            await redis.delete(k)
    with monkeypatch.context() as m:
        m.setenv("DEV_RELAXED_RATE_LIMITS", "false")
        get_settings.cache_clear()
        cfg = get_settings()
        assert cfg.OTP_PHONE_MAX_SENDS == 3 and cfg.OTP_IP_MAX_PER_DAY == 2000

        await client.get("/api/v1/auth/csrf")
        csrf = client.cookies["hm_csrf"]

        async def send(phone: str) -> int:
            # Skip the 30s resend cooldown so the per-window cap is what's tested
            await redis.delete(f"hm:otp:cooldown:+91{phone}")
            res = await client.post(
                "/api/v1/auth/customer/otp/send",
                json={"phone": phone},
                headers={"X-CSRF-Token": csrf},
            )
            return res.status_code

        # 25 different shoppers behind the same IP all get a code.
        assert [await send(f"98765{n:05d}") for n in range(25)] == [200] * 25
        # One phone: 3 sends per window, then blocked.
        assert [await send("9812300001") for _ in range(4)] == [200, 200, 200, 429]
    for pattern in ("hm:otp:*", "hm:rl:auth:*"):
        for k in await redis.keys(pattern):
            await redis.delete(k)
    get_settings.cache_clear()
