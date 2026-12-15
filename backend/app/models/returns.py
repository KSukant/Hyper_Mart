from datetime import datetime
from uuid import UUID

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import RECORD_SOURCES, RETURN_STATUSES, sql_in


class Return(Base, UUIDTimestampMixin):
    __tablename__ = "returns"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="returns_source_ck"),
        CheckConstraint(f"status IN ({sql_in(RETURN_STATUSES)})", name="returns_status_ck"),
        Index("ix_returns_order_status", "order_id", "status"),
    )

    return_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False
    )
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    evidence_object_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="requested")
    decided_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    pickup_partner_id: Mapped[str | None] = mapped_column(String(32), nullable=True)


class ReturnItem(Base, UUIDTimestampMixin):
    __tablename__ = "return_items"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="return_items_source_ck"),
        CheckConstraint("qty > 0", name="return_items_qty_pos"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    return_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("returns.id", ondelete="RESTRICT"), nullable=False
    )
    order_item_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("order_items.id", ondelete="RESTRICT"), nullable=False
    )
    qty: Mapped[int] = mapped_column(Integer, nullable=False, default=1)


class ReturnInspection(Base, UUIDTimestampMixin):
    __tablename__ = "return_inspections"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="ret_insp_source_ck"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    return_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("returns.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    inspector_id: Mapped[str] = mapped_column(String(64), nullable=False)
    restock_eligible: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    inspected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
