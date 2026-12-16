"""0006_rbac_columns

Revision ID: 0006_rbac_columns
Revises: 0005_auth_columns
Create Date: 2026-12-16
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006_rbac_columns"
down_revision: str | Sequence[str] | None = "0005_auth_columns"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "permissions",
        sa.Column("module", sa.String(length=48), nullable=False, server_default="general"),
    )
    op.add_column(
        "permissions",
        sa.Column("locked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column("permissions", sa.Column("locked_reason", sa.Text(), nullable=True))

    op.add_column(
        "role_permissions",
        sa.Column("locked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.execute(
        """
        UPDATE role_permissions SET scope = CASE
            WHEN scope = 'warehouse' THEN 'own_warehouse'
            WHEN scope = 'assigned' THEN 'assigned_only'
            WHEN scope = 'own' THEN 'own_records'
            ELSE scope
        END
        """
    )
    op.create_check_constraint(
        "role_permissions_scope_valid",
        "role_permissions",
        "scope IN ('all', 'own_warehouse', 'assigned_only', 'own_records')",
    )

    op.add_column(
        "staff_permission_overrides",
        sa.Column("scope", sa.String(length=32), nullable=False, server_default="all"),
    )
    op.add_column(
        "staff_permission_overrides",
        sa.Column("reason", sa.Text(), nullable=False, server_default=""),
    )
    op.add_column(
        "staff_permission_overrides",
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_check_constraint(
        "staff_perm_override_scope_valid",
        "staff_permission_overrides",
        "scope IN ('all', 'own_warehouse', 'assigned_only', 'own_records')",
    )


def downgrade() -> None:
    op.drop_constraint(
        "staff_perm_override_scope_valid", "staff_permission_overrides", type_="check"
    )
    op.drop_column("staff_permission_overrides", "expires_at")
    op.drop_column("staff_permission_overrides", "reason")
    op.drop_column("staff_permission_overrides", "scope")

    op.drop_constraint("role_permissions_scope_valid", "role_permissions", type_="check")
    op.drop_column("role_permissions", "locked")

    op.drop_column("permissions", "locked_reason")
    op.drop_column("permissions", "locked")
    op.drop_column("permissions", "module")
