"""0005_auth_columns

Revision ID: 0005_auth_columns
Revises: 0004_append_only_and_app_role
Create Date: 2026-12-16
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0005_auth_columns"
down_revision: str | Sequence[str] | None = "0004_append_only_and_app_role"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "roles",
        sa.Column("tier", sa.Integer(), nullable=False, server_default=sa.text("3")),
    )
    op.create_check_constraint("roles_tier_valid", "roles", "tier IN (1, 2, 3)")
    op.execute(
        """
        UPDATE roles SET tier = CASE
            WHEN code IN ('super_admin', 'finance_manager', 'finance_executive') THEN 1
            WHEN code IN (
                'catalogue_manager', 'support_lead', 'support_agent',
                'operations_manager', 'warehouse_manager'
            ) THEN 2
            ELSE 3
        END
        """
    )

    op.add_column(
        "customers",
        sa.Column("blocked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )

    op.add_column(
        "staff",
        sa.Column("totp_last_used_step", sa.Integer(), nullable=True),
    )
    op.add_column(
        "staff",
        sa.Column(
            "must_change_secret", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )

    op.add_column("sessions", sa.Column("role_code", sa.String(length=64), nullable=True))
    op.add_column("sessions", sa.Column("tier", sa.Integer(), nullable=True))
    op.add_column(
        "sessions",
        sa.Column("totp_verified", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "sessions",
        sa.Column(
            "last_seen_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.add_column(
        "sessions",
        sa.Column(
            "idle_expires_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )

    op.add_column("login_attempts", sa.Column("reason", sa.String(length=64), nullable=True))


def downgrade() -> None:
    op.drop_column("login_attempts", "reason")

    op.drop_column("sessions", "idle_expires_at")
    op.drop_column("sessions", "last_seen_at")
    op.drop_column("sessions", "totp_verified")
    op.drop_column("sessions", "tier")
    op.drop_column("sessions", "role_code")

    op.drop_column("staff", "must_change_secret")
    op.drop_column("staff", "totp_last_used_step")

    op.drop_column("customers", "blocked")

    op.drop_constraint("roles_tier_valid", "roles", type_="check")
    op.drop_column("roles", "tier")
