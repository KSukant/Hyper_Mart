from datetime import date
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class Cart(Base, UUIDTimestampMixin):
    __tablename__ = "carts"

    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )
    preferred_slot_code: Mapped[str | None] = mapped_column(String(16), nullable=True)
    preferred_slot_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    substitution_default: Mapped[str | None] = mapped_column(String(32), nullable=True)


class CartItem(Base, UUIDTimestampMixin):
    __tablename__ = "cart_items"
    __table_args__ = (
        CheckConstraint("qty > 0", name="cart_items_qty_pos"),
        CheckConstraint("weight_grams IS NULL OR weight_grams > 0", name="cart_items_weight_pos"),
        UniqueConstraint("cart_id", "sku_id", "options_key", name="uq_cart_items_sku_options"),
    )

    cart_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("carts.id", ondelete="CASCADE"), nullable=False
    )
    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="CASCADE"), nullable=False
    )
    qty: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    weight_grams: Mapped[int | None] = mapped_column(Integer, nullable=True)
    grade: Mapped[str] = mapped_column(String(4), nullable=False, default="A")
    ripeness: Mapped[str | None] = mapped_column(String(24), nullable=True)
    substitution: Mapped[str | None] = mapped_column(String(32), nullable=True)
    options_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    options_key: Mapped[str] = mapped_column(
        String(128), nullable=False, default="A::", server_default="A::"
    )
    added_unit_price_paise: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    added_offer_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    compat_ack_other_device: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )


class Wishlist(Base, UUIDTimestampMixin):
    __tablename__ = "wishlists"
    __table_args__ = (UniqueConstraint("customer_id", "product_id", name="uq_wishlists_cust_prod"),)

    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
    )
    product_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
