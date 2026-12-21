from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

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
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class WarrantyTemplate(Base):
    __tablename__ = "warranty_templates"

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    template_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    brand_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    category_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    department: Mapped[str] = mapped_column(String(24), nullable=False, default="electronics")
    months: Mapped[int] = mapped_column(Integer, nullable=False, default=12)
    doa_days: Mapped[int] = mapped_column(Integer, nullable=False, default=7)
    coverage_text: Mapped[str] = mapped_column(Text, nullable=False)
    exclusions_text: Mapped[str] = mapped_column(Text, nullable=False)
    service_center_phone: Mapped[str] = mapped_column(String(32), nullable=False)
    service_center_address: Mapped[str] = mapped_column(Text, nullable=False)
    claim_portal_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class WarrantyRecord(Base):
    __tablename__ = "warranty_records"
    __table_args__ = (
        CheckConstraint(
            "status IN ('active','expiring_soon','expired','void')",
            name="warranty_records_status_ck",
        ),
        Index("ix_warranty_records_cust", "customer_id", "expires_at"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    warranty_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
    )
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    order_code: Mapped[str] = mapped_column(String(32), nullable=False)
    order_item_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("order_items.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    product_code: Mapped[str] = mapped_column(String(48), nullable=False)
    product_name: Mapped[str] = mapped_column(String(240), nullable=False)
    serial_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    purchased_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class WarrantyClaim(Base):
    __tablename__ = "warranty_claims"
    __table_args__ = (
        CheckConstraint(
            "claim_type IN ('doa_exchange','brand_service','pickup_repair')",
            name="warranty_claims_type_ck",
        ),
        CheckConstraint(
            "status IN ('opened','pack_sent','with_brand','repaired','replaced',"
            "'closed','rejected')",
            name="warranty_claims_status_ck",
        ),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    claim_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    warranty_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("warranty_records.id", ondelete="RESTRICT"),
        nullable=False,
    )
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
    )
    issue_summary: Mapped[str] = mapped_column(Text, nullable=False)
    photo_keys: Mapped[list[Any]] = mapped_column(JSONB, nullable=False, default=list)
    claim_type: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="opened")
    assigned_to: Mapped[str | None] = mapped_column(String(64), nullable=True)
    brand_ticket_no: Mapped[str | None] = mapped_column(String(64), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class WarrantyClaimEvent(Base):
    """Append-only event log for warranty claims."""

    __tablename__ = "warranty_claim_events"
    __table_args__ = (Index("ix_warranty_claim_events_claim", "claim_id"),)

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    claim_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("warranty_claims.id", ondelete="CASCADE"),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
