import base64
import hashlib
import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from cryptography.fernet import Fernet
from pydantic import Field, SecretStr, field_validator, model_validator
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

    # Phase 3 authentication & secrets
    OTP_HMAC_SECRET: str | None = None
    TOTP_ENCRYPTION_KEY: str | None = None
    OTP_DELIVERY_MODE: Literal["dev_inbox", "msg91"] = "dev_inbox"
    DEV_STAFF_PIN: str = ""
    DEV_STAFF_PASSWORD: str = ""
    DEV_SKIP_TOTP: bool = False

    # Session timeouts (seconds)
    CUSTOMER_SESSION_IDLE_SECONDS: int = 30 * 24 * 3600
    CUSTOMER_SESSION_ABS_SECONDS: int = 90 * 24 * 3600
    STAFF_TIER1_IDLE_SECONDS: int = 15 * 60
    STAFF_TIER1_ABS_SECONDS: int = 8 * 3600
    STAFF_TIER2_IDLE_SECONDS: int = 30 * 60
    STAFF_TIER2_ABS_SECONDS: int = 10 * 3600
    STAFF_TIER3_IDLE_SECONDS: int = 60 * 60
    STAFF_TIER3_ABS_SECONDS: int = 12 * 3600
    SESSION_SLIDING_REFRESH_SECONDS: int = 60

    # OTP & rate-limit settings
    OTP_TTL_SECONDS: int = 300
    OTP_MAX_VERIFY_ATTEMPTS: int = 5
    OTP_RESEND_COOLDOWN_SECONDS: int = 30
    OTP_PHONE_WINDOW_SECONDS: int = 600
    OTP_PHONE_MAX_SENDS: int = 3
    OTP_IP_WINDOW_SECONDS: int = 3600
    # Per-IP OTP caps are deliberately high: carrier-grade NAT puts many shoppers
    # behind one address. The per-phone caps above/below are the strict control.
    OTP_IP_MAX_SENDS: int = 500
    OTP_PHONE_MAX_PER_DAY: int = 10
    OTP_IP_MAX_PER_DAY: int = 2000
    STAFF_LOCKOUT_THRESHOLD: int = 5
    STAFF_LOCKOUT_WINDOW_SECONDS: int = 900
    STAFF_LOCKOUT_DURATION_SECONDS: int = 900
    STAFF_IP_WINDOW_SECONDS: int = 900
    STAFF_IP_MAX_ATTEMPTS: int = 200
    TOTP_MAX_VERIFY_ATTEMPTS: int = 5

    # Phase 8 security & rate-limit settings
    TRUSTED_PROXY_IPS: list[str] = Field(default_factory=list)
    RATE_LIMIT_ENABLED: bool = True
    DEV_RELAXED_RATE_LIMITS: bool = True
    RATE_LIMIT_AUTH_PER_MIN: int = 120
    RATE_LIMIT_CHECKOUT_PER_MIN: int = 60
    RATE_LIMIT_PUBLIC_PER_MIN: int = 600
    RATE_LIMIT_STAFF_PER_MIN: int = 240
    RATE_LIMIT_DEFAULT_PER_MIN: int = 300
    CHECKOUT_PER_CUSTOMER_PER_MIN: int = 15
    RETURN_REFUND_MAX_PER_DAY: int = 10
    MAX_JSON_BODY_BYTES: int = 1_048_576  # 1 MB
    MAX_JSON_DEPTH: int = 20
    MAX_JSON_ARRAY_LEN: int = 500
    ENABLE_DOCS_IN_PROD: bool = False
    EXTRA_TOTP_DECRYPTION_KEYS: list[str] = Field(default_factory=list)

    # Phase 6/7 external service placeholders
    PAYMENT_MODE: Literal["mock", "razorpay"] = "mock"
    MSG91_AUTH_KEY: str | None = None
    MSG91_TEMPLATE_ID: str | None = None
    MSG91_SENDER_ID: str = "HYPMRT"
    MSG91_DLT_TE_ID: str | None = None
    MSG91_DLT_PE_ID: str | None = None
    MSG91_TEMPLATE_MAP_JSON: str = "{}"
    RAZORPAY_KEY_ID: SecretStr | None = None
    RAZORPAY_KEY_SECRET: SecretStr | None = None
    RAZORPAY_WEBHOOK_SECRET: SecretStr | None = None
    EMAIL_DELIVERY_MODE: Literal["dev_outbox", "resend", "smtp"] = "dev_outbox"
    RESEND_API_KEY: SecretStr | None = None
    RESEND_FROM_EMAIL: str = "HyperMart <no-reply@hypermart.local>"
    SMTP_HOST: str | None = None
    SMTP_PORT: int = 587
    SMTP_USER: str | None = None
    SMTP_PASSWORD: SecretStr | None = None
    EMAIL_FROM: str | None = None
    # File storage: "local" keeps files under backend/uploads (dev/test); "s3" uses any
    # S3-compatible store (AWS S3, Cloudflare R2). Production must use "s3".
    STORAGE_BACKEND: Literal["local", "s3"] = "local"
    S3_BUCKET: str | None = None
    S3_ENDPOINT_URL: str | None = None  # empty for AWS S3; the account endpoint for R2
    S3_REGION: str = "auto"
    S3_ACCESS_KEY_ID: SecretStr | None = None
    S3_SECRET_ACCESS_KEY: SecretStr | None = None
    S3_PUBLIC_BASE_URL: str | None = None  # CDN / public domain for product media
    S3_SIGNED_URL_TTL_SECONDS: int = Field(default=300, ge=30, le=3600)
    GOOGLE_MAPS_API_KEY: str = ""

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

        if self.APP_ENV == "development" and self.DEV_RELAXED_RATE_LIMITS:
            dev_defaults = {
                "OTP_PHONE_MAX_SENDS": 20,
                "OTP_IP_MAX_SENDS": 2000,
                "OTP_IP_MAX_PER_DAY": 5000,
                "STAFF_IP_MAX_ATTEMPTS": 500,
                "RATE_LIMIT_AUTH_PER_MIN": 300,
                "RATE_LIMIT_CHECKOUT_PER_MIN": 120,
                "RATE_LIMIT_PUBLIC_PER_MIN": 1000,
                "RATE_LIMIT_STAFF_PER_MIN": 1000,
                "RATE_LIMIT_DEFAULT_PER_MIN": 1000,
                "CHECKOUT_PER_CUSTOMER_PER_MIN": 60,
            }
            for field_name, dev_val in dev_defaults.items():
                if field_name not in self.model_fields_set:
                    setattr(self, field_name, dev_val)

        if self.APP_ENV == "production":
            if self.ENABLE_SAMPLE_ENDPOINTS:
                raise ValueError("ENABLE_SAMPLE_ENDPOINTS must be false in production")
            if _DEFAULT_SECRET_MARKER in self.SESSION_SECRET or len(self.SESSION_SECRET) < 32:
                raise ValueError("SESSION_SECRET must be a strong non-default secret in production")
            if any(origin.strip() == "*" for origin in self.CORS_ALLOWED_ORIGINS):
                raise ValueError("CORS_ALLOWED_ORIGINS cannot contain '*' in production")

        if self.APP_ENV in ("staging", "production"):
            if self.OTP_DELIVERY_MODE == "dev_inbox":
                raise ValueError("OTP_DELIVERY_MODE cannot be dev_inbox in staging or production")
            if (
                not self.OTP_HMAC_SECRET
                or _DEFAULT_SECRET_MARKER in self.OTP_HMAC_SECRET
                or len(self.OTP_HMAC_SECRET) < 32
            ):
                raise ValueError(
                    "OTP_HMAC_SECRET must be at least 32 characters in staging/production"
                )
            if not self.TOTP_ENCRYPTION_KEY or _DEFAULT_SECRET_MARKER in self.TOTP_ENCRYPTION_KEY:
                raise ValueError("TOTP_ENCRYPTION_KEY is required in staging/production")
            try:
                Fernet(self.TOTP_ENCRYPTION_KEY.encode("utf-8"))
            except Exception as exc:
                raise ValueError("TOTP_ENCRYPTION_KEY must be a valid Fernet key") from exc
        else:
            if not self.OTP_HMAC_SECRET:
                self.OTP_HMAC_SECRET = hashlib.sha256(
                    f"dev-otp:{self.SESSION_SECRET}".encode()
                ).hexdigest()
            if not self.TOTP_ENCRYPTION_KEY:
                digest = hashlib.sha256(f"dev-totp:{self.SESSION_SECRET}".encode()).digest()
                self.TOTP_ENCRYPTION_KEY = base64.urlsafe_b64encode(digest).decode("ascii")
            else:
                try:
                    Fernet(self.TOTP_ENCRYPTION_KEY.encode("utf-8"))
                except Exception as exc:
                    raise ValueError("TOTP_ENCRYPTION_KEY must be a valid Fernet key") from exc

        if (
            "PAYMENT_MODE" not in self.model_fields_set
            and self.APP_ENV == "development"
            and self.RAZORPAY_KEY_ID
            and self.RAZORPAY_KEY_ID.get_secret_value().strip().startswith("rzp_")
            and self.RAZORPAY_KEY_SECRET
            and self.RAZORPAY_KEY_SECRET.get_secret_value().strip()
            and self.RAZORPAY_WEBHOOK_SECRET
            and self.RAZORPAY_WEBHOOK_SECRET.get_secret_value().strip()
            and not (
                self.DATABASE_URL.endswith("/hypermart_test")
                or self.DATABASE_URL.endswith("/hypermart_e2e")
            )
        ):
            self.PAYMENT_MODE = "razorpay"

        if self.APP_ENV == "production" and self.PAYMENT_MODE == "mock":
            raise ValueError("PAYMENT_MODE cannot be mock in production")
        if self.APP_ENV == "production" and self.EMAIL_DELIVERY_MODE == "dev_outbox":
            raise ValueError("EMAIL_DELIVERY_MODE cannot be dev_outbox in production")
        if self.APP_ENV == "production":
            if (
                os.environ.get("DEV_STAFF_PASSWORD", "").strip()
                or os.environ.get("DEV_STAFF_PIN", "").strip()
            ):
                raise ValueError("DEV_STAFF_PASSWORD and DEV_STAFF_PIN cannot be set in production")
            if self.LOG_LEVEL.upper() == "DEBUG":
                raise ValueError("LOG_LEVEL cannot be DEBUG in production")
            if self.DEV_SKIP_TOTP:
                raise ValueError("DEV_SKIP_TOTP must be false in production")
            for db_field in (self.DATABASE_URL, self.MIGRATION_DATABASE_URL):
                weak_pw = (
                    "hypermart_dev_password",
                    "hypermart_app_dev_password",
                    ":postgres@",
                    ":password@",
                    ":@",
                )
                if db_field and any(w in db_field for w in weak_pw):
                    raise ValueError("Production database URL cannot use default/dev password")
        if self.EMAIL_DELIVERY_MODE == "resend" and (
            not self.RESEND_API_KEY or not self.RESEND_API_KEY.get_secret_value().strip()
        ):
            raise ValueError("RESEND_API_KEY is required when EMAIL_DELIVERY_MODE=resend")
        if self.EMAIL_DELIVERY_MODE == "smtp":
            missing_smtp = [
                name
                for name, val in (
                    ("SMTP_HOST", self.SMTP_HOST),
                    ("SMTP_USER", self.SMTP_USER),
                    (
                        "SMTP_PASSWORD",
                        self.SMTP_PASSWORD.get_secret_value() if self.SMTP_PASSWORD else None,
                    ),
                )
                if not val or not str(val).strip()
            ]
            if missing_smtp:
                joined = ", ".join(missing_smtp)
                raise ValueError(
                    f"Missing required SMTP settings for EMAIL_DELIVERY_MODE=smtp: {joined}"
                )

        if self.APP_ENV == "production" and self.STORAGE_BACKEND != "s3":
            raise ValueError("STORAGE_BACKEND must be s3 in production")
        if self.STORAGE_BACKEND == "s3":
            missing_s3 = [
                name
                for name, val in (
                    ("S3_BUCKET", self.S3_BUCKET),
                    ("S3_ACCESS_KEY_ID", self.S3_ACCESS_KEY_ID),
                    ("S3_SECRET_ACCESS_KEY", self.S3_SECRET_ACCESS_KEY),
                    ("S3_PUBLIC_BASE_URL", self.S3_PUBLIC_BASE_URL),
                )
                if val is None
                or not (val.get_secret_value() if isinstance(val, SecretStr) else val).strip()
            ]
            if missing_s3:
                joined = ", ".join(missing_s3)
                raise ValueError(
                    f"Missing required storage settings for STORAGE_BACKEND=s3: {joined}"
                )

        if self.PAYMENT_MODE == "razorpay":
            missing_rzp = [
                name
                for name, val in (
                    ("RAZORPAY_KEY_ID", self.RAZORPAY_KEY_ID),
                    ("RAZORPAY_KEY_SECRET", self.RAZORPAY_KEY_SECRET),
                    ("RAZORPAY_WEBHOOK_SECRET", self.RAZORPAY_WEBHOOK_SECRET),
                )
                if val is None or not val.get_secret_value().strip()
            ]
            if missing_rzp:
                joined = ", ".join(missing_rzp)
                raise ValueError(
                    f"Missing required Razorpay settings for PAYMENT_MODE=razorpay: {joined}"
                )
            if self.APP_ENV == "production":
                # A test-mode key in production would accept fake payments: live keys only.
                key_id = (
                    self.RAZORPAY_KEY_ID.get_secret_value().strip() if self.RAZORPAY_KEY_ID else ""
                )
                if not key_id.startswith("rzp_live_"):
                    raise ValueError(
                        "RAZORPAY_KEY_ID must be a live key (starts with rzp_live_) in "
                        "production; test keys (rzp_test_) are refused"
                    )

        return self

    @property
    def razorpay_key_id(self) -> str:
        if self.RAZORPAY_KEY_ID and self.RAZORPAY_KEY_ID.get_secret_value().strip():
            return self.RAZORPAY_KEY_ID.get_secret_value().strip()
        return "rzp_test_mock_key_id"

    @property
    def razorpay_key_secret(self) -> str:
        if self.RAZORPAY_KEY_SECRET and self.RAZORPAY_KEY_SECRET.get_secret_value().strip():
            return self.RAZORPAY_KEY_SECRET.get_secret_value().strip()
        return "mock_rzp_key_secret_local_dev"

    @property
    def razorpay_webhook_secret(self) -> str:
        if self.RAZORPAY_WEBHOOK_SECRET and self.RAZORPAY_WEBHOOK_SECRET.get_secret_value().strip():
            return self.RAZORPAY_WEBHOOK_SECRET.get_secret_value().strip()
        return "mock_rzp_webhook_secret_local_dev"

    @property
    def otp_hmac_secret(self) -> str:
        assert self.OTP_HMAC_SECRET is not None
        return self.OTP_HMAC_SECRET

    @property
    def totp_encryption_key(self) -> str:
        assert self.TOTP_ENCRYPTION_KEY is not None
        return self.TOTP_ENCRYPTION_KEY

    def validate_msg91_startup(self) -> None:
        """Verify required MSG91 settings when OTP_DELIVERY_MODE=msg91."""
        if self.OTP_DELIVERY_MODE != "msg91":
            return
        missing = [
            name
            for name, val in (
                ("MSG91_AUTH_KEY", self.MSG91_AUTH_KEY),
                ("MSG91_TEMPLATE_ID", self.MSG91_TEMPLATE_ID),
                ("MSG91_SENDER_ID", self.MSG91_SENDER_ID),
            )
            if not val or not val.strip()
        ]
        if missing:
            raise ValueError(
                f"Missing required MSG91 settings for OTP_DELIVERY_MODE=msg91: {', '.join(missing)}"
            )

    @property
    def email_from_address(self) -> str:
        if self.EMAIL_FROM and self.EMAIL_FROM.strip():
            return self.EMAIL_FROM.strip()
        return self.RESEND_FROM_EMAIL

    @property
    def migration_database_url(self) -> str:
        return self.MIGRATION_DATABASE_URL or self.DATABASE_URL


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached Settings instance (validates required env values once)."""
    return Settings()  # type: ignore[call-arg]
