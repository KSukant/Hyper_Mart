from __future__ import annotations

from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class CheckoutSession(Base, UUIDTimestampMixin):
    """Unified checkout v2 session spanning Buy Now / Cart through Payment."""

    __tablename__ = "checkout_sessions"
    __table_args__ = (
        Index("ix_checkout_sessions_customer", "customer_id", "status"),
        Index("ix_checkout_sessions_order", "order_code"),
    )

    session_code: Mapped[str] = mapped_column(String(32), nullable=False, unique=True)
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="CASCADE"),
        nullable=False,
    )
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="cart")
    created_by_staff_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL"), nullable=True
    )
    quote_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("b2b_quotes.id", ondelete="SET NULL"), nullable=True
    )
    items_json: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
    address_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("customer_addresses.id", ondelete="SET NULL"),
        nullable=True,
    )
    slot_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    slot_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    slot_booking_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("slot_bookings.id", ondelete="SET NULL"),
        nullable=True,
    )
    payment_method: Mapped[str | None] = mapped_column(String(24), nullable=True)
    payment_submethod: Mapped[str | None] = mapped_column(String(32), nullable=True)
    applied_offer_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    manual_offer_choice: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    credits_applied_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    exchange_quote_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    exchange_credit_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    gift_wrap: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    gift_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    gift_message: Mapped[str | None] = mapped_column(String(300), nullable=True)
    gift_hide_price: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    installation_slot: Mapped[str | None] = mapped_column(String(64), nullable=True)
    substitution_pref: Mapped[str] = mapped_column(
        String(32), nullable=False, default="cancel_item"
    )
    return_rules_ack_lines: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    compat_ack_skus: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    notes: Mapped[str | None] = mapped_column(String(500), nullable=True)
    quote_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    quote_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open")
    order_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    hold_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    hold_extended: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    abandoned_reminder_sent_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class CheckoutEvent(Base):
    """Funnel telemetry event for checkout_sessions."""

    __tablename__ = "checkout_events"
    __table_args__ = (
        Index("ix_checkout_events_session", "session_id", "at"),
        Index("ix_checkout_events_event_at", "event", "at"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    session_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("checkout_sessions.id", ondelete="CASCADE"),
        nullable=False,
    )
    event: Mapped[str] = mapped_column(String(48), nullable=False)
    meta_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
