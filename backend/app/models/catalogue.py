from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import DEPARTMENTS, OFFER_TYPES, sql_in


class ReturnPolicy(Base, UUIDTimestampMixin):
    __tablename__ = "return_policies"
    __table_args__ = (
        CheckConstraint("window_days >= 0", name="return_policies_window_days_nonneg"),
        CheckConstraint("window_hours >= 0", name="return_policies_window_hours_nonneg"),
    )

    policy_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    policy_type: Mapped[str] = mapped_column(String(48), nullable=False)
    window_days: Mapped[int] = mapped_column(Integer, nullable=False)
    window_hours: Mapped[int] = mapped_column(Integer, nullable=False)
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    conditions: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    evidence_required: Mapped[list[str]] = mapped_column(
        ARRAY(String(48)), nullable=False, default=list
    )
    refund_method: Mapped[str] = mapped_column(String(64), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    current_version_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("return_policy_versions.id", ondelete="SET NULL", use_alter=True),
        nullable=True,
    )


class ReturnPolicyVersion(Base, UUIDTimestampMixin):
    """Append-only: a policy's rules never change, a new version is added instead."""

    __tablename__ = "return_policy_versions"
    __table_args__ = (
        UniqueConstraint("policy_id", "version", name="uq_return_policy_versions_pv"),
    )

    version_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    policy_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("return_policies.id", ondelete="RESTRICT"), nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    rules: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    summary_text: Mapped[str] = mapped_column(Text, nullable=False)
    effective_from: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)


class TaxRate(Base, UUIDTimestampMixin):
    __tablename__ = "tax_rates"
    __table_args__ = (CheckConstraint("gst_rate_pct >= 0", name="tax_rates_gst_nonneg"),)

    hsn_code: Mapped[str] = mapped_column(String(24), unique=True, nullable=False)
    gst_rate_pct: Mapped[int] = mapped_column(Integer, nullable=False)
    cgst_pct: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False, default=0)
    sgst_pct: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False, default=0)
    igst_pct: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False, default=0)
    verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class Category(Base, UUIDTimestampMixin):
    __tablename__ = "categories"
    __table_args__ = (
        CheckConstraint(f"department IN ({sql_in(DEPARTMENTS)})", name="categories_dept_ck"),
    )

    category_code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    department: Mapped[str] = mapped_column(String(24), nullable=False)
    parent_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    slug: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    return_policy_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("return_policies.policy_code", ondelete="RESTRICT"), nullable=False
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    icon: Mapped[str] = mapped_column(String(48), nullable=False, default="Package")


class Brand(Base, UUIDTimestampMixin):
    __tablename__ = "brands"

    brand_code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    departments: Mapped[list[str]] = mapped_column(ARRAY(String(24)), nullable=False, default=list)
    authorised_source: Mapped[str] = mapped_column(
        String(64), nullable=False, default="own_sourcing"
    )


class Product(Base, UUIDTimestampMixin):
    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint(f"department IN ({sql_in(DEPARTMENTS)})", name="products_dept_ck"),
        CheckConstraint("gst_rate_pct >= 0", name="products_gst_nonneg"),
        CheckConstraint("max_qty_per_order > 0", name="products_max_qty_pos"),
        Index("ix_products_dept_active", "department", "active"),
        Index("ix_products_regional", "regional_tag", "is_homemade"),
    )

    product_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    slug: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(220), nullable=False)
    department: Mapped[str] = mapped_column(String(24), nullable=False)
    category_code: Mapped[str] = mapped_column(
        String(64), ForeignKey("categories.category_code", ondelete="RESTRICT"), nullable=False
    )
    brand_code: Mapped[str] = mapped_column(
        String(64), ForeignKey("brands.brand_code", ondelete="RESTRICT"), nullable=False
    )
    return_policy_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("return_policies.policy_code", ondelete="RESTRICT"), nullable=False
    )
    hsn_code: Mapped[str] = mapped_column(
        String(24), ForeignKey("tax_rates.hsn_code", ondelete="RESTRICT"), nullable=False
    )
    description: Mapped[str] = mapped_column(Text, nullable=False)
    highlights: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    unit: Mapped[str] = mapped_column(String(48), nullable=False)
    gst_rate_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    handling: Mapped[list[str]] = mapped_column(ARRAY(String(32)), nullable=False, default=list)
    cod_allowed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    subscribable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    requires_serial: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    open_box_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    pack_photo_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    max_qty_per_order: Mapped[int] = mapped_column(Integer, nullable=False, default=10)
    tags: Mapped[list[str]] = mapped_column(ARRAY(String(48)), nullable=False, default=list)
    attrs_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    maker_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("makers.id", ondelete="SET NULL"), nullable=True
    )
    regional_tag: Mapped[str | None] = mapped_column(String(32), nullable=True)
    is_homemade: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    accessory_type: Mapped[str | None] = mapped_column(String(32), nullable=True)


