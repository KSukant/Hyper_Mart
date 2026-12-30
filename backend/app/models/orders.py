from datetime import date, datetime
from typing import Any
from uuid import UUID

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
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import (
    DEPARTMENTS,
    ORDER_ITEM_STATUSES,
    ORDER_SOURCES,
    ORDER_STATUSES,
    PAYMENT_METHODS,
    PAYMENT_STATUSES,
    RECORD_SOURCES,
    sql_in,
)


class Order(Base, UUIDTimestampMixin):
    __tablename__ = "orders"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(ORDER_SOURCES)})", name="orders_source_ck"),
        CheckConstraint(f"status IN ({sql_in(ORDER_STATUSES)})", name="orders_status_ck"),
        CheckConstraint(
            f"payment_method IN ({sql_in(PAYMENT_METHODS)})", name="orders_pay_method_ck"
        ),
        CheckConstraint(
            f"payment_status IN ({sql_in(PAYMENT_STATUSES)})", name="orders_pay_status_ck"
        ),
        CheckConstraint("items_total_paise >= 0", name="orders_items_total_nonneg"),
        CheckConstraint("delivery_fee_paise >= 0", name="orders_delivery_fee_nonneg"),
        CheckConstraint("cold_chain_fee_paise >= 0", name="orders_cold_fee_nonneg"),
        CheckConstraint("heavy_fee_paise >= 0", name="orders_heavy_fee_nonneg"),
        CheckConstraint("cod_fee_paise >= 0", name="orders_cod_fee_nonneg"),
        CheckConstraint("discount_paise >= 0", name="orders_discount_nonneg"),
        CheckConstraint("gst_included_paise >= 0", name="orders_gst_nonneg"),
        CheckConstraint("payable_paise >= 0", name="orders_payable_nonneg"),
        CheckConstraint("final_payable_paise >= 0", name="orders_final_payable_nonneg"),
        Index("ix_orders_customer_created", "customer_id", "created_at"),
        Index("ix_orders_status_created", "status", "created_at"),
        Index("ix_orders_warehouse_status", "warehouse_code", "status"),
        Index("ix_orders_created_by_staff", "created_by_staff_id", "created_at"),
    )

    order_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    scenario_key: Mapped[str | None] = mapped_column(String(16), nullable=True)
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False
    )
    customer_name: Mapped[str] = mapped_column(String(160), nullable=False)  # PII
    customer_phone: Mapped[str] = mapped_column(String(32), nullable=False)  # PII
    address_snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)  # PII
    city_code: Mapped[str] = mapped_column(
        String(16), ForeignKey("cities.code", ondelete="RESTRICT"), nullable=False
    )
    warehouse_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="RESTRICT"), nullable=False
    )
    slot_date: Mapped[date] = mapped_column(Date, nullable=False)
    slot_code: Mapped[str] = mapped_column(
        String(16), ForeignKey("delivery_slots.slot_code", ondelete="RESTRICT"), nullable=False
    )
    payment_method: Mapped[str] = mapped_column(String(24), nullable=False)
    payment_status: Mapped[str] = mapped_column(String(24), nullable=False, default="initiated")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="placed")
    items_total_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    delivery_fee_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    cold_chain_fee_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    heavy_fee_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    cod_fee_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    discount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    gst_included_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    payable_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    final_payable_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    assigned_picker_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    assigned_packer_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    assigned_qc_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    assigned_partner_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    cancellation_json: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    gift_json: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    cod_confirm_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    cod_confirmed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    cod_confirm_deadline: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    advance_paid_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    cod_due_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    installation_slot: Mapped[str | None] = mapped_column(String(64), nullable=True)
    return_rules_ack_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    return_rules_ack_lines: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    substitution_pref: Mapped[str] = mapped_column(
        String(24), nullable=False, default="cancel_item"
    )
    credit_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    invoice_no: Mapped[str | None] = mapped_column(String(48), unique=True, nullable=True)
    invoice_fy: Mapped[str | None] = mapped_column(String(12), nullable=True)
    invoice_json: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    notes: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    slot_confirmation: Mapped[str | None] = mapped_column(String(24), nullable=True)
    slot_nudge_sent_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_by_staff_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("staff.id", ondelete="SET NULL"), nullable=True
    )
    phone_confirmed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    phone_confirm_method: Mapped[str | None] = mapped_column(String(16), nullable=True)
    verbal_notes: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    slot_confirmed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reservation_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    buyer_gstin: Mapped[str | None] = mapped_column(String(15), nullable=True)
    buyer_legal_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    buyer_billing_address: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    drop_preference: Mapped[str] = mapped_column(String(24), nullable=False, default="hand_to_me")
    drop_spot: Mapped[str | None] = mapped_column(Text, nullable=True)
    heat_sensitive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    heat_pouch_applied: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    heat_box_opened_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    invoice_type: Mapped[str] = mapped_column(String(8), nullable=False, default="b2c")
    quote_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("b2b_quotes.id", ondelete="SET NULL"), nullable=True
    )


