"""Batch 4 Part 9: smart slot nudge & confirmation columns on orders.

Revision ID: 0026_batch4_slot_nudge
Revises: 0025_batch4_arrival_map_pin
Create Date: 2026-12-20
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0026_batch4_slot_nudge"
down_revision = "0025_batch4_arrival_map_pin"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("orders", sa.Column("slot_confirmation", sa.String(24), nullable=True))
    op.add_column(
        "orders", sa.Column("slot_nudge_sent_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column(
        "orders", sa.Column("slot_confirmed_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("orders", "slot_confirmed_at")
    op.drop_column("orders", "slot_nudge_sent_at")
    op.drop_column("orders", "slot_confirmation")
