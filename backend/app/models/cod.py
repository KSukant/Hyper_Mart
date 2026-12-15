from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import COD_COLLECTION_STATUSES, COD_DEPOSIT_STATUSES, RECORD_SOURCES, sql_in


class CodCollection(Base, UUIDTimestampMixin):
    __tablename__ = "cod_collections"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="cod_col_source_ck"),
        CheckConstraint(f"status IN ({sql_in(COD_COLLECTION_STATUSES)})", name="cod_col_status_ck"),
        CheckConstraint("expected_paise >= 0", name="cod_col_expected_nonneg"),
        CheckConstraint("collected_paise >= 0", name="cod_col_collected_nonneg"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("orders.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    partner_id: Mapped[str] = mapped_column(String(32), nullable=False)
    expected_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    collected_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    difference_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="recorded")
    collected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class CodDeposit(Base, UUIDTimestampMixin):
    __tablename__ = "cod_deposits"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="cod_dep_source_ck"),
        CheckConstraint(f"status IN ({sql_in(COD_DEPOSIT_STATUSES)})", name="cod_dep_status_ck"),
        CheckConstraint("amount_paise >= 0", name="cod_dep_amount_nonneg"),
    )

    deposit_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    partner_id: Mapped[str] = mapped_column(String(32), nullable=False)
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    reference: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="submitted")
    mismatch_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    mismatch_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    verified_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CodDepositOrder(Base, UUIDTimestampMixin):
    __tablename__ = "cod_deposit_orders"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="cod_dep_ord_source_ck"),
        UniqueConstraint("deposit_id", "order_id", name="uq_cod_deposit_order"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    deposit_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("cod_deposits.id", ondelete="RESTRICT"), nullable=False
    )
    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
