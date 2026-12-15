from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, CheckConstraint, DateTime, Index, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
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
    notif_type: Mapped[str] = mapped_column(String(24), nullable=False, default="info")
    message: Mapped[str] = mapped_column(Text, nullable=False)
    link: Mapped[str | None] = mapped_column(Text, nullable=True)
    read: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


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
