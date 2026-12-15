from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_DIR = Path(__file__).resolve().parents[2]
_ENV_FILE = _BACKEND_DIR / ".env"

_DEFAULT_SECRET_MARKER = "replace-with-a-random"


class Settings(BaseSettings):
    """Typed runtime configuration loaded from backend/.env and environment variables."""

    model_config = SettingsConfigDict(
        env_file=str(_ENV_FILE),
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )

    APP_ENV: Literal["development", "staging", "production"] = "development"
    APP_NAME: str = "HyperMart API"
    APP_VERSION: str = "0.1.0"
    API_PREFIX: str = "/api/v1"
    LOG_LEVEL: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    DATABASE_URL: str = Field(..., min_length=12)
    MIGRATION_DATABASE_URL: str | None = None
    REDIS_URL: str = Field(..., min_length=8)
    SESSION_SECRET: str = Field(..., min_length=32)

    CORS_ALLOWED_ORIGINS: list[str] = Field(
        default_factory=lambda: ["http://localhost:3001", "http://localhost:5173"]
    )
    FRONTEND_URL: str = "http://localhost:3001"

    ENABLE_SAMPLE_ENDPOINTS: bool | None = None
    SENTRY_DSN: str | None = None

    # Phase 6/7 external service placeholders
    MSG91_AUTH_KEY: str | None = None
    MSG91_TEMPLATE_ID: str | None = None
    RAZORPAY_KEY_ID: str | None = None
    RAZORPAY_KEY_SECRET: str | None = None
    RAZORPAY_WEBHOOK_SECRET: str | None = None
    RESEND_API_KEY: str | None = None
    R2_ENDPOINT: str | None = None
    R2_BUCKET: str | None = None
    R2_ACCESS_KEY_ID: str | None = None
    R2_SECRET_ACCESS_KEY: str | None = None

    @field_validator("DATABASE_URL")
    @classmethod
    def validate_database_url(cls, v: str) -> str:
        if not v.startswith("postgresql+asyncpg://"):
            raise ValueError("DATABASE_URL must use postgresql+asyncpg:// driver")
        return v

    @field_validator("REDIS_URL")
    @classmethod
    def validate_redis_url(cls, v: str) -> str:
        if not (v.startswith("redis://") or v.startswith("rediss://")):
            raise ValueError("REDIS_URL must start with redis:// or rediss://")
        return v

    @model_validator(mode="after")
    def validate_environment_guards(self) -> "Settings":
        if self.ENABLE_SAMPLE_ENDPOINTS is None:
            self.ENABLE_SAMPLE_ENDPOINTS = self.APP_ENV == "development"

        if self.APP_ENV == "production":
            if self.ENABLE_SAMPLE_ENDPOINTS:
                raise ValueError("ENABLE_SAMPLE_ENDPOINTS must be false in production")
            if _DEFAULT_SECRET_MARKER in self.SESSION_SECRET or len(self.SESSION_SECRET) < 32:
                raise ValueError("SESSION_SECRET must be a strong non-default secret in production")
            if any(origin.strip() == "*" for origin in self.CORS_ALLOWED_ORIGINS):
                raise ValueError("CORS_ALLOWED_ORIGINS cannot contain '*' in production")

        return self

    @property
    def migration_database_url(self) -> str:
        return self.MIGRATION_DATABASE_URL or self.DATABASE_URL


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached Settings instance (validates required env values once)."""
    return Settings()  # type: ignore[call-arg]
