"""Round 2 Part 3: device models, customer fit devices and the accessory compatibility matrix."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin

DEVICE_TYPES = ("phone", "tablet", "laptop", "watch", "earbuds")


class DeviceModel(Base, UUIDTimestampMixin):
    __tablename__ = "device_models"
    __table_args__ = (
        UniqueConstraint("brand", "model", "variant", name="uq_device_models_bmv"),
        CheckConstraint(
            "type IN ('phone','tablet','laptop','watch','earbuds')", name="device_models_type_ck"
        ),
        Index("ix_device_models_brand", "brand"),
        Index("ix_device_models_aliases", "aliases", postgresql_using="gin"),
    )

    device_code: Mapped[str] = mapped_column(String(24), unique=True, nullable=False)
    type: Mapped[str] = mapped_column(String(16), nullable=False)
    brand: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[str] = mapped_column(String(96), nullable=False)
    # Empty string (not NULL) when there is no variant, so the unique key works.
    variant: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    release_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    aliases: Mapped[list[str]] = mapped_column(
        ARRAY(String(64)), nullable=False, default=list, server_default=text("'{}'")
    )
    active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )


class CustomerFitDevice(Base, UUIDTimestampMixin):
    __tablename__ = "customer_fit_devices"
    __table_args__ = (
        UniqueConstraint("customer_id", "device_model_id", name="uq_fit_devices_customer_model"),
        Index(
            "uq_fit_devices_one_primary",
            "customer_id",
            unique=True,
            postgresql_where=text("is_primary"),
        ),
        Index("ix_fit_devices_customer", "customer_id"),
    )

    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
    )
    device_model_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("device_models.id", ondelete="RESTRICT"), nullable=False
    )
    nickname: Mapped[str | None] = mapped_column(String(30), nullable=True)
    is_primary: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class AccessoryCompatibility(Base, UUIDTimestampMixin):
    __tablename__ = "accessory_compatibility"
    __table_args__ = (
        CheckConstraint("status IN ('compatible','not_compatible')", name="acc_compat_status_ck"),
        Index(
            "uq_acc_compat_product",
            "product_id",
            "device_model_id",
            unique=True,
            postgresql_where=text("sku_id IS NULL"),
        ),
        Index(
            "uq_acc_compat_sku",
            "product_id",
            "sku_id",
            "device_model_id",
            unique=True,
            postgresql_where=text("sku_id IS NOT NULL"),
        ),
        Index("ix_acc_compat_device", "device_model_id"),
    )

    product_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    sku_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="CASCADE"), nullable=True
    )
    device_model_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("device_models.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    note: Mapped[str | None] = mapped_column(String(120), nullable=True)
    updated_by: Mapped[str | None] = mapped_column(String(32), nullable=True)


class CompatRequest(Base, UUIDTimestampMixin):
    __tablename__ = "compat_requests"
    __table_args__ = (
        UniqueConstraint(
            "customer_id", "product_id", "device_model_id", name="uq_compat_requests_triple"
        ),
        Index("ix_compat_requests_pair", "product_id", "device_model_id"),
    )

    customer_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=True
    )
    product_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    device_model_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("device_models.id", ondelete="CASCADE"), nullable=False
    )
    notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
