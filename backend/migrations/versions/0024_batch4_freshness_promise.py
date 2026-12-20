"""Batch 4 Part 7: freshness promise fields on order_items.

Revision ID: 0024_batch4_freshness_promise
Revises: 0023_batch4_routines
Create Date: 2026-12-20
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0024_batch4_freshness_promise"
down_revision = "0023_batch4_routines"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("order_items", sa.Column("grade_photo_key", sa.Text(), nullable=True))
    op.add_column("order_items", sa.Column("packed_grade", sa.String(8), nullable=True))
    op.add_column("order_items", sa.Column("packed_ripeness", sa.String(32), nullable=True))
    op.add_column("order_items", sa.Column("packed_at", sa.DateTime(timezone=True), nullable=True))
    op.create_check_constraint(
        "ck_order_items_packed_grade_ck",
        "order_items",
        "packed_grade IS NULL OR packed_grade IN ('A', 'B', 'C')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_order_items_packed_grade_ck", "order_items", type_="check")
    op.drop_column("order_items", "packed_at")
    op.drop_column("order_items", "packed_ripeness")
    op.drop_column("order_items", "packed_grade")
    op.drop_column("order_items", "grade_photo_key")
