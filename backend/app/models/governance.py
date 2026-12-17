from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import RECORD_SOURCES, sql_in


class AuditLog(Base, UUIDTimestampMixin):
    """Append-only compliance audit ledger (UPDATE/DELETE blocked by trigger & role)."""

    __tablename__ = "audit_log"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="audit_log_source_ck"),
        Index("ix_audit_log_entity_at", "entity", "entity_code", "at"),
    )

    audit_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)
    actor_role: Mapped[str] = mapped_column(String(32), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    entity: Mapped[str] = mapped_column(String(48), nullable=False)
    entity_code: Mapped[str] = mapped_column(String(64), nullable=False)
    before_state: Mapped[str | None] = mapped_column(Text, nullable=True)
    after_state: Mapped[str | None] = mapped_column(Text, nullable=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class Notification(Base, UUIDTimestampMixin):
    __tablename__ = "notifications"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="notifications_source_ck"),
        Index("ix_notifications_recipient_read", "target_role", "target_user", "read"),
    )

    notification_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    target_role: Mapped[str | None] = mapped_column(String(32), nullable=True)
    target_user: Mapped[str | None] = mapped_column(String(64), nullable=True)
    warehouse_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    event_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    entity_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    notif_type: Mapped[str] = mapped_column(String(24), nullable=False, default="info")
    message: Mapped[str] = mapped_column(Text, nullable=False)
    link: Mapped[str | None] = mapped_column(Text, nullable=True)
    read: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class NotificationOutbox(Base, UUIDTimestampMixin):
    __tablename__ = "notification_outbox"
    __table_args__ = (
        CheckConstraint(
            "channel IN ('in_app', 'sms', 'email')",
            name="notification_outbox_channel_ck",
        ),
        CheckConstraint(
            "status IN ('queued', 'sent', 'failed', 'dead')",
            name="notification_outbox_status_ck",
        ),
        CheckConstraint(
            "recipient_type IN ('customer', 'staff', 'role')",
            name="notification_outbox_recipient_type_ck",
        ),
        CheckConstraint(
            f"source IN ({sql_in(RECORD_SOURCES)})", name="notification_outbox_source_ck"
        ),
        Index("ix_notification_outbox_status_next", "status", "next_attempt_at"),
    )

    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    recipient_type: Mapped[str] = mapped_column(String(16), nullable=False)
    recipient_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    target_role: Mapped[str | None] = mapped_column(String(32), nullable=True)
    warehouse_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    channel: Mapped[str] = mapped_column(String(16), nullable=False)
    template_key: Mapped[str] = mapped_column(String(64), nullable=False)
    template_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    data_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="queued")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    next_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    dedupe_key: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")


class NotificationPreference(Base, UUIDTimestampMixin):
    __tablename__ = "notification_preferences"

    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id"), unique=True, nullable=False
    )
    marketing_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    reminders_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    email_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")


class JobRun(Base, UUIDTimestampMixin):
    __tablename__ = "job_runs"
    __table_args__ = (
        CheckConstraint("status IN ('running', 'ok', 'error')", name="job_runs_status_ck"),
    )

    job_name: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    last_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_finished_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="ok")
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_result_json: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)


class Setting(Base, UUIDTimestampMixin):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    value_type: Mapped[str] = mapped_column(String(24), nullable=False, default="json")
    value_json: Mapped[dict[str, Any] | list[Any] | str | int | bool | None] = mapped_column(
        JSONB, nullable=True
    )
    updated_by: Mapped[str | None] = mapped_column(String(64), nullable=True)


class IdSequence(Base, UUIDTimestampMixin):
    __tablename__ = "id_sequences"
    __table_args__ = (CheckConstraint("last_seq >= 0", name="id_sequences_last_seq_nonneg"),)

    counter_key: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    last_seq: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
