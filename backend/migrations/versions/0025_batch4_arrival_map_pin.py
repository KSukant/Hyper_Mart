"""Batch 4 Part 8: rider arrival handshake, guard pass, address lat/lng map pin.

Revision ID: 0025_batch4_arrival_map_pin
Revises: 0024_batch4_freshness_promise
Create Date: 2026-12-20
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0025_batch4_arrival_map_pin"
down_revision = "0024_batch4_freshness_promise"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("customer_addresses", sa.Column("lat", sa.Float(), nullable=True))
    op.add_column("customer_addresses", sa.Column("lng", sa.Float(), nullable=True))

    op.add_column(
        "delivery_assignments",
        sa.Column("arrived_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("delivery_assignments", sa.Column("arrival_note", sa.String(240), nullable=True))
    op.add_column(
        "delivery_assignments",
        sa.Column("customer_arrival_response", sa.String(64), nullable=True),
    )
    op.add_column(
        "delivery_assignments",
        sa.Column("customer_arrival_note", sa.String(240), nullable=True),
    )
    op.add_column(
        "delivery_assignments",
        sa.Column("guard_pass_token", sa.String(64), nullable=True, unique=True),
    )
    op.add_column(
        "delivery_assignments",
        sa.Column("guard_pass_expires_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("delivery_assignments", "guard_pass_expires_at")
    op.drop_column("delivery_assignments", "guard_pass_token")
    op.drop_column("delivery_assignments", "customer_arrival_note")
    op.drop_column("delivery_assignments", "customer_arrival_response")
    op.drop_column("delivery_assignments", "arrival_note")
    op.drop_column("delivery_assignments", "arrived_at")
    op.drop_column("customer_addresses", "lng")
    op.drop_column("customer_addresses", "lat")
