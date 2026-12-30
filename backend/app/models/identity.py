from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class Role(Base, UUIDTimestampMixin):
    __tablename__ = "roles"
    __table_args__ = (CheckConstraint("tier IN (1, 2, 3)", name="roles_tier_valid"),)

    code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    portal: Mapped[str] = mapped_column(String(32), nullable=False)
    tier: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")


class Permission(Base, UUIDTimestampMixin):
    __tablename__ = "permissions"

    code: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    module: Mapped[str] = mapped_column(String(48), nullable=False, default="general")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    locked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    locked_reason: Mapped[str | None] = mapped_column(Text, nullable=True)


class RolePermission(Base, UUIDTimestampMixin):
    __tablename__ = "role_permissions"
    __table_args__ = (
        UniqueConstraint("role_id", "permission_id", name="uq_role_permissions_pair"),
        CheckConstraint(
            "scope IN ('all', 'own_warehouse', 'assigned_only', 'own_records')",
            name="role_permissions_scope_valid",
        ),
    )

    role_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("roles.id", ondelete="CASCADE"), nullable=False
    )
    permission_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("permissions.id", ondelete="CASCADE"), nullable=False
    )
    scope: Mapped[str] = mapped_column(String(32), nullable=False, default="all")
    locked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class Customer(Base, UUIDTimestampMixin):
    __tablename__ = "customers"
    __table_args__ = (
        CheckConstraint("cod_refusals >= 0", name="customers_cod_refusals_nonneg"),
        Index(
            "uq_customers_email_lower",
            text("lower(email)"),
            unique=True,
            postgresql_where=text("email IS NOT NULL AND email <> ''"),
        ),
    )

    customer_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)  # PII
    phone_e164: Mapped[str | None] = mapped_column(String(32), unique=True, nullable=True)  # PII
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)  # PII
    email_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    language: Mapped[str] = mapped_column(String(16), nullable=False, default="en")
    otp_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    profile_completed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    terms_accepted_version: Mapped[str | None] = mapped_column(String(32), nullable=True)
    terms_accepted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_member: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    member_since: Mapped[date | None] = mapped_column(Date, nullable=True)
    cod_refusals: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    blocked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_via: Mapped[str] = mapped_column(String(16), nullable=False, default="self")
    created_by_staff_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL"), nullable=True
    )
    terms_ack_method: Mapped[str] = mapped_column(String(16), nullable=False, default="app")
    terms_ack_staff_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL"), nullable=True
    )


class CustomerAddress(Base, UUIDTimestampMixin):
    __tablename__ = "customer_addresses"

    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
    )
    address_code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    label: Mapped[str] = mapped_column(String(32), nullable=False, default="Home")
    recipient_name: Mapped[str] = mapped_column(String(160), nullable=False)  # PII
    phone_e164: Mapped[str] = mapped_column(String(32), nullable=False)  # PII
    line1: Mapped[str] = mapped_column(Text, nullable=False)  # PII
    line2: Mapped[str | None] = mapped_column(Text, nullable=True)  # PII
    landmark: Mapped[str | None] = mapped_column(Text, nullable=True)  # PII
    area: Mapped[str] = mapped_column(String(120), nullable=False)
    city: Mapped[str] = mapped_column(String(80), nullable=False)
    state: Mapped[str] = mapped_column(String(80), nullable=False)
    pincode: Mapped[str] = mapped_column(String(12), nullable=False)
    access_json: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    distance_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    distance_source: Mapped[str | None] = mapped_column(String(24), nullable=True)
    distance_computed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    distance_from_lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    distance_from_lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    outside_area: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class Staff(Base, UUIDTimestampMixin):
    __tablename__ = "staff"
    __table_args__ = (CheckConstraint("failed_attempts >= 0", name="staff_failed_attempts_nonneg"),)

    employee_id: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)  # PII
    role_code: Mapped[str] = mapped_column(
        String(64), ForeignKey("roles.code", ondelete="RESTRICT"), nullable=False
    )
    portal: Mapped[str] = mapped_column(String(32), nullable=False)
    warehouse_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    vehicle_type: Mapped[str] = mapped_column(String(16), nullable=False, default="bike")
    password_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    pin_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    totp_secret_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    totp_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    totp_last_used_step: Mapped[int | None] = mapped_column(Integer, nullable=True)
    must_change_secret: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    failed_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class StaffPermissionOverride(Base, UUIDTimestampMixin):
    __tablename__ = "staff_permission_overrides"
    __table_args__ = (
        UniqueConstraint("staff_id", "permission_id", name="uq_staff_perm_override"),
        CheckConstraint(
            "scope IN ('all', 'own_warehouse', 'assigned_only', 'own_records')",
            name="staff_perm_override_scope_valid",
        ),
    )

    staff_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("staff.id", ondelete="CASCADE"), nullable=False
    )
    permission_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("permissions.id", ondelete="CASCADE"), nullable=False
    )
    allow: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    scope: Mapped[str] = mapped_column(String(32), nullable=False, default="all")
    reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    granted_by: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL"), nullable=True
    )


class Session(Base, UUIDTimestampMixin):
    __tablename__ = "sessions"
    __table_args__ = (Index("ix_sessions_subject", "subject_type", "subject_id", "expires_at"),)

    token_hash: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    subject_type: Mapped[str] = mapped_column(String(16), nullable=False)
    subject_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    role_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    tier: Mapped[int | None] = mapped_column(Integer, nullable=True)
    totp_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    ip_hash: Mapped[str | None] = mapped_column(String(128), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    idle_expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class OtpCode(Base, UUIDTimestampMixin):
    __tablename__ = "otp_codes"
    __table_args__ = (
        CheckConstraint("attempts >= 0", name="otp_codes_attempts_nonneg"),
        Index("ix_otp_codes_phone_created", "phone_e164", "created_at"),
        Index("ix_otp_codes_email_created", "email", "created_at"),
    )

    phone_e164: Mapped[str | None] = mapped_column(String(32), nullable=True)  # PII
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)  # PII
    otp_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    purpose: Mapped[str] = mapped_column(String(32), nullable=False, default="login")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class LoginAttempt(Base, UUIDTimestampMixin):
    __tablename__ = "login_attempts"
    __table_args__ = (Index("ix_login_attempts_subject", "subject_key", "attempted_at"),)

    subject_key: Mapped[str] = mapped_column(String(128), nullable=False)  # PII when phone
    subject_type: Mapped[str] = mapped_column(String(16), nullable=False)
    success: Mapped[bool] = mapped_column(Boolean, nullable=False)
    reason: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ip_hash: Mapped[str | None] = mapped_column(String(128), nullable=True)
    attempted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
