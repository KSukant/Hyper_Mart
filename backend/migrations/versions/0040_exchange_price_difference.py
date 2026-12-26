"""Size exchange at a different price: price difference on returns, return link on adjustments."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0040_exchange_price_diff"
down_revision = "0039_round2_accessory_fit"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("returns", sa.Column("exchange_diff_paise", sa.BigInteger(), nullable=True))
    op.add_column("returns", sa.Column("exchange_diff_state", sa.String(20), nullable=True))
    op.add_column(
        "order_payment_adjustments",
        sa.Column("return_id", postgresql.UUID(as_uuid=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("order_payment_adjustments", "return_id")
    op.drop_column("returns", "exchange_diff_state")
    op.drop_column("returns", "exchange_diff_paise")
