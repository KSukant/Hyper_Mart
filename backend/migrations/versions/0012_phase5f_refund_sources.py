"""phase5f_refund_sources

Revision ID: 0012_phase5f_refund_sources
Revises: 0011_phase5c_order_fields
Create Date: 2026-12-16 15:50:00.000000
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0012_phase5f_refund_sources"
down_revision: str | Sequence[str] | None = "0011_phase5c_order_fields"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_constraint("refunds_origin_source_ck", "refunds", type_="check")
    op.create_check_constraint(
        "refunds_origin_source_ck",
        "refunds",
        "refund_source IN ('cancellation', 'return', 'shortage', 'weight_adjustment', 'goodwill', 'complaint', 'late_payment')",
    )


def downgrade() -> None:
    op.drop_constraint("refunds_origin_source_ck", "refunds", type_="check")
    op.execute(
        "UPDATE refunds SET refund_source = 'shortage' "
        "WHERE refund_source IN ('goodwill', 'complaint', 'late_payment')"
    )
    op.create_check_constraint(
        "refunds_origin_source_ck",
        "refunds",
        "refund_source IN ('cancellation', 'return', 'shortage', 'weight_adjustment')",
    )
