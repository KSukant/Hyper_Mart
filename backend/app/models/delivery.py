from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import DELIVERY_ASSIGNMENT_STATUSES, RECORD_SOURCES, sql_in


class DeliveryAssignment(Base, UUIDTimestampMixin):
    __tablename__ = "delivery_assignments"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="del_asgn_source_ck"),
        CheckConstraint(
            f"status IN ({sql_in(DELIVERY_ASSIGNMENT_STATUSES)})", name="del_asgn_status_ck"
        ),
        Index("ix_delivery_assignments_partner_status", "partner_id", "status"),
        Index(
            "uq_delivery_assignments_one_active_per_order",
            "order_id",
            unique=True,
            postgresql_where=text(
                "status IN ('assigned', 'accepted', 'out_for_delivery', 'reattempt_scheduled')"
            ),
        ),
    )

    assignment_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    partner_id: Mapped[str] = mapped_column(String(32), nullable=False)
    package_codes: Mapped[list[str]] = mapped_column(
        ARRAY(String(48)), nullable=False, default=list
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="assigned")
    assigned_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    arrived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    arrival_note: Mapped[str | None] = mapped_column(String(240), nullable=True)
    customer_arrival_response: Mapped[str | None] = mapped_column(String(64), nullable=True)
    customer_arrival_note: Mapped[str | None] = mapped_column(String(240), nullable=True)
    guard_pass_token: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    guard_pass_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    heavy_bonus_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    decline_reason: Mapped[str | None] = mapped_column(String(240), nullable=True)


class DeliveryAttempt(Base, UUIDTimestampMixin):
    __tablename__ = "delivery_attempts"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="del_attempts_source_ck"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    assignment_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("delivery_assignments.id", ondelete="RESTRICT"),
        nullable=False,
    )
    outcome: Mapped[str] = mapped_column(String(32), nullable=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    reason_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    attempted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class ProofOfDelivery(Base, UUIDTimestampMixin):
    __tablename__ = "proof_of_delivery"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="pod_source_ck"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    assignment_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("delivery_assignments.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    partner_id: Mapped[str] = mapped_column(String(32), nullable=False)
    photo_object_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    drop_spot: Mapped[str | None] = mapped_column(Text, nullable=True)
    delivered_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class HandoverLedger(Base, UUIDTimestampMixin):
    __tablename__ = "handover_ledger"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="handover_source_ck"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    package_code: Mapped[str] = mapped_column(String(48), nullable=False)
    from_actor: Mapped[str] = mapped_column(String(64), nullable=False)
    to_actor: Mapped[str] = mapped_column(String(64), nullable=False)
    condition_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    handed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
