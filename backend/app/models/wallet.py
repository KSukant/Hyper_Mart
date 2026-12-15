from uuid import UUID

from sqlalchemy import BigInteger, CheckConstraint, ForeignKey, Index, String, Text
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDTimestampMixin
from app.models.enums import RECORD_SOURCES, sql_in


class WalletLedger(Base, UUIDTimestampMixin):
    """Append-only closed-loop wallet ledger (UPDATE/DELETE blocked by trigger & role)."""

    __tablename__ = "wallet_ledger"
    __table_args__ = (
        CheckConstraint(f"source IN ({sql_in(RECORD_SOURCES)})", name="wallet_source_ck"),
        CheckConstraint("delta_paise <> 0", name="wallet_delta_nonzero"),
        Index("ix_wallet_ledger_customer", "customer_id", "created_at"),
    )

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="real")
    customer_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False
    )
    delta_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    reference_code: Mapped[str] = mapped_column(String(64), nullable=False)
