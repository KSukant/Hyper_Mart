"""0009_cart_item_snapshot

Revision ID: 0009_cart_item_snapshot
Revises: 0008_phase5b_tables
Create Date: 2026-12-16
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0009_cart_item_snapshot"
down_revision: str | Sequence[str] | None = "0008_phase5b_tables"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("cart_items", sa.Column("added_unit_price_paise", sa.BigInteger(), nullable=True))
    op.add_column("cart_items", sa.Column("added_offer_code", sa.String(length=32), nullable=True))


def downgrade() -> None:
    op.drop_column("cart_items", "added_offer_code")
    op.drop_column("cart_items", "added_unit_price_paise")
