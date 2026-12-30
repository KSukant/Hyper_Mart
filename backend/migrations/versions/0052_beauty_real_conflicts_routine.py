"""Add active_conflicts table for beauty routine clash rules.

Revision ID: 0052_beauty_real_conflicts_routine
Revises: 0051_beauty_real_part3
Create Date: 2026-12-30
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID as PG_UUID

revision = "0052_beauty_real_conflicts"
down_revision = "0051_beauty_real_part3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "active_conflicts",
        sa.Column(
            "id",
            PG_UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("active_a", sa.String(48), nullable=False),
        sa.Column("active_b", sa.String(48), nullable=False),
        sa.Column("severity", sa.String(24), nullable=False, server_default="caution"),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("source", sa.String(64), nullable=False, server_default="general_guidance"),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("active_a", "active_b", name="uq_active_conflicts_pair"),
        sa.CheckConstraint(
            "severity IN ('avoid_together', 'alternate_nights', 'caution')",
            name="active_conflicts_severity_ck",
        ),
    )

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON active_conflicts TO hypermart_app;
            END IF;
        END $$;
        """
    )

    op.execute(
        """
        INSERT INTO active_conflicts (active_a, active_b, severity, note, source)
        VALUES
            ('aha', 'retinol', 'alternate_nights', 'Retinol + AHA can over-exfoliate; use on alternate nights.', 'general_guidance'),
            ('bha', 'retinol', 'alternate_nights', 'Retinol + BHA/Salicylic acid can irritate skin in the same session.', 'general_guidance'),
            ('retinol', 'vitamin_c', 'alternate_nights', 'Retinol + Vitamin C work best split between PM and AM.', 'general_guidance'),
            ('benzoyl_peroxide', 'retinol', 'avoid_together', 'Benzoyl peroxide can deactivate retinol in the same step.', 'general_guidance'),
            ('aha', 'vitamin_c', 'caution', 'Vitamin C + AHA together may sting sensitive skin.', 'general_guidance'),
            ('bha', 'vitamin_c', 'caution', 'Vitamin C + BHA together may cause dryness or flushing.', 'general_guidance')
        ON CONFLICT (active_a, active_b) DO NOTHING;
        """
    )


def downgrade() -> None:
    op.drop_table("active_conflicts")
