from __future__ import annotations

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
    String,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin


class RefurbUnit(Base, UUIDTimestampMixin):
    __tablename__ = "refurb_units"
    __table_args__ = (
        CheckConstraint("grade IN ('A', 'B', 'C')", name="refurb_grade_ck"),
        CheckConstraint("source_type IN ('exchange', 'return', 'open_box')", name="refurb_src_ck"),
        CheckConstraint(
            "status IN ('intake', 'inspecting', 'ready', 'reserved', 'sold', 'scrapped')",
            name="refurb_status_ck",
        ),
        CheckConstraint("price_paise >= 0", name="refurb_price_nonneg"),
        Index("ix_refurb_units_status_grade", "status", "grade"),
    )

    unit_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    product_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    sku_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("skus.id", ondelete="RESTRICT"), nullable=False
    )
    serial_number: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    imei: Mapped[str | None] = mapped_column(String(32), nullable=True)
    source_type: Mapped[str] = mapped_column(String(24), nullable=False, default="exchange")
    source_order_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    source_exchange_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    grade: Mapped[str] = mapped_column(String(4), nullable=False, default="A")
    grade_notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    inspection_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list
    )
    inspection_passed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    inspected_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    inspected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    price_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="intake")
    warranty_months: Mapped[int] = mapped_column(Integer, nullable=False, default=4)
    warranty_record_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    order_id: Mapped[UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    sold_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class RegionalTag(Base):
    __tablename__ = "regional_tags"

    code: Mapped[str] = mapped_column(String(32), primary_key=True)
    label: Mapped[str] = mapped_column(String(80), nullable=False)
    region: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class SearchSynonym(Base):
    __tablename__ = "search_synonyms"

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    term: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    synonyms: Mapped[list[str]] = mapped_column(ARRAY(String(80)), nullable=False, default=list)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
