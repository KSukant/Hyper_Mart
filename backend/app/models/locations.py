from datetime import date, time

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Time,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import DISTANCE_BANDS, sql_in


class City(Base, UUIDTimestampMixin):
    __tablename__ = "cities"

    code: Mapped[str] = mapped_column(String(16), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    state: Mapped[str] = mapped_column(String(80), nullable=False)
    state_code: Mapped[str] = mapped_column(String(8), nullable=False)
    languages: Mapped[list[str]] = mapped_column(ARRAY(String(16)), nullable=False, default=list)
    launched: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class Warehouse(Base, UUIDTimestampMixin):
    __tablename__ = "warehouses"

    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    business_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    city_code: Mapped[str] = mapped_column(
        String(16), ForeignKey("cities.code", ondelete="RESTRICT"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(180), nullable=False)
    city_label: Mapped[str] = mapped_column(String(120), nullable=False)
    gstin: Mapped[str] = mapped_column(String(32), nullable=False, default="DEMO-GSTIN-HYPERMART")
    same_day_cutoff: Mapped[time] = mapped_column(Time, nullable=False, default=time(14, 0))
    docks: Mapped[int] = mapped_column(Integer, nullable=False, default=8)
    total_aisles: Mapped[int] = mapped_column(Integer, nullable=False, default=24)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class Pincode(Base, UUIDTimestampMixin):
    __tablename__ = "pincodes"
    __table_args__ = (
        CheckConstraint(f"distance_band IN ({sql_in(DISTANCE_BANDS)})", name="pincodes_band_ck"),
        Index("ix_pincodes_wh_serviceable", "warehouse_code", "serviceable"),
    )

    pincode: Mapped[str] = mapped_column(String(12), unique=True, nullable=False)
    area: Mapped[str] = mapped_column(String(120), nullable=False)
    city_code: Mapped[str | None] = mapped_column(
        String(16), ForeignKey("cities.code", ondelete="RESTRICT"), nullable=True
    )
    warehouse_code: Mapped[str | None] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="RESTRICT"), nullable=True
    )
    serviceable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    distance_band: Mapped[str] = mapped_column(String(4), nullable=False, default="A")
    same_day_fresh: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    cod_eligible: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    cod_blocked_reason: Mapped[str | None] = mapped_column(Text, nullable=True)


class DeliverySlot(Base, UUIDTimestampMixin):
    __tablename__ = "delivery_slots"

    slot_code: Mapped[str] = mapped_column(String(16), unique=True, nullable=False)
    label: Mapped[str] = mapped_column(String(64), nullable=False)
    from_time: Mapped[time] = mapped_column(Time, nullable=False)
    to_time: Mapped[time] = mapped_column(Time, nullable=False)
    same_day_allowed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    allowed_handling: Mapped[list[str]] = mapped_column(
        ARRAY(String(32)), nullable=False, default=list
    )
    capacity_per_warehouse: Mapped[int] = mapped_column(Integer, nullable=False, default=200)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    slot_type: Mapped[str] = mapped_column(String(32), nullable=False, default="standard")
    vehicle_type: Mapped[str] = mapped_column(String(16), nullable=False, default="bike")


class DeliveryHoliday(Base, UUIDTimestampMixin):
    __tablename__ = "delivery_holidays"
    __table_args__ = (
        UniqueConstraint("holiday_date", "warehouse_code", name="uq_delivery_holidays_date_wh"),
    )

    holiday_date: Mapped[date] = mapped_column(Date, nullable=False)
    warehouse_code: Mapped[str | None] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="CASCADE"), nullable=True
    )
    reason: Mapped[str] = mapped_column(Text, nullable=False, default="Holiday")


class SlotBooking(Base, UUIDTimestampMixin):
    __tablename__ = "slot_bookings"
    __table_args__ = (
        UniqueConstraint("warehouse_code", "slot_date", "slot_code", name="uq_slot_bookings_key"),
        CheckConstraint("booked_count >= 0", name="slot_bookings_nonneg"),
    )

    warehouse_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="CASCADE"), nullable=False
    )
    slot_date: Mapped[date] = mapped_column(Date, nullable=False)
    slot_code: Mapped[str] = mapped_column(
        String(16), ForeignKey("delivery_slots.slot_code", ondelete="CASCADE"), nullable=False
    )
    booked_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
