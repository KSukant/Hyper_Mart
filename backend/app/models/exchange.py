from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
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

from app.db.base import Base


class ExchangeRateCard(Base):
    __tablename__ = "exchange_rate_cards"
    __table_args__ = (
        UniqueConstraint("brand", "model", "storage", name="uq_exchange_rate_card"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    brand: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[str] = mapped_column(String(120), nullable=False)
    storage: Mapped[str] = mapped_column(String(32), nullable=False)
    base_value_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    min_value_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=100_000)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class ExchangeDeduction(Base):
    __tablename__ = "exchange_deductions"

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    code: Mapped[str] = mapped_column(String(48), unique=True, nullable=False)
    question_key: Mapped[str] = mapped_column(String(32), nullable=False)
    option_key: Mapped[str] = mapped_column(String(32), nullable=False)
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    deduction_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    deduction_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    reject_trade_in: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class ExchangeQuote(Base):
    __tablename__ = "exchange_quotes"
    __table_args__ = (
        CheckConstraint(
            "status IN ('quoted','applied','inspected_match','revised_pending',"
            "'customer_accepted','customer_rejected','handed_over','expired','cancelled')",
            name="exchange_quotes_status_ck",
        ),
        Index("ix_exchange_quotes_cust", "customer_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    quote_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
    )
    brand: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[str] = mapped_column(String(120), nullable=False)
    storage: Mapped[str] = mapped_column(String(32), nullable=False)
    imei_last4: Mapped[str] = mapped_column(String(4), nullable=False)
    imei_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    answers_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    quoted_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    revised_paise: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    revision_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="quoted")
    checkout_session_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    order_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class ExchangeHandoverReceipt(Base):
    __tablename__ = "exchange_handover_receipts"

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    receipt_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    quote_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("exchange_quotes.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    order_code: Mapped[str] = mapped_column(String(32), nullable=False)
    partner_id: Mapped[str] = mapped_column(String(32), nullable=False)
    reset_checklist_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict
    )
    photo_keys: Mapped[list[Any]] = mapped_column(JSONB, nullable=False, default=list)
    imei_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    signed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
