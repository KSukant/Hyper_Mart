"""Customer demand signals: size/stock waitlist and rental enquiries."""

from datetime import date, datetime
from uuid import UUID

from sqlalchemy import Date, DateTime, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class StockWaitlist(Base, UUIDTimestampMixin):
    __tablename__ = "stock_waitlist"
    __table_args__ = (
        UniqueConstraint("customer_id", "product_id", "size", name="uq_waitlist_customer_size"),
        Index("ix_waitlist_product_status", "product_id", "status"),
    )

    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
    )
    product_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    sku_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="SET NULL"), nullable=True
    )
    size: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    colour: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="waiting")
    notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class RentEnquiry(Base, UUIDTimestampMixin):
    __tablename__ = "rent_enquiries"

    enquiry_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
    )
    product_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    size: Mapped[str | None] = mapped_column(String(64), nullable=True)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    return_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="new")
