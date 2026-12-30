"""Food Real Part 3: line options on cart_items/order_items and cart substitution_default.

Revision ID: 0059_food_real_options
Revises: 0058_food_real_expiry
Create Date: 2026-12-30
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0059_food_real_options"
down_revision = "0058_food_real_expiry"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("carts", sa.Column("substitution_default", sa.String(32), nullable=True))

    op.add_column("cart_items", sa.Column("ripeness", sa.String(24), nullable=True))
    op.add_column("cart_items", sa.Column("substitution", sa.String(32), nullable=True))
    op.add_column(
        "cart_items",
        sa.Column(
            "options_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "cart_items",
        sa.Column("options_key", sa.String(128), nullable=False, server_default="A::"),
    )
    op.execute("UPDATE cart_items SET options_key = COALESCE(grade, 'A') || '::'")
    op.drop_constraint("uq_cart_items_sku_grade", "cart_items", type_="unique")
    op.create_unique_constraint(
        "uq_cart_items_sku_options", "cart_items", ["cart_id", "sku_id", "options_key"]
    )

    op.add_column("order_items", sa.Column("grade", sa.String(8), nullable=True))
    op.add_column("order_items", sa.Column("ripeness", sa.String(24), nullable=True))
    op.add_column("order_items", sa.Column("price_per_kg_paise", sa.Integer(), nullable=True))
    op.add_column(
        "order_items",
        sa.Column("options_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("order_items", "options_json")
    op.drop_column("order_items", "price_per_kg_paise")
    op.drop_column("order_items", "ripeness")
    op.drop_column("order_items", "grade")

    op.drop_constraint("uq_cart_items_sku_options", "cart_items", type_="unique")
    op.create_unique_constraint(
        "uq_cart_items_sku_grade", "cart_items", ["cart_id", "sku_id", "grade"]
    )
    op.drop_column("cart_items", "options_key")
    op.drop_column("cart_items", "options_json")
    op.drop_column("cart_items", "substitution")
    op.drop_column("cart_items", "ripeness")
    op.drop_column("carts", "substitution_default")
