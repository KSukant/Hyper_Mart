"""Batch 4 Part 10: heavy load bonus & partner_earning_entries.

Revision ID: 0027_batch4_heavy_load_earnings
Revises: 0026_batch4_slot_nudge
Create Date: 2026-12-20
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0027_batch4_heavy_load_earnings"
down_revision = "0026_batch4_slot_nudge"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "delivery_assignments",
        sa.Column(
            "heavy_bonus_paise", sa.BigInteger(), nullable=False, server_default=sa.text("0")
        ),
    )
    op.add_column(
        "delivery_assignments",
        sa.Column("decline_reason", sa.String(240), nullable=True),
    )

    op.create_table(
        "partner_earning_entries",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("partner_id", sa.String(32), nullable=False),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("order_code", sa.String(32), nullable=False),
        sa.Column(
            "base_fee_paise", sa.BigInteger(), nullable=False, server_default=sa.text("4000")
        ),
        sa.Column(
            "heavy_bonus_paise", sa.BigInteger(), nullable=False, server_default=sa.text("0")
        ),
        sa.Column("total_paise", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'credited'")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.UniqueConstraint("partner_id", "order_id", name="uq_partner_earning_partner_order"),
    )
    op.create_index("ix_partner_earnings_partner", "partner_earning_entries", ["partner_id"])

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE
                    ON TABLE partner_earning_entries
                    TO hypermart_app;
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_index("ix_partner_earnings_partner", table_name="partner_earning_entries")
    op.drop_table("partner_earning_entries")
    op.drop_column("delivery_assignments", "decline_reason")
    op.drop_column("delivery_assignments", "heavy_bonus_paise")
