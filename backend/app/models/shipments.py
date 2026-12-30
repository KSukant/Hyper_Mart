from __future__ import annotations

from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class CourierRule(Base):
    __tablename__ = "courier_rules"

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    rule_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    handling_tag: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    allow_air: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    allow_bike: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    allow_van: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    block_heat_hours: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    separate_bag_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class OrderShipment(Base):
    __tablename__ = "order_shipments"
    __table_args__ = (
        CheckConstraint(
            "shipment_type IN ('bike','van','courier')", name="order_shipments_type_ck"
        ),
        CheckConstraint(
            "status IN ('pending','assigned','handed_over','out_for_delivery',"
            "'delivered','failed')",
            name="order_shipments_status_ck",
        ),
        Index("ix_order_shipments_order", "order_id"),
        Index("ix_order_shipments_ready_by", "ready_by_at"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    shipment_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="CASCADE"), nullable=False
    )
    shipment_type: Mapped[str] = mapped_column(String(16), nullable=False)
    slot_date: Mapped[date] = mapped_column(Date, nullable=False)
    slot_code: Mapped[str] = mapped_column(String(16), nullable=False)
    partner_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    handling_tags: Mapped[list[str]] = mapped_column(
        ARRAY(String(32)), nullable=False, default=list
    )
    separate_bag_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    tracking_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ready_by_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    packed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    bay_code: Mapped[str | None] = mapped_column(String(16), nullable=True)
    late_alert_sent_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    heat_sensitive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    heat_pouch_applied: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    heat_box_opened_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