class ProductImage(Base, UUIDTimestampMixin):
    __tablename__ = "product_images"
    __table_args__ = (Index("ix_product_images_product", "product_id", "sort_order"),)

    product_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    src: Mapped[str] = mapped_column(Text, nullable=False)
    alt: Mapped[str] = mapped_column(String(220), nullable=False, default="")
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_primary: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class Sku(Base, UUIDTimestampMixin):
    __tablename__ = "skus"
    __table_args__ = (
        UniqueConstraint("product_id", "variant_key", name="uq_skus_product_variant"),
    )

    sku_code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    sku_key: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    product_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    variant_key: Mapped[str] = mapped_column(String(120), nullable=False, default="default")
    sku_name: Mapped[str] = mapped_column(String(240), nullable=False)
    barcode: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    sold_by_weight: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    estimated_weight_grams: Mapped[int | None] = mapped_column(Integer, nullable=True)
    serial_tracked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    attrs_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class Price(Base, UUIDTimestampMixin):
    __tablename__ = "prices"
    __table_args__ = (
        CheckConstraint("price_paise >= 0", name="prices_price_nonneg"),
        CheckConstraint("mrp_paise >= price_paise", name="prices_mrp_gte_price"),
        CheckConstraint(
            "member_price_paise IS NULL OR member_price_paise >= 0",
            name="prices_member_nonneg",
        ),
        UniqueConstraint("sku_id", "city_code", "effective_from", name="uq_prices_sku_city_eff"),
    )

    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="CASCADE"), nullable=False
    )
    city_code: Mapped[str] = mapped_column(
        String(16), ForeignKey("cities.code", ondelete="RESTRICT"), nullable=False
    )
    price_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    mrp_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    member_price_paise: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    effective_from: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    effective_to: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Offer(Base, UUIDTimestampMixin):
    __tablename__ = "offers"
    __table_args__ = (
        CheckConstraint(f"offer_type IN ({sql_in(OFFER_TYPES)})", name="offers_type_ck"),
        CheckConstraint("discount_pct >= 0 AND discount_pct <= 90", name="offers_discount_pct_ck"),
        CheckConstraint(
            "member_extra_pct >= 0 AND member_extra_pct <= 90", name="offers_member_pct_ck"
        ),
        Index("ix_offers_window", "starts_at", "ends_at"),
    )

    offer_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    product_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("products.product_code", ondelete="RESTRICT"), nullable=False
    )
    city_codes: Mapped[list[str]] = mapped_column(ARRAY(String(16)), nullable=False, default=list)
    offer_type: Mapped[str] = mapped_column(String(16), nullable=False)
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    discount_pct: Mapped[int] = mapped_column(Integer, nullable=False)
    member_extra_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    stock_limit: Mapped[int | None] = mapped_column(Integer, nullable=True)
    claimed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    deal_stock_cap: Mapped[int | None] = mapped_column(Integer, nullable=True)
    deal_claimed: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    per_customer_limit: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    stackable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class PriceApprovalRequest(Base, UUIDTimestampMixin):
    __tablename__ = "price_approval_requests"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'approved', 'rejected')",
            name="price_approval_status_ck",
        ),
        CheckConstraint("requested_price_paise >= 0", name="price_approval_req_price_nonneg"),
        Index("ix_price_approval_status_created", "status", "created_at"),
    )

    request_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="CASCADE"), nullable=False
    )
    sku_code: Mapped[str] = mapped_column(String(64), nullable=False)
    city_code: Mapped[str] = mapped_column(String(16), nullable=False)
    current_price_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    requested_price_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    requested_mrp_paise: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    requested_member_price_paise: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    pct_change: Mapped[float] = mapped_column(Numeric(8, 2), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    requested_by: Mapped[str] = mapped_column(String(64), nullable=False)
    decided_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    decision_note: Mapped[str | None] = mapped_column(Text, nullable=True)
