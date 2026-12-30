from datetime import date, datetime
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import (
    RECORD_SOURCES,
    STOCK_ADJUSTMENT_STATUSES,
    STOCK_MOVEMENT_REASONS,
    STOCK_STATES,
    sql_in,
)


class Bin(Base, UUIDTimestampMixin):
    __tablename__ = "bins"
    __table_args__ = (UniqueConstraint("warehouse_code", "bin_code", name="uq_bins_wh_code"),)

    warehouse_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="RESTRICT"), nullable=False
    )
    bin_code: Mapped[str] = mapped_column(String(32), nullable=False)
    aisle: Mapped[str] = mapped_column(String(32), nullable=False)
    zone: Mapped[str] = mapped_column(String(32), nullable=False)


class StockLevel(Base, UUIDTimestampMixin):
    __tablename__ = "stock_levels"
    __table_args__ = (
        UniqueConstraint("sku_id", "warehouse_code", name="uq_stock_levels_sku_wh"),
        CheckConstraint("on_hand >= 0", name="stock_on_hand_nonneg"),
        CheckConstraint("reserved >= 0", name="stock_reserved_nonneg"),
        CheckConstraint("picked >= 0", name="stock_picked_nonneg"),
        CheckConstraint("packed >= 0", name="stock_packed_nonneg"),
        CheckConstraint("damaged >= 0", name="stock_damaged_nonneg"),
        CheckConstraint("reorder_level >= 0", name="stock_reorder_nonneg"),
        CheckConstraint(
            "on_hand >= reserved + picked + packed + damaged",
            name="stock_available_nonneg",
        ),
        Index("ix_stock_levels_sku", "sku_id"),
    )

    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=False
    )
    warehouse_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="RESTRICT"), nullable=False
    )
    bin_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("bins.id", ondelete="RESTRICT"), nullable=True
    )
    on_hand: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reserved: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    picked: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    packed: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    damaged: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reorder_level: Mapped[int] = mapped_column(Integer, nullable=False, default=10)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)


class StockBatch(Base, UUIDTimestampMixin):
    __tablename__ = "stock_batches"
    __table_args__ = (
        CheckConstraint("qty >= 0", name="stock_batches_qty_nonneg"),
        CheckConstraint(
            "status IN ('active','on_hold','short_dated','expired','disposed')",
            name="stock_batches_status_ck",
        ),
        UniqueConstraint("stock_level_id", "batch_no", name="uq_stock_batches_level_batch"),
        Index("ix_stock_batches_expiry", "stock_level_id", "expiry_date"),
    )

    stock_level_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("stock_levels.id", ondelete="CASCADE"), nullable=False
    )
    batch_no: Mapped[str] = mapped_column(String(64), nullable=False)
    mfg_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    expiry_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    qty: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    supplier_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    brand_document_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("brand_documents.id", ondelete="SET NULL"),
        nullable=True,
    )
    received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    po_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    hold_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    held_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    released_by: Mapped[str | None] = mapped_column(String(64), nullable=True)


class StockMovement(Base, UUIDTimestampMixin):
    """Append-only stock movement ledger (UPDATE/DELETE blocked by trigger & role)."""

    __tablename__ = "stock_movements"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="stock_movements_source_ck"),
        CheckConstraint(f"from_state IN ({sql_in(STOCK_STATES)})", name="stock_movements_from_ck"),
        CheckConstraint(f"to_state IN ({sql_in(STOCK_STATES)})", name="stock_movements_to_ck"),
        CheckConstraint(
            f"reason IN ({sql_in(STOCK_MOVEMENT_REASONS)})", name="stock_movements_reason_ck"
        ),
        Index("ix_stock_movements_ref_created", "reference_code", "created_at"),
        Index("ix_stock_movements_sku", "sku_id", "created_at"),
    )

    movement_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    warehouse_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="RESTRICT"), nullable=False
    )
    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=False
    )
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    from_state: Mapped[str] = mapped_column(String(24), nullable=False)
    to_state: Mapped[str] = mapped_column(String(24), nullable=False)
    reason: Mapped[str] = mapped_column(String(24), nullable=False)
    reference_code: Mapped[str] = mapped_column(String(64), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)


class StockAdjustment(Base, UUIDTimestampMixin):
    __tablename__ = "stock_adjustments"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="stock_adj_source_ck"),
        CheckConstraint(
            f"status IN ({sql_in(STOCK_ADJUSTMENT_STATUSES)})", name="stock_adj_status_ck"
        ),
        CheckConstraint("delta <> 0", name="stock_adj_delta_nonzero"),
    )

    adjustment_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    warehouse_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="RESTRICT"), nullable=False
    )
    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=False
    )
    delta: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    requested_by: Mapped[str] = mapped_column(String(64), nullable=False)
    decided_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    decision_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class StockReservation(Base, UUIDTimestampMixin):
    __tablename__ = "stock_reservations"
    __table_args__ = (
        CheckConstraint("qty > 0", name="stock_res_qty_pos"),
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="stock_res_source_ck"),
        Index("ix_stock_reservations_expires", "expires_at", "released_at"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_code: Mapped[str] = mapped_column(String(32), nullable=False)
    warehouse_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="RESTRICT"), nullable=False
    )
    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=False
    )
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    released_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class DisposalTask(Base, UUIDTimestampMixin):
    __tablename__ = "disposal_tasks"
    __table_args__ = (
        CheckConstraint("status IN ('open','done')", name="disposal_tasks_status_ck"),
        UniqueConstraint("stock_batch_id", name="uq_disposal_tasks_batch"),
    )

    task_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    stock_batch_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("stock_batches.id", ondelete="RESTRICT"), nullable=False
    )
    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=False
    )
    warehouse_code: Mapped[str] = mapped_column(String(32), nullable=False, default="wh-cbe-01")
    batch_no: Mapped[str] = mapped_column(String(64), nullable=False)
    expiry_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    value_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="open")
    disposed_qty: Mapped[int | None] = mapped_column(Integer, nullable=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    photo_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    done_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
