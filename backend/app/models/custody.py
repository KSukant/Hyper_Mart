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
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class StockSerial(Base):
    __tablename__ = "stock_serials"
    __table_args__ = (
        CheckConstraint(
            "status IN ('in_stock','reserved','packed','sold','damaged','returned')",
            name="stock_serials_status_ck",
        ),
        Index("ix_stock_serials_sku_status", "sku_id", "status"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=False
    )
    serial_number: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="in_stock")
    order_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    sold_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class CustodyCheckpoint(Base):
    """Append-only chain-of-proof checkpoint for packing, pickup, open-box, and claims."""

    __tablename__ = "custody_checkpoints"
    __table_args__ = (
        CheckConstraint(
            "stage IN ('pack_before_seal','pack_sealed','rider_pickup','door_open_box',"
            "'door_deliver','customer_claim')",
            name="custody_checkpoints_stage_ck",
        ),
        Index("ix_custody_order_created", "order_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="CASCADE"), nullable=False
    )
    stage: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)
    actor_role: Mapped[str] = mapped_column(String(32), nullable=False)
    photo_keys: Mapped[list[Any]] = mapped_column(JSONB, nullable=False, default=list)
    seal_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    serial_scanned: Mapped[str | None] = mapped_column(String(64), nullable=True)
    condition_ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class DamageCase(Base):
    __tablename__ = "damage_cases"
    __table_args__ = (
        CheckConstraint(
            "resolution IN ('pending','replace_zero','refund_full','reject_mismatch')",
            name="damage_cases_resolution_ck",
        ),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    damage_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    order_item_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("order_items.id", ondelete="SET NULL"), nullable=True
    )
    support_case_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    claimed_serial: Mapped[str | None] = mapped_column(String(64), nullable=True)
    packed_serial: Mapped[str | None] = mapped_column(String(64), nullable=True)
    serial_mismatch: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    fault_stage: Mapped[str | None] = mapped_column(String(32), nullable=True)
    resolution: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    photo_keys: Mapped[list[Any]] = mapped_column(JSONB, nullable=False, default=list)
    decided_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
