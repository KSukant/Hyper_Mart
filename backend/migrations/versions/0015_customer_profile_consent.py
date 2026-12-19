"""customer_profile_consent

Revision ID: 0015_customer_profile_consent
Revises: 0014_fix_notification_targets
Create Date: 2026-12-19 15:30:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015_customer_profile_consent"
down_revision: str | Sequence[str] | None = "0014_fix_notification_targets"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "customers",
        sa.Column("profile_completed", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        "customers",
        sa.Column("terms_accepted_version", sa.String(length=32), nullable=True),
    )
    op.add_column(
        "customers",
        sa.Column("terms_accepted_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("customers", "terms_accepted_at")
    op.drop_column("customers", "terms_accepted_version")
    op.drop_column("customers", "profile_completed")
