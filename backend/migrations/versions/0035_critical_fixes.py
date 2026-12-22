"""Critical Solutions fixes: 3-tier COD trust (trusted, new, risky) and manual override."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0035_critical_fixes"
down_revision = "0034_part6_shipments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE customer_trust DROP CONSTRAINT IF EXISTS ck_customer_trust_customer_trust_tier_ck"
    )
    op.execute(
        """
        UPDATE customer_trust
        SET cod_tier = CASE
            WHEN cod_tier = 'prepaid_only' THEN 'risky'
            WHEN cod_tier = 'caution' THEN 'new'
            ELSE cod_tier
        END
        """
    )
    op.alter_column(
        "customer_trust",
        "cod_tier",
        server_default=sa.text("'new'"),
        existing_type=sa.String(16),
    )
    op.add_column(
        "customer_trust",
        sa.Column("manual_override", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.create_check_constraint(
        "customer_trust_tier_ck",
        "customer_trust",
        "cod_tier IN ('trusted','new','risky')",
    )


def downgrade() -> None:
    op.execute(
        "ALTER TABLE customer_trust DROP CONSTRAINT IF EXISTS ck_customer_trust_customer_trust_tier_ck"
    )
    op.execute(
        """
        UPDATE customer_trust
        SET cod_tier = CASE
            WHEN cod_tier = 'risky' THEN 'prepaid_only'
            WHEN cod_tier = 'new' THEN 'caution'
            ELSE cod_tier
        END
        """
    )
    op.drop_column("customer_trust", "manual_override")
    op.alter_column(
        "customer_trust",
        "cod_tier",
        server_default=sa.text("'trusted'"),
        existing_type=sa.String(16),
    )
    op.create_check_constraint(
        "customer_trust_tier_ck",
        "customer_trust",
        "cod_tier IN ('trusted','caution','prepaid_only')",
    )
