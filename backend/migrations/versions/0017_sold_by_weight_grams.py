"""sold_by_weight_grams

Revision ID: 0017_sold_by_weight_grams
Revises: 0016_customer_email_otp
Create Date: 2026-12-19 17:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017_sold_by_weight_grams"
down_revision: str | Sequence[str] | None = "0016_customer_email_otp"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("cart_items", sa.Column("weight_grams", sa.Integer(), nullable=True))
    op.create_check_constraint(
        "cart_items_weight_pos",
        "cart_items",
        "weight_grams IS NULL OR weight_grams > 0",
    )

    # Convert existing stock rows for sold_by_weight SKUs from integer kg to grams.
    op.execute(
        sa.text(
            """
            UPDATE stock_levels sl
            SET on_hand = sl.on_hand * 1000,
                reserved = sl.reserved * 1000,
                picked = sl.picked * 1000,
                packed = sl.packed * 1000,
                damaged = sl.damaged * 1000,
                reorder_level = sl.reorder_level * 1000
            FROM skus s
            WHERE sl.sku_id = s.id AND s.sold_by_weight = true
            """
        )
    )
    op.execute(
        sa.text(
            """
            UPDATE stock_batches sb
            SET qty = sb.qty * 1000
            FROM stock_levels sl
            JOIN skus s ON s.id = sl.sku_id
            WHERE sb.stock_level_id = sl.id AND s.sold_by_weight = true
            """
        )
    )
    op.execute(
        sa.text(
            """
            UPDATE stock_reservations sr
            SET qty = sr.qty * 1000
            FROM skus s
            WHERE sr.sku_id = s.id AND s.sold_by_weight = true
            """
        )
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            """
            UPDATE stock_reservations sr
            SET qty = GREATEST(1, sr.qty / 1000)
            FROM skus s
            WHERE sr.sku_id = s.id AND s.sold_by_weight = true
            """
        )
    )
    op.execute(
        sa.text(
            """
            UPDATE stock_batches sb
            SET qty = sb.qty / 1000
            FROM stock_levels sl
            JOIN skus s ON s.id = sl.sku_id
            WHERE sb.stock_level_id = sl.id AND s.sold_by_weight = true
            """
        )
    )
    op.execute(
        sa.text(
            """
            UPDATE stock_levels sl
            SET on_hand = sl.on_hand / 1000,
                reserved = sl.reserved / 1000,
                picked = sl.picked / 1000,
                packed = sl.packed / 1000,
                damaged = sl.damaged / 1000,
                reorder_level = sl.reorder_level / 1000
            FROM skus s
            WHERE sl.sku_id = s.id AND s.sold_by_weight = true
            """
        )
    )
    op.drop_constraint("cart_items_weight_pos", "cart_items", type_="check")
    op.drop_column("cart_items", "weight_grams")
