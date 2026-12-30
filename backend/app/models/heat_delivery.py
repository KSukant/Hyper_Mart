"""Heat-safe delivery models: DailyWeather, ConsentText, DeliveryConsent, DoorRefusal."""

from __future__ import annotations

from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class DailyWeather(Base, UUIDTimestampMixin):
    __tablename__ = "daily_weather"
    __table_args__ = (
        UniqueConstraint("city", "weather_date", name="uq_daily_weather_city_date"),
        CheckConstraint(
            "source IN ('open_meteo','fallback_month','manual')",
            name="daily_weather_source_ck",
        ),
    )

    city: Mapped[str] = mapped_column(String(32), nullable=False, default="coimbatore")
    weather_date: Mapped[date] = mapped_column(Date, nullable=False)
    forecast_max_c: Mapped[float] = mapped_column(Float, nullable=False)
    source: Mapped[str] = mapped_column(String(24), nullable=False, default="open_meteo")
    is_hot_day: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    manual_override: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    override_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    override_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class ConsentText(Base, UUIDTimestampMixin):
    __tablename__ = "consent_texts"
    __table_args__ = (UniqueConstraint("key", "version", name="uq_consent_texts_key_ver"),)

    key: Mapped[str] = mapped_column(String(64), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    body_text: Mapped[str] = mapped_column(Text, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class DeliveryConsent(Base):
    __tablename__ = "delivery_consents"

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=func.gen_random_uuid(),
    )
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False
    )
    consent_key: Mapped[str] = mapped_column(String(64), nullable=False)
    consent_version: Mapped[int] = mapped_column(Integer, nullable=False)
    consent_text_snapshot: Mapped[str] = mapped_column(Text, nullable=False)
    accepted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    drop_spot: Mapped[str | None] = mapped_column(Text, nullable=True)
    accepted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    ip_hash: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class DoorRefusal(Base, UUIDTimestampMixin):
    __tablename__ = "door_refusals"
    __table_args__ = (
        CheckConstraint(
            "resolution IN ('pending','redeliver','refund_requested')",
            name="door_refusals_res_ck",
        ),
    )

    refusal_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    shipment_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("order_shipments.id", ondelete="SET NULL"), nullable=True
    )
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False
    )
    rider_id: Mapped[str] = mapped_column(String(64), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    photo_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolution: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    refund_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
