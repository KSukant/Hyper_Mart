from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.main import create_app
from app.seed.reset_dev import validate_reset_target


async def test_dev_endpoints_disabled_in_production(monkeypatch: pytest.MonkeyPatch) -> None:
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
    monkeypatch.setenv(
        "SESSION_SECRET",
        "prod-session-secret-must-be-at-least-64-characters-long-for-validation-0001",
    )
    get_settings.cache_clear()
    try:
        prod_app = create_app()
        async with AsyncClient(
            transport=ASGITransport(app=prod_app),
            base_url="http://testserver",
        ) as c:
            res = await c.get("/api/v1/dev/otp-inbox?phone=9876543210")
            assert res.status_code == 404
    finally:
        get_settings.cache_clear()


def test_reset_dev_safety_guards() -> None:
    dev_url = "postgresql+asyncpg://hypermart:hypermart@127.0.0.1:5433/hypermart"

    with pytest.raises(RuntimeError, match="--yes"):
        validate_reset_target(app_env="development", db_url=dev_url, confirmed=False)

    with pytest.raises(RuntimeError, match="APP_ENV"):
        validate_reset_target(app_env="production", db_url=dev_url, confirmed=True)

    with pytest.raises(RuntimeError, match="hypermart_test"):
        validate_reset_target(
            app_env="development",
            db_url="postgresql+asyncpg://hypermart:hypermart@127.0.0.1:5433/hypermart_test",
            confirmed=True,
        )

    with pytest.raises(RuntimeError, match="non-local"):
        validate_reset_target(
            app_env="development",
            db_url="postgresql+asyncpg://hypermart:hypermart@prod-db.neon.tech:5432/hypermart",
            confirmed=True,
        )

    assert (
        validate_reset_target(app_env="development", db_url=dev_url, confirmed=True) == "hypermart"
    )
