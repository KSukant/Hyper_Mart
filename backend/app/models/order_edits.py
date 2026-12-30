"""Round 2 Part 1 models: order edits, payment adjustments, substitutions, ops call tasks."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class OrderPaymentAdjustment(Base, UUIDTimestampMixin):
    __tablename__ = "order_payment_adjustments"
    __table_args__ = (
        Index("ix_opa_code", "adjustment_code", unique=True),
        Index("ix_opa_order", "order_id"),
        Index("ix_opa_rzp", "razorpay_order_id"),
        CheckConstraint(
            "reason IS NULL OR reason IN "
            "('oos_removed','substituted','underweight','short_pick','quality_claim','edit_remove')",
            name="opa_item_reason_ck",
        ),
        Index(
            "uq_opa_item_reason",
            "order_item_id",
            "reason",
            unique=True,
            postgresql_where=text("order_item_id IS NOT NULL AND reason IS NOT NULL"),
        ),
    )

    adjustment_code: Mapped[str] = mapped_column(String(32), nullable=False)
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    order_item_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("order_items.id", ondelete="RESTRICT"), nullable=True
    )
    reason: Mapped[str | None] = mapped_column(String(32), nullable=True)
    qty: Mapped[int | None] = mapped_column(Integer, nullable=True)
    grams: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    edit_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("order_edits.id"), nullable=True
    )
    substitution_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    return_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    direction: Mapped[str] = mapped_column(String(16), nullable=False)
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    method: Mapped[str] = mapped_column(String(24), nullable=False)
    razorpay_order_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    gateway_payment_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    refund_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("refunds.id", ondelete="RESTRICT"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class OrderEdit(Base, UUIDTimestampMixin):
    __tablename__ = "order_edits"
    __table_args__ = (
        Index("ix_order_edits_code", "edit_code", unique=True),
        Index("ix_order_edits_order_created", "order_id", "created_at"),
        Index(
            "uq_order_edits_one_pending",
            "order_id",
            unique=True,
            postgresql_where=text("status = 'pending_payment'"),
        ),
    )

    edit_code: Mapped[str] = mapped_column(String(32), nullable=False)
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    shipment_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    before: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    after: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    delta_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    payment_adjustment_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("order_payment_adjustments.id", ondelete="RESTRICT"),
        nullable=True,
    )
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reverted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class SubstitutionRequest(Base, UUIDTimestampMixin):
    __tablename__ = "substitution_requests"
    __table_args__ = (
        Index("ix_subst_code", "request_code", unique=True),
        Index("ix_subst_status_exp", "status", "expires_at"),
        Index(
            "uq_subst_one_waiting_per_item",
            "order_item_id",
            unique=True,
            postgresql_where=text("status = 'waiting'"),
        ),
    )

    request_code: Mapped[str] = mapped_column(String(32), nullable=False)
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    order_item_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("order_items.id", ondelete="RESTRICT"), nullable=False
    )
    pick_task_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("picking_tasks.id", ondelete="RESTRICT"), nullable=False
    )
    short_qty: Mapped[float] = mapped_column(Numeric(12, 3), nullable=False)
    candidates: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False)
    pref: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="waiting")
    chosen_sku_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=True
    )
    decided_by: Mapped[str | None] = mapped_column(String(16), nullable=True)
    result_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class OpsCallTask(Base, UUIDTimestampMixin):
    __tablename__ = "ops_call_tasks"
    __table_args__ = (
        Index("ix_ops_call_code", "task_code", unique=True),
        Index("ix_ops_call_status", "status"),
    )

    task_code: Mapped[str] = mapped_column(String(32), nullable=False)
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    reason: Mapped[str] = mapped_column(String(32), nullable=False)
    ref_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="open")
    assigned_to: Mapped[str | None] = mapped_column(String(32), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
