"""Batch 4 Part 4: use_case_rules for electronics fit evaluation.

Revision ID: 0022_batch4_use_case_rules
Revises: 0021_batch4_media_makers_qa
Create Date: 2026-12-20
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0022_batch4_use_case_rules"
down_revision = "0021_batch4_media_makers_qa"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "use_case_rules",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("use_case", sa.String(48), nullable=False, unique=True),
        sa.Column("label", sa.String(120), nullable=False),
        sa.Column("min_ram_gb", sa.Integer(), nullable=True),
        sa.Column("min_battery_hours", sa.Integer(), nullable=True),
        sa.Column(
            "requires_dedicated_gpu",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column("min_refresh_hz", sa.Integer(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=False, server_default=sa.text("''")),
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
    )

    op.execute(
        """
        INSERT INTO use_case_rules (use_case, label, min_ram_gb, min_battery_hours, requires_dedicated_gpu, min_refresh_hz, notes)
        VALUES
            ('study', 'Study & Notes', 8, 8, false, NULL, 'Good battery and 8GB+ RAM for lectures and browsing'),
            ('office', 'Office & Multitasking', 8, 7, false, NULL, 'Reliable multitasking and full-day work battery'),
            ('gaming', 'Gaming', 16, 4, true, 120, 'Dedicated GPU and 120Hz+ display recommended'),
            ('editing', 'Photo & Video Editing', 16, 6, true, NULL, '16GB+ RAM and dedicated graphics for smooth timelines'),
            ('streaming', 'Streaming & Entertainment', 4, 8, false, NULL, 'Long battery and crisp display for media'),
            ('calls', 'Video Calls & Meetings', 8, 6, false, NULL, 'Clear webcam/mic and steady all-day battery')
        ON CONFLICT (use_case) DO NOTHING;
        """
    )

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE
                    ON TABLE use_case_rules
                    TO hypermart_app;
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_table("use_case_rules")
