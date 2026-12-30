"""Add preferred slot fields on carts for beauty delivery slot handoff.

Revision ID: 0051_beauty_real_part3
Revises: 0050_beauty_real_sample_credits
Create Date: 2026-12-30
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0051_beauty_real_part3"
down_revision = "0050_beauty_real_sample_credits"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("carts", sa.Column("preferred_slot_code", sa.String(16), nullable=True))
    op.add_column("carts", sa.Column("preferred_slot_date", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("carts", "preferred_slot_date")
    op.drop_column("carts", "preferred_slot_code")
