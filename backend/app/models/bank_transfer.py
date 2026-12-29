from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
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
from app.models.enums import (
    BANK_EXPECTATION_STATUSES,
    BANK_LINE_STATUSES,
    PAYMENT_MATCH_METHODS,
    sql_in,
)


class BankTransferExpectation(Base, UUIDTimestampMixin):
    __tablename__ = "bank_transfer_expectations"
    __table_args__ = (
        CheckConstraint(
            f"status IN ({sql_in(BANK_EXPECTATION_STATUSES)})",
            name="bte_status_ck",
        ),
        CheckConstraint("expected_paise > 0", name="bte_expected_pos"),
        CheckConstraint("received_paise >= 0", name="bte_received_nonneg"),
        Index("ix_bte_status_hold", "status", "hold_expires_at"),
        Index("ix_bte_reference", "reference"),
    )

    order_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("orders.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
    )
    reference: Mapped[str] = mapped_column(String(32), nullable=False)
    expected_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    received_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="awaiting")
    customer_utr: Mapped[str | None] = mapped_column(String(32), nullable=True)
    customer_utr_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    hold_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    shortfall_link_code: Mapped[str | None] = mapped_column(String(32), nullable=True)


class BankStatementImport(Base, UUIDTimestampMixin):
    __tablename__ = "bank_statement_imports"

    import_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    file_key: Mapped[str] = mapped_column(String(255), nullable=False)
    file_sha256: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    profile: Mapped[str] = mapped_column(String(64), nullable=False, default="default")
    uploaded_by: Mapped[str] = mapped_column(String(64), nullable=False)
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    credit_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    auto_matched: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    suggested: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    unmatched: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class BankStatementLine(Base, UUIDTimestampMixin):
    __tablename__ = "bank_statement_lines"
    __table_args__ = (
        CheckConstraint(f"status IN ({sql_in(BANK_LINE_STATUSES)})", name="bsl_status_ck"),
        CheckConstraint("amount_paise > 0", name="bsl_amount_pos"),
        Index(
            "uq_bsl_utr_not_null",
            "utr",
            unique=True,
            postgresql_where=text("utr IS NOT NULL"),
        ),
        Index(
            "uq_bsl_dedupe_no_utr",
            "dedupe_hash",
            unique=True,
            postgresql_where=text("utr IS NULL"),
        ),
        Index("ix_bsl_status_date", "status", "txn_date"),
    )

    import_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("bank_statement_imports.id", ondelete="CASCADE"),
        nullable=False,
    )
    txn_date: Mapped[date] = mapped_column(Date, nullable=False)
    value_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    narration: Mapped[str] = mapped_column(Text, nullable=False)
    utr: Mapped[str | None] = mapped_column(String(32), nullable=True)
    payer_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    dedupe_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    raw: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="unmatched")
    matched_expectation_id: Mapped[UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("bank_transfer_expectations.id", ondelete="SET NULL"),
        nullable=True,
    )


class PaymentMatch(Base):
    """Append-only audit & reconciliation record for matched bank statement lines."""

    __tablename__ = "payment_matches"
    __table_args__ = (
        CheckConstraint(
            f"method IN ({sql_in(PAYMENT_MATCH_METHODS)})",
            name="pm_method_ck",
        ),
        CheckConstraint("amount_paise > 0", name="pm_amount_pos"),
        Index("ix_pm_line", "line_id"),
        Index("ix_pm_expectation", "expectation_id"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    line_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("bank_statement_lines.id", ondelete="RESTRICT"),
        nullable=False,
    )
    expectation_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("bank_transfer_expectations.id", ondelete="RESTRICT"),
        nullable=False,
    )
    method: Mapped[str] = mapped_column(String(24), nullable=False)
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    actor: Mapped[str] = mapped_column(String(64), nullable=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    approved_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="applied"
    )  # applied | pending_approval | rejected
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
