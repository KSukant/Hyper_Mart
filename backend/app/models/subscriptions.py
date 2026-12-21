from __future__ import annotations

from datetime import date, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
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
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class Subscription(Base, UUIDTimestampMixin):
    __tablename__ = "subscriptions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('active','paused','cancelled')",
            name="subscriptions_status_ck",
        ),
        Index("ix_subscriptions_customer_status", "customer_id", "status"),
    )

    subscription_code: Mapped[str] = mapped_column(String(24), unique=True, nullable=False)
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
    )
    address_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("customer_addresses.id", ondelete="RESTRICT"),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancel_reason: Mapped[str | None] = mapped_column(Text, nullable=True)


class SubscriptionItem(Base, UUIDTimestampMixin):
    __tablename__ = "subscription_items"
    __table_args__ = (Index("ix_subscription_items_sub_active", "subscription_id", "active"),)

    subscription_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("subscriptions.id", ondelete="CASCADE"), nullable=False
    )
    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=False
    )
    qty_by_weekday: Mapped[dict[str, int]] = mapped_column(JSONB, nullable=False, default=dict)
    ripeness_pref: Mapped[str | None] = mapped_column(String(32), nullable=True)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class SubscriptionDayOverride(Base):
    __tablename__ = "subscription_day_overrides"
    __table_args__ = (
        CheckConstraint(
            "action IN ('skip_day','skip_item','set_qty','add_once')",
            name="sub_override_action_ck",
        ),
        CheckConstraint("qty >= 0", name="sub_override_qty_nonneg"),
        UniqueConstraint(
            "subscription_id",
            "date",
            "sku_id",
            "action",
            name="uq_sub_override_key",
            postgresql_nulls_not_distinct=True,
        ),
        Index("ix_sub_overrides_sub_date", "subscription_id", "date"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )

    subscription_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("subscriptions.id", ondelete="CASCADE"), nullable=False
    )
    date: Mapped[date] = mapped_column(Date, nullable=False)
    sku_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="CASCADE"), nullable=True
    )
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    qty: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class SubscriptionPause(Base):
    __tablename__ = "subscription_pauses"
    __table_args__ = (
        CheckConstraint(
            "reason IN ('vacation','smart_pause','manual','low_balance')",
            name="sub_pause_reason_ck",
        ),
        CheckConstraint("to_date >= from_date", name="sub_pause_range_ck"),
        Index("ix_sub_pauses_sub_dates", "subscription_id", "from_date", "to_date"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )

    subscription_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("subscriptions.id", ondelete="CASCADE"), nullable=False
    )
    from_date: Mapped[date] = mapped_column(Date, nullable=False)
    to_date: Mapped[date] = mapped_column(Date, nullable=False)
    reason: Mapped[str] = mapped_column(String(24), nullable=False, default="vacation")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class SubscriptionRun(Base):
    """Append-only daily execution log per subscription."""

    __tablename__ = "subscription_runs"
    __table_args__ = (
        CheckConstraint(
            "status IN ('built','skipped_paused','skipped_low_balance','skipped_no_items',"
            "'delivered','partially_delivered','failed')",
            name="sub_runs_status_ck",
        ),
        UniqueConstraint("subscription_id", "date", "status", name="uq_sub_runs_sub_date_status"),
        Index("ix_sub_runs_date", "date", "status"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )

    subscription_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("subscriptions.id", ondelete="CASCADE"), nullable=False
    )
    date: Mapped[date] = mapped_column(Date, nullable=False)
    order_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    basket_value_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    charged_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class WalletTopup(Base, UUIDTimestampMixin):
    __tablename__ = "wallet_topups"
    __table_args__ = (
        CheckConstraint(
            "status IN ('created','pending','successful','failed')",
            name="wallet_topups_status_ck",
        ),
        CheckConstraint("amount_paise > 0", name="wallet_topups_amount_pos"),
        Index("ix_wallet_topups_customer", "customer_id", "created_at"),
    )

    topup_code: Mapped[str] = mapped_column(String(24), unique=True, nullable=False)
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
    )
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="created")
    gateway_order_id: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    gateway_payment_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    meta_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb"), default=dict
    )
