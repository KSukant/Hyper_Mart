from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import (
    PACKAGE_TYPES,
    PACKING_TASK_STATUSES,
    PICKING_TASK_STATUSES,
    QC_TASK_STATUSES,
    RECORD_SOURCES,
    sql_in,
)


class PickingTask(Base, UUIDTimestampMixin):
    __tablename__ = "picking_tasks"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="pick_tasks_source_ck"),
        CheckConstraint(
            f"status IN ({sql_in(PICKING_TASK_STATUSES)})", name="pick_tasks_status_ck"
        ),
        Index("ix_picking_tasks_assignee_status", "assigned_to", "status"),
        Index(
            "uq_picking_tasks_one_open_per_order",
            "order_id",
            unique=True,
            postgresql_where=text("status IN ('unassigned', 'assigned', 'in_progress')"),
        ),
    )

    task_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    warehouse_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="RESTRICT"), nullable=False
    )
    assigned_to: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="unassigned")
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class PickingLine(Base, UUIDTimestampMixin):
    __tablename__ = "picking_lines"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="pick_lines_source_ck"),
        CheckConstraint("required_qty > 0", name="pick_lines_req_pos"),
        CheckConstraint("picked_qty >= 0", name="pick_lines_picked_nonneg"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    picking_task_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("picking_tasks.id", ondelete="RESTRICT"), nullable=False
    )
    order_item_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("order_items.id", ondelete="RESTRICT"), nullable=False
    )
    bin_code: Mapped[str] = mapped_column(String(32), nullable=False)
    required_qty: Mapped[int] = mapped_column(Integer, nullable=False)
    picked_qty: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    short_qty: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    short_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    actual_weight_grams: Mapped[int | None] = mapped_column(Integer, nullable=True)


class PackingTask(Base, UUIDTimestampMixin):
    __tablename__ = "packing_tasks"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="pack_tasks_source_ck"),
        CheckConstraint(
            f"status IN ({sql_in(PACKING_TASK_STATUSES)})", name="pack_tasks_status_ck"
        ),
        Index("ix_packing_tasks_assignee_status", "assigned_to", "status"),
    )

    task_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    warehouse_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="RESTRICT"), nullable=False
    )
    assigned_to: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    send_back_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class Package(Base, UUIDTimestampMixin):
    __tablename__ = "packages"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="packages_source_ck"),
        CheckConstraint(f"packaging_type IN ({sql_in(PACKAGE_TYPES)})", name="packages_type_ck"),
        CheckConstraint("weight_kg >= 0", name="packages_weight_nonneg"),
    )

    package_code: Mapped[str] = mapped_column(String(48), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    sequence: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    packaging_type: Mapped[str] = mapped_column(String(32), nullable=False)
    weight_kg: Mapped[float] = mapped_column(Numeric(8, 3), nullable=False, default=0)
    checklist_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list
    )
    label_printed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    label_printed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    sealed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    sealed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PackageItem(Base, UUIDTimestampMixin):
    __tablename__ = "package_items"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="package_items_source_ck"),
        CheckConstraint("qty > 0", name="package_items_qty_pos"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    package_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("packages.id", ondelete="RESTRICT"), nullable=False
    )
    order_item_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("order_items.id", ondelete="RESTRICT"), nullable=False
    )
    qty: Mapped[int] = mapped_column(Integer, nullable=False, default=1)


class QcInspection(Base, UUIDTimestampMixin):
    __tablename__ = "qc_inspections"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="qc_insp_source_ck"),
        CheckConstraint(f"status IN ({sql_in(QC_TASK_STATUSES)})", name="qc_insp_status_ck"),
        Index("ix_qc_inspections_assignee_status", "assigned_to", "status"),
    )

    qc_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    warehouse_code: Mapped[str] = mapped_column(
        String(32), ForeignKey("warehouses.code", ondelete="RESTRICT"), nullable=False
    )
    assigned_to: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    checklist_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list
    )
    serials_verified: Mapped[list[str]] = mapped_column(
        ARRAY(String(64)), nullable=False, default=list
    )
    failure_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_by: Mapped[str | None] = mapped_column(String(64), nullable=True)


class QcResult(Base, UUIDTimestampMixin):
    __tablename__ = "qc_results"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="qc_results_source_ck"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    qc_inspection_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("qc_inspections.id", ondelete="RESTRICT"), nullable=False
    )
    check_key: Mapped[str] = mapped_column(String(64), nullable=False)
    passed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)


class ZoneTravelTime(Base):
    __tablename__ = "zone_travel_times"

    pincode: Mapped[str] = mapped_column(String(10), primary_key=True)
    travel_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=20)
    van_travel_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    updated_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class DispatchBay(Base):
    __tablename__ = "dispatch_bays"

    code: Mapped[str] = mapped_column(String(16), primary_key=True)
    label: Mapped[str] = mapped_column(String(64), nullable=False)
    rules_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class PackingChecklistTemplate(Base):
    __tablename__ = "packing_checklist_templates"

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    profile: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    items_json: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    updated_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class PackageChecklistResult(Base):
    __tablename__ = "package_checklist_results"
    __table_args__ = (Index("ix_pkg_checklist_results_pkg", "package_id"),)

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    package_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("packages.id", ondelete="RESTRICT"), nullable=False
    )
    template_profile: Mapped[str] = mapped_column(String(32), nullable=False)
    template_version: Mapped[int] = mapped_column(Integer, nullable=False)
    checked_items: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    packer_id: Mapped[str] = mapped_column(String(64), nullable=False)
    completed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