class OrderItem(Base, UUIDTimestampMixin):
    __tablename__ = "order_items"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="order_items_source_ck"),
        CheckConstraint(f"department IN ({sql_in(DEPARTMENTS)})", name="order_items_dept_ck"),
        CheckConstraint(
            f"item_status IN ({sql_in(ORDER_ITEM_STATUSES)})", name="order_items_status_ck"
        ),
        CheckConstraint("qty_ordered > 0", name="order_items_qty_pos"),
        CheckConstraint("unit_price_paise >= 0", name="order_items_unit_price_nonneg"),
        CheckConstraint("line_total_paise >= 0", name="order_items_line_total_nonneg"),
        CheckConstraint("picked_qty >= 0", name="order_items_picked_nonneg"),
        CheckConstraint("short_qty >= 0", name="order_items_short_nonneg"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    line_code: Mapped[str] = mapped_column(String(48), unique=True, nullable=False)
    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=False
    )
    department: Mapped[str] = mapped_column(String(24), nullable=False)
    name: Mapped[str] = mapped_column(String(240), nullable=False)
    bin_code: Mapped[str] = mapped_column(String(32), nullable=False)
    batch_no: Mapped[str | None] = mapped_column(String(64), nullable=True)
    return_policy_code: Mapped[str] = mapped_column(String(32), nullable=False)
    return_policy_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    return_policy_version_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("return_policy_versions.id", ondelete="SET NULL"),
        nullable=True,
    )
    return_policy_snapshot: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    compat_result: Mapped[str | None] = mapped_column(String(16), nullable=True)
    compat_device_model_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("device_models.id", ondelete="SET NULL"), nullable=True
    )
    compat_ack_other_device: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    qty_ordered: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_price_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    line_total_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sold_by_weight: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    estimated_weight_grams: Mapped[int | None] = mapped_column(Integer, nullable=True)
    actual_weight_grams: Mapped[int | None] = mapped_column(Integer, nullable=True)
    weight_override_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    serial_tracked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    serial_numbers: Mapped[list[str]] = mapped_column(
        ARRAY(String(64)), nullable=False, default=list
    )
    picked_qty: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    short_qty: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    short_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    scanned_at_pick: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    scanned_at_pack_qty: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    item_status: Mapped[str] = mapped_column(String(24), nullable=False, default="normal")
    grade_photo_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    grade: Mapped[str | None] = mapped_column(String(8), nullable=True)
    ripeness: Mapped[str | None] = mapped_column(String(24), nullable=True)
    price_per_kg_paise: Mapped[int | None] = mapped_column(Integer, nullable=True)
    options_json: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    packed_grade: Mapped[str | None] = mapped_column(String(8), nullable=True)
    packed_ripeness: Mapped[str | None] = mapped_column(String(32), nullable=True)
    packed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    open_box_status: Mapped[str | None] = mapped_column(String(24), nullable=True)
    substitution_pref: Mapped[str | None] = mapped_column(String(24), nullable=True)


class OrderStatusHistory(Base, UUIDTimestampMixin):
    """Append-only order transition log (UPDATE/DELETE blocked by trigger & role)."""

    __tablename__ = "order_status_history"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="osh_source_ck"),
        Index("ix_order_status_history_order_at", "order_id", "at"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    from_status: Mapped[str] = mapped_column(String(32), nullable=False)
    to_status: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)
    actor_role: Mapped[str] = mapped_column(String(32), nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class DeliveryCode(Base, UUIDTimestampMixin):
    __tablename__ = "delivery_codes"
    __table_args__ = (
        CheckConstraint("attempts >= 0 AND attempts <= 5", name="delivery_codes_attempts_ck"),
    )

    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("orders.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    code_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    code_enc: Mapped[str] = mapped_column(Text, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class OrderShareLink(Base, UUIDTimestampMixin):
    """Public tracking share link for an order (no PII exposed)."""

    __tablename__ = "order_share_links"
    __table_args__ = (Index("ix_order_share_links_order_active", "order_id", "revoked_at"),)

    token: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="CASCADE"), nullable=False
    )
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    view_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
