from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    ARRAY,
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
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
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
        Index("ix_returns_qc_queue", "status", "qc_due_at"),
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
    # Round 2 Part 2
    flow: Mapped[str] = mapped_column(String(8), nullable=False, default="v1")
    reason_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    evidence_keys: Mapped[list[str] | None] = mapped_column(ARRAY(Text), nullable=True)
    resolution: Mapped[str | None] = mapped_column(String(16), nullable=True)
    refund_method: Mapped[str | None] = mapped_column(String(16), nullable=True)
    exchange_sku_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="SET NULL"), nullable=True
    )
    exchange_reservation_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    exchange_state: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # Size exchange at a different price: + = customer pays extra, - = refund after QC.
    exchange_diff_paise: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    # pending_payment | paid | refund_due | refunded | returned_to_wallet
    exchange_diff_state: Mapped[str | None] = mapped_column(String(20), nullable=True)
    exchange_received_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    mismatch: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    swap_suspected: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    refund_hold: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    qc_result: Mapped[str | None] = mapped_column(String(16), nullable=True, default="pending")
    qc_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    qc_photos: Mapped[list[str] | None] = mapped_column(ARRAY(Text), nullable=True)
    qc_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    qc_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    qc_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    qc_alerted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    picked_up_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    pickup_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    pickup_slot_code: Mapped[str | None] = mapped_column(String(16), nullable=True)
    pickup_slot_label: Mapped[str | None] = mapped_column(String(64), nullable=True)
    refund_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("refunds.id", ondelete="SET NULL"), nullable=True
    )
    partial_refund_paise: Mapped[int | None] = mapped_column(BigInteger, nullable=True)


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
    reason_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    evidence_keys: Mapped[list[str] | None] = mapped_column(ARRAY(Text), nullable=True)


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


class ReturnPickupCode(Base, UUIDTimestampMixin):
    """Pickup QR / 6-digit code. Only hashes are stored; the raw value is derived on demand."""

    __tablename__ = "return_pickup_codes"
    __table_args__ = (Index("ix_return_pickup_codes_return", "return_id"),)

    return_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("returns.id", ondelete="RESTRICT"), nullable=False
    )
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    short_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    nonce: Mapped[str] = mapped_column(String(32), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ReturnPickupCheck(Base):
    """Append-only. The newest row per return is the current checklist/handover state."""

    __tablename__ = "return_pickup_checks"
    __table_args__ = (
        CheckConstraint(
            "handover_method IS NULL OR handover_method IN ('customer_app','otp')",
            name="return_pickup_checks_method_ck",
        ),
        Index("ix_return_pickup_checks_return", "return_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    return_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("returns.id", ondelete="RESTRICT"), nullable=False
    )
    rider_id: Mapped[str] = mapped_column(String(32), nullable=False)
    checklist: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False)
    photos: Mapped[list[str] | None] = mapped_column(ARRAY(Text), nullable=True)
    serial_seen: Mapped[str | None] = mapped_column(String(64), nullable=True)
    serial_match: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    mismatch: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    mismatch_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    customer_handover_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    handover_method: Mapped[str | None] = mapped_column(String(16), nullable=True)
    receipt_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
