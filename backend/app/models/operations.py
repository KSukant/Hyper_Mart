from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, Text
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import EXCEPTION_STATUSES, RECORD_SOURCES, sql_in


class ExceptionRecord(Base, UUIDTimestampMixin):
    __tablename__ = "exceptions"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="exceptions_source_ck"),
        CheckConstraint(f"status IN ({sql_in(EXCEPTION_STATUSES)})", name="exceptions_status_ck"),
        Index("ix_exceptions_order_status", "order_id", "status"),
    )

    exception_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    exc_type: Mapped[str] = mapped_column(String(48), nullable=False)
    stage: Mapped[str] = mapped_column(String(32), nullable=False)
    raised_by: Mapped[str] = mapped_column(String(64), nullable=False)
    assigned_to: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open")
    resolution: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolved_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
