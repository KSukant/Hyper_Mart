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
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import PAYMENT_METHODS, PAYMENT_STATUSES, RECORD_SOURCES, sql_in


class Payment(Base, UUIDTimestampMixin):
    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="payments_source_ck"),
        CheckConstraint(f"method IN ({sql_in(PAYMENT_METHODS)})", name="payments_method_ck"),
        CheckConstraint(f"status IN ({sql_in(PAYMENT_STATUSES)})", name="payments_status_ck"),
        CheckConstraint("amount_paise >= 0", name="payments_amount_nonneg"),
        Index("ix_payments_order", "order_id"),
    )

    payment_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    method: Mapped[str] = mapped_column(String(24), nullable=False)
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="initiated")
    gateway_order_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    gateway_payment_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    reference: Mapped[str] = mapped_column(String(120), nullable=False)
    failure_reason: Mapped[str | None] = mapped_column(Text, nullable=True)


class PaymentAttempt(Base, UUIDTimestampMixin):
    __tablename__ = "payment_attempts"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="pay_attempts_source_ck"),
        CheckConstraint("amount_paise >= 0", name="pay_attempts_amount_nonneg"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    payment_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("payments.id", ondelete="RESTRICT"), nullable=False
    )
    attempt_no: Mapped[int] = mapped_column(nullable=False, default=1)
    gateway: Mapped[str] = mapped_column(String(32), nullable=False, default="razorpay")
    gateway_order_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="initiated")
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    gateway_payment_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_description: Mapped[str | None] = mapped_column(Text, nullable=True)


class WebhookEvent(Base, UUIDTimestampMixin):
    __tablename__ = "webhook_events"

    event_id: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    provider: Mapped[str] = mapped_column(String(32), nullable=False, default="razorpay")
    event_type: Mapped[str] = mapped_column(String(80), nullable=False, default="unknown")
    payload_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    result: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    retry_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
