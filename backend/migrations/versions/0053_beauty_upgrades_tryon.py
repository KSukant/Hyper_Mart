"""Virtual try-on settings.

Revision ID: 0053_beauty_upgrades_tryon
Revises: 0052_beauty_real_conflicts
Create Date: 2026-12-30
"""

from __future__ import annotations

import json

import sqlalchemy as sa
from alembic import op

revision = "0053_beauty_upgrades_tryon"
down_revision = "0052_beauty_real_conflicts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    settings = [
        ("tryon.enabled", "bool", True),
        ("tryon.minLuma", "number", 0.28),
        ("tryon.unevenLightPct", "number", 40),
        ("tryon.selfieMaxMb", "number", 8),
    ]
    for k, vt, v in settings:
        conn.execute(
            sa.text(
                "INSERT INTO settings (key, value_type, value_json, updated_by) "
                "VALUES (:k, :vt, CAST(:v AS jsonb), 'migration') ON CONFLICT (key) DO NOTHING"
            ).bindparams(k=k, vt=vt, v=json.dumps(v))
        )


def downgrade() -> None:
    conn = op.get_bind()
    conn.execute(
        sa.text(
            "DELETE FROM settings WHERE key IN "
            "('tryon.enabled','tryon.minLuma','tryon.unevenLightPct','tryon.selfieMaxMb')"
        )
    )
