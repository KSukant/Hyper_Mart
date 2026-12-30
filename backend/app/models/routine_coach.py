"""Routine Coach models: RoutineStepRule, ActiveIntroPlan, SkinCheckin."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class RoutineStepRule(Base, UUIDTimestampMixin):
    __tablename__ = "routine_step_rules"

    step_key: Mapped[str] = mapped_column(String(48), unique=True, nullable=False)
    label: Mapped[str] = mapped_column(String(80), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=10)
    time_of_day: Mapped[str] = mapped_column(String(16), nullable=False, default="both")
    wait_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    required_after_keys: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    tip_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class ActiveIntroPlan(Base, UUIDTimestampMixin):
    __tablename__ = "active_intro_plans"

    active_key: Mapped[str] = mapped_column(String(48), unique=True, nullable=False)
    label: Mapped[str] = mapped_column(String(80), nullable=False)
    week1_days: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[\"Mon\",\"Thu\"]'::jsonb")
    )
    week2_days: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[\"Mon\",\"Wed\",\"Fri\"]'::jsonb")
    )
    week3_days: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[\"Mon\",\"Wed\",\"Fri\",\"Sun\"]'::jsonb")
    )
    checkin_days: Mapped[int] = mapped_column(Integer, nullable=False, default=14)
    guidance: Mapped[str] = mapped_column(Text, nullable=False, default="")
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class SkinCheckin(Base):
    __tablename__ = "skin_checkins"
    __table_args__ = (
        CheckConstraint(
            "feeling IN ('great','mild_tingle','irritated')",
            name="skin_checkins_feeling_ck",
        ),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid4,
        server_default=text("gen_random_uuid()"),
    )
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
    )
    item_id: Mapped[str] = mapped_column(String(64), nullable=False)
    product_slug: Mapped[str] = mapped_column(String(160), nullable=False)
    feeling: Mapped[str] = mapped_column(String(24), nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    checked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
