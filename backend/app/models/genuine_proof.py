"""ORM models for Genuine Proof (authenticity seals, verifications, claims)."""

from __future__ import annotations

from datetime import datetime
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
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class AuthenticitySeal(Base, UUIDTimestampMixin):
    __tablename__ = "authenticity_seals"
    __table_args__ = (
        CheckConstraint("kind IN ('item','bag')", name="auth_seals_kind_ck"),
        CheckConstraint("status IN ('printed','applied','void')", name="auth_seals_status_ck"),
        Index("ix_auth_seals_pkg", "package_id", "status"),
    )

    code: Mapped[str] = mapped_column(String(16), unique=True, nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    order_item_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("order_items.id", ondelete="RESTRICT"), nullable=True
    )
    package_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("packages.id", ondelete="RESTRICT"), nullable=True
    )
    stock_batch_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("stock_batches.id", ondelete="SET NULL"), nullable=True
    )
    sku_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="SET NULL"), nullable=True
    )
    printed_by: Mapped[str] = mapped_column(String(64), nullable=False)
    printed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    applied_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="printed")
    void_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    first_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    first_verified_customer_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), nullable=True
    )
    verify_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class SealVerification(Base):
    """Append-only seal verification log."""

    __tablename__ = "seal_verifications"
    __table_args__ = (Index("ix_seal_verif_seal", "seal_id", "verified_at"),)

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    seal_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("authenticity_seals.id", ondelete="RESTRICT"),
        nullable=False,
    )
    verified_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    customer_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    is_owner: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    ip_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    user_agent_short: Mapped[str] = mapped_column(String(120), nullable=False, default="")


class AuthenticityClaim(Base, UUIDTimestampMixin):
    __tablename__ = "authenticity_claims"
    __table_args__ = (
        CheckConstraint(
            "status IN ('open','checking_with_brand','genuine','fake','withdrawn')",
            name="auth_claims_status_ck",
        ),
        Index(
            "uq_auth_claim_open_oi",
            "order_item_id",
            unique=True,
            postgresql_where=text("status IN ('open','checking_with_brand')"),
        ),
    )

    claim_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    order_item_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("order_items.id", ondelete="RESTRICT"), nullable=False
    )
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False
    )
    seal_code: Mapped[str | None] = mapped_column(String(16), nullable=True)
    stock_batch_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("stock_batches.id", ondelete="SET NULL"), nullable=True
    )
    photos_json: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    description: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="open")
    decided_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    decision_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    refund_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    pickup_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    support_case_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    sla_due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
