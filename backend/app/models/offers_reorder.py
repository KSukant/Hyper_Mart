from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class OfferClaim(Base):
    __tablename__ = "offer_claims"
    __table_args__ = (
        UniqueConstraint("offer_id", "order_id", "sku_id", name="uq_offer_claims_offer_order_sku"),
        CheckConstraint(
            "status IN ('reserved', 'confirmed', 'released')",
            name="offer_claims_status_ck",
        ),
        CheckConstraint("qty > 0", name="offer_claims_qty_pos"),
        Index("ix_offer_claims_offer_cust", "offer_id", "customer_id"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    offer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("offers.id", ondelete="CASCADE"), nullable=False
    )
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="CASCADE"), nullable=False
    )
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False
    )
    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=False
    )
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="reserved")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class ReorderSuggestion(Base, UUIDTimestampMixin):
    __tablename__ = "reorder_suggestions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('open', 'ordered', 'dismissed')",
            name="reorder_suggestions_status_ck",
        ),
        CheckConstraint("suggested_qty > 0", name="reorder_suggestions_qty_pos"),
        Index("ix_reorder_suggestions_status", "status", "days_left"),
    )

    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="CASCADE"), nullable=False
    )
    avg_daily_sales: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    days_left: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    suggested_qty: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open")
    decided_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
