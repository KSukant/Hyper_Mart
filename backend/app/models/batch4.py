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
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class CustomerProfile(Base):
    __tablename__ = "customer_profiles"

    customer_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="CASCADE"),
        primary_key=True,
    )
    fit: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    beauty: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    device_use: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class ProductFeedback(Base, UUIDTimestampMixin):
    __tablename__ = "product_feedback"
    __table_args__ = (
        CheckConstraint(
            "domain IN ('food', 'fashion', 'beauty', 'electronics')",
            name="domain_ck",
        ),
        UniqueConstraint("order_item_id", name="uq_product_feedback_order_item_id"),
        Index("ix_product_feedback_product_domain", "product_id", "domain"),
        Index("ix_product_feedback_customer_created", "customer_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    order_item_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("order_items.id", ondelete="CASCADE"),
        nullable=False,
    )
    customer_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="CASCADE"),
        nullable=False,
    )
    product_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("products.id", ondelete="CASCADE"),
        nullable=False,
    )
    sku_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("skus.id", ondelete="CASCADE"),
        nullable=False,
    )
    domain: Mapped[str] = mapped_column(String(24), nullable=False)
    tags: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    snapshot: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    photo_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class Maker(Base, UUIDTimestampMixin):
    __tablename__ = "makers"

    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    slug: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    location: Mapped[str] = mapped_column(String(160), nullable=False)
    city: Mapped[str] = mapped_column(String(80), nullable=False, default="Coimbatore")
    kitchen_type: Mapped[str] = mapped_column(String(40), nullable=False, default="home_kitchen")
    verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    fssai_no: Mapped[str | None] = mapped_column(String(32), nullable=True)
    story: Mapped[str] = mapped_column(Text, nullable=False, default="")
    founded_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    photo_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    certs_json: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class ProductMedia(Base, UUIDTimestampMixin):
    __tablename__ = "product_media"
    __table_args__ = (
        CheckConstraint("kind IN ('image', 'video')", name="kind_ck"),
        Index("ix_product_media_product_sort", "product_id", "sort_order"),
    )

    product_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    object_key: Mapped[str] = mapped_column(Text, nullable=False)
    poster_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    caption: Mapped[str | None] = mapped_column(String(240), nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class ProductQuestion(Base, UUIDTimestampMixin):
    __tablename__ = "product_questions"
    __table_args__ = (Index("ix_product_questions_product", "product_id", "is_public"),)

    product_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    customer_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("customers.id", ondelete="SET NULL"), nullable=True
    )
    question: Mapped[str] = mapped_column(Text, nullable=False)
    answer: Mapped[str | None] = mapped_column(Text, nullable=True)
    answered_by_staff_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_public: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    helpful_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class UseCaseRule(Base, UUIDTimestampMixin):
    __tablename__ = "use_case_rules"

    use_case: Mapped[str] = mapped_column(String(48), unique=True, nullable=False)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    min_ram_gb: Mapped[int | None] = mapped_column(Integer, nullable=True)
    min_battery_hours: Mapped[int | None] = mapped_column(Integer, nullable=True)
    requires_dedicated_gpu: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    min_refresh_hz: Mapped[int | None] = mapped_column(Integer, nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")


class BeautyRoutine(Base):
    __tablename__ = "beauty_routines"

    customer_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="CASCADE"),
        primary_key=True,
    )
    am_steps: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    pm_steps: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    auto_order: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    last_notified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class PartnerEarningEntry(Base, UUIDTimestampMixin):
    __tablename__ = "partner_earning_entries"
    __table_args__ = (
        UniqueConstraint("partner_id", "order_id", name="uq_partner_earning_partner_order"),
        Index("ix_partner_earnings_partner", "partner_id"),
    )

    partner_id: Mapped[str] = mapped_column(String(32), nullable=False)
    order_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    order_code: Mapped[str] = mapped_column(String(32), nullable=False)
    base_fee_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=4000)
    heavy_bonus_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    total_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="credited")
