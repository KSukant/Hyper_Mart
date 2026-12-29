from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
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
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin

BUSINESS_STATUSES = ("pending", "approved", "rejected", "suspended")
B2B_QUOTE_STATUSES = (
    "requested",
    "priced",
    "accepted",
    "expired",
    "declined",
    "cancelled",
    "converted",
)


class BusinessAccount(Base, UUIDTimestampMixin):
    __tablename__ = "business_accounts"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'approved', 'rejected', 'suspended')",
            name="ba_status_ck",
        ),
        Index(
            "uq_ba_approved_gstin",
            "gstin",
            unique=True,
            postgresql_where=text("status = 'approved'"),
        ),
        Index("ix_ba_status_created", "status", "created_at"),
    )

    account_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    gstin: Mapped[str] = mapped_column(String(15), nullable=False)
    legal_name: Mapped[str] = mapped_column(String(200), nullable=False)
    trade_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    billing_address: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    state_code: Mapped[str] = mapped_column(String(2), nullable=False)
    contact_name: Mapped[str] = mapped_column(String(120), nullable=False)
    contact_phone: Mapped[str] = mapped_column(String(20), nullable=False)
    doc_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    reviewed_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reject_reason: Mapped[str | None] = mapped_column(Text, nullable=True)


class B2bQuote(Base, UUIDTimestampMixin):
    __tablename__ = "b2b_quotes"
    __table_args__ = (
        CheckConstraint(
            "status IN ('requested', 'priced', 'accepted', 'expired', "
            "'declined', 'cancelled', 'converted')",
            name="b2b_quotes_status_ck",
        ),
        Index("ix_b2b_quotes_ba_status", "business_account_id", "status"),
        Index("ix_b2b_quotes_valid_until", "status", "valid_until"),
    )

    quote_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    business_account_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("business_accounts.id", ondelete="RESTRICT"),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="requested")
    requested_lines: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list
    )
    preferred_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    delivery_address_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("customer_addresses.id", ondelete="SET NULL"),
        nullable=True,
    )
    customer_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    priced_lines: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB, nullable=True)
    delivery_fee_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    staff_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    priced_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    priced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    valid_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    order_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="SET NULL"), nullable=True
    )
    source_quote_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("b2b_quotes.id", ondelete="SET NULL"), nullable=True
    )


class B2bQuoteEvent(Base):
    """Append-only timeline events for B2B quotes."""

    __tablename__ = "b2b_quote_events"
    __table_args__ = (Index("ix_b2b_quote_events_quote", "quote_id", "created_at"),)

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    quote_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("b2b_quotes.id", ondelete="CASCADE"), nullable=False
    )
    event: Mapped[str] = mapped_column(String(40), nullable=False)
    actor_type: Mapped[str] = mapped_column(String(24), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
