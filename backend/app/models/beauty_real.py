from __future__ import annotations

from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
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


class BrandDocument(Base):
    __tablename__ = "brand_documents"
    __table_args__ = (
        CheckConstraint(
            "doc_type IN ('authorisation_letter','distributor_invoice','cdsco_import_licence',"
            "'manufacturing_licence','test_report','certification')",
            name="brand_docs_type_ck",
        ),
        CheckConstraint(
            "status IN ('pending','verified','expired','rejected')",
            name="brand_docs_status_ck",
        ),
        Index("ix_brand_docs_brand_status", "brand", "status"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    brand: Mapped[str] = mapped_column(String(80), nullable=False)
    doc_type: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    file_key: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    valid_from: Mapped[date] = mapped_column(Date, nullable=False)
    valid_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    covers: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=lambda: {"allProducts": True}
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    verified_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reject_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class BatchQcCheck(Base):
    __tablename__ = "batch_qc_checks"
    __table_args__ = (Index("ix_batch_qc_batch", "stock_batch_id", "checked_at"),)

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    stock_batch_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("stock_batches.id", ondelete="RESTRICT"), nullable=False
    )
    seal_ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    packaging_ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    expiry_label_matches: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    photo_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    checked_by: Mapped[str] = mapped_column(String(64), nullable=False)
    checked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class OrderItemBatch(Base):
    __tablename__ = "order_item_batches"
    __table_args__ = (
        CheckConstraint("qty > 0", name="order_item_batches_qty_pos"),
        Index("ix_order_item_batches_oi", "order_item_id"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    order_item_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("order_items.id", ondelete="RESTRICT"), nullable=False
    )
    stock_batch_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("stock_batches.id", ondelete="RESTRICT"), nullable=False
    )
    qty: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    allocated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class SampleCredit(Base, UUIDTimestampMixin):
    __tablename__ = "sample_credits"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="sample_credit_amt_pos"),
        CheckConstraint(
            "status IN ('active','used','expired','void')", name="sample_credit_status_ck"
        ),
        Index("ix_sample_credits_cust", "customer_id", "status"),
    )

    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False
    )
    source_order_item_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("order_items.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    full_sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=False
    )
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    valid_until: Mapped[date] = mapped_column(Date, nullable=False)
    used_order_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)


class BeautyActiveConflict(Base, UUIDTimestampMixin):
    __tablename__ = "active_conflicts"
    __table_args__ = (
        UniqueConstraint("active_a", "active_b", name="uq_active_conflicts_pair"),
        CheckConstraint(
            "severity IN ('avoid_together', 'alternate_nights', 'caution')",
            name="active_conflicts_severity_ck",
        ),
    )

    active_a: Mapped[str] = mapped_column(String(48), nullable=False)
    active_b: Mapped[str] = mapped_column(String(48), nullable=False)
    severity: Mapped[str] = mapped_column(String(24), nullable=False, default="caution")
    note: Mapped[str] = mapped_column(Text, nullable=False)
    source: Mapped[str] = mapped_column(String(64), nullable=False, default="general_guidance")
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
