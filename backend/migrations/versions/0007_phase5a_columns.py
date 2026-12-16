"""0007_phase5a_columns

Revision ID: 0007_phase5a_columns
Revises: 0006_rbac_columns
Create Date: 2026-12-16
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007_phase5a_columns"
down_revision: str | Sequence[str] | None = "0006_rbac_columns"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")

    op.add_column(
        "products",
        sa.Column("status", sa.String(length=24), nullable=False, server_default="active"),
    )
    op.create_check_constraint(
        "products_status_ck",
        "products",
        "status IN ('draft', 'active', 'discontinued')",
    )

    op.add_column(
        "offers",
        sa.Column("stackable", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "offers",
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )

    op.add_column("pincodes", sa.Column("cod_blocked_reason", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("pincodes", "cod_blocked_reason")
    op.drop_column("offers", "active")
    op.drop_column("offers", "stackable")
    op.drop_constraint("products_status_ck", "products", type_="check")
    op.drop_column("products", "status")
