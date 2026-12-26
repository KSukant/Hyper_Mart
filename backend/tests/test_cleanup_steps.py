"""Tests for the final cleanup steps (payment guard, production storage, Round 2 limits, real
buttons, admin users). Kept deliberately small: one test per area, several checks inside each."""

from __future__ import annotations

import pytest
from cryptography.fernet import Fernet
from pydantic import ValidationError

from app.core.config import Settings

_FERNET_KEY = Fernet.generate_key().decode("ascii")


def _production_settings(**overrides: object) -> Settings:
    """A complete, valid production configuration. Tests change one thing at a time."""
    values: dict[str, object] = {
        "APP_ENV": "production",
        "DATABASE_URL": "postgresql+asyncpg://hm_prod:StrongProdPass#99@127.0.0.1:5433/hypermart_test",
        "MIGRATION_DATABASE_URL": (
            "postgresql+asyncpg://hm_mig:StrongMigPass#99@127.0.0.1:5433/hypermart_test"
        ),
        "REDIS_URL": "redis://127.0.0.1:6379/0",
        "SESSION_SECRET": "x" * 64,
        "OTP_HMAC_SECRET": "y" * 40,
        "TOTP_ENCRYPTION_KEY": _FERNET_KEY,
        "OTP_DELIVERY_MODE": "msg91",
        "CORS_ALLOWED_ORIGINS": ["https://hypermart.in"],
        "ENABLE_SAMPLE_ENDPOINTS": False,
        "PAYMENT_MODE": "razorpay",
        "RAZORPAY_KEY_ID": "rzp_live_dummy_id",
        "RAZORPAY_KEY_SECRET": "dummy_key_secret_for_prod_test",
        "RAZORPAY_WEBHOOK_SECRET": "dummy_wh_secret_for_prod_test",
        "EMAIL_DELIVERY_MODE": "resend",
        "RESEND_API_KEY": "re_test_dummy_key",
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)  # type: ignore[call-arg,arg-type]


# --- Step 5: payment guard ---------------------------------------------------------------


def test_production_accepts_only_live_razorpay_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DEV_STAFF_PASSWORD", raising=False)
    monkeypatch.delenv("DEV_STAFF_PIN", raising=False)

    # A live key starts the app.
    assert _production_settings().APP_ENV == "production"

    # A test key (or anything that is not a live key) is refused in production.
    for bad_key in ("rzp_test_dummy_id", "dummy_id"):
        with pytest.raises(ValidationError, match="live key"):
            _production_settings(RAZORPAY_KEY_ID=bad_key)

    # Staging and development keep using test keys.
    for env in ("staging", "development"):
        settings = _production_settings(APP_ENV=env, RAZORPAY_KEY_ID="rzp_test_dummy_id")
        assert env == settings.APP_ENV
