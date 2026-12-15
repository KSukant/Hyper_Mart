import pytest
from pydantic import ValidationError

from app.core.config import Settings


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
            CORS_ALLOWED_ORIGINS=["*"],
            ENABLE_SAMPLE_ENDPOINTS=False,
        )
