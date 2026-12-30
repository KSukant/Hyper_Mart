"""Food Real Part 1: item-level payment adjustment columns + unique (order_item_id, reason) index.

Revision ID: 0057_food_real_adjustments
Revises: 0056_beauty_upgrades_coach
Create Date: 2026-12-30
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0057_food_real_adjustments"
down_revision = "0056_beauty_upgrades_coach"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "order_payment_adjustments",
        sa.Column(
            "order_item_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("order_items.id", ondelete="RESTRICT"),
            nullable=True,
        ),
    )
    op.add_column(
        "order_payment_adjustments",
        sa.Column("reason", sa.String(32), nullable=True),
    )
    op.add_column(
        "order_payment_adjustments",
        sa.Column("qty", sa.Integer(), nullable=True),
    )
    op.add_column(
        "order_payment_adjustments",
        sa.Column("grams", sa.Integer(), nullable=True),
    )
    op.add_column(
        "order_payment_adjustments",
        sa.Column("source_ref", sa.String(64), nullable=True),
    )
    op.add_column(
        "order_payment_adjustments",
        sa.Column("idempotency_key", sa.String(128), nullable=True),
    )
    op.create_check_constraint(
        "opa_item_reason_ck",
        "order_payment_adjustments",
        "reason IS NULL OR reason IN "
        "('oos_removed','substituted','underweight','short_pick','quality_claim','edit_remove')",
    )
    op.create_index(
        "uq_opa_item_reason",
        "order_payment_adjustments",
        ["order_item_id", "reason"],
        unique=True,
        postgresql_where=sa.text("order_item_id IS NOT NULL AND reason IS NOT NULL"),
    )

    op.execute(
        "UPDATE orders SET substitution_pref = 'ask' WHERE substitution_pref = 'substitute_similar'"
    )
    op.execute(
        "UPDATE substitution_requests SET pref = 'ask' WHERE pref = 'substitute_similar'"
    )


def downgrade() -> None:
    op.drop_index("uq_opa_item_reason", table_name="order_payment_adjustments")
    op.drop_constraint("opa_item_reason_ck", "order_payment_adjustments", type_="check")
    for col in (
        "idempotency_key",
        "source_ref",
        "grams",
        "qty",
        "reason",
        "order_item_id",
    ):
        op.drop_column("order_payment_adjustments", col)
