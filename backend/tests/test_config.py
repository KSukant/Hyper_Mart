import pytest
from cryptography.fernet import Fernet
from pydantic import ValidationError

from app.core.config import Settings

_TEST_FERNET_KEY = Fernet.generate_key().decode("ascii")


def test_missing_required_database_url_fails(monkeypatch) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            REDIS_URL="redis://127.0.0.1:6379/0",
            SESSION_SECRET="a" * 32,
        )


def test_production_rejects_sample_endpoints_enabled() -> None:
    with pytest.raises(ValidationError, match="ENABLE_SAMPLE_ENDPOINTS"):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            APP_ENV="production",
            DATABASE_URL="postgresql+asyncpg://u:p@localhost:5433/hypermart",
            REDIS_URL="redis://127.0.0.1:6379/0",
            SESSION_SECRET="a" * 32,
            CORS_ALLOWED_ORIGINS=["https://hypermart.in"],
            ENABLE_SAMPLE_ENDPOINTS=True,
        )


def test_production_rejects_short_secret() -> None:
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            APP_ENV="production",
            DATABASE_URL="postgresql+asyncpg://u:p@localhost:5433/hypermart",
            REDIS_URL="redis://127.0.0.1:6379/0",
            SESSION_SECRET="too-short",
            CORS_ALLOWED_ORIGINS=["https://hypermart.in"],
            ENABLE_SAMPLE_ENDPOINTS=False,
        )


def test_production_rejects_wildcard_cors() -> None:
    with pytest.raises(ValidationError, match="CORS_ALLOWED_ORIGINS"):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            APP_ENV="production",
            DATABASE_URL="postgresql+asyncpg://u:p@localhost:5433/hypermart",
            REDIS_URL="redis://127.0.0.1:6379/0",
            SESSION_SECRET="x" * 40,
            OTP_HMAC_SECRET="y" * 40,
            TOTP_ENCRYPTION_KEY=_TEST_FERNET_KEY,
            OTP_DELIVERY_MODE="msg91",
            CORS_ALLOWED_ORIGINS=["*"],
            ENABLE_SAMPLE_ENDPOINTS=False,
        )


def test_staging_and_production_reject_dev_inbox() -> None:
    for env in ("staging", "production"):
        with pytest.raises(ValidationError, match="OTP_DELIVERY_MODE"):
            Settings(
                _env_file=None,  # type: ignore[call-arg]
                APP_ENV=env,  # type: ignore[arg-type]
                DATABASE_URL="postgresql+asyncpg://u:p@localhost:5433/hypermart",
                REDIS_URL="redis://127.0.0.1:6379/0",
                SESSION_SECRET="x" * 40,
                OTP_HMAC_SECRET="y" * 40,
                TOTP_ENCRYPTION_KEY=_TEST_FERNET_KEY,
                OTP_DELIVERY_MODE="dev_inbox",
                CORS_ALLOWED_ORIGINS=["https://hypermart.in"],
                ENABLE_SAMPLE_ENDPOINTS=False,
            )


def test_staging_requires_otp_hmac_and_totp_key() -> None:
    with pytest.raises(ValidationError, match="OTP_HMAC_SECRET"):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            APP_ENV="staging",
            DATABASE_URL="postgresql+asyncpg://u:p@localhost:5433/hypermart",
            REDIS_URL="redis://127.0.0.1:6379/0",
            SESSION_SECRET="x" * 40,
            OTP_DELIVERY_MODE="msg91",
            CORS_ALLOWED_ORIGINS=["https://staging.hypermart.in"],
        )
