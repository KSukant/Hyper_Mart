"""customer_email_otp

Revision ID: 0016_customer_email_otp
Revises: 0015_customer_profile_consent
Create Date: 2026-12-19 16:05:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0016_customer_email_otp"
down_revision: str | Sequence[str] | None = "0015_customer_profile_consent"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        "customers",
        "phone_e164",
        existing_type=sa.String(length=32),
        nullable=True,
    )
    op.add_column(
        "customers",
        sa.Column("email_verified", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_index(
        "uq_customers_email_lower",
        "customers",
        [sa.text("lower(email)")],
        unique=True,
        postgresql_where=sa.text("email IS NOT NULL AND email <> ''"),
    )

    op.alter_column(
        "otp_codes",
        "phone_e164",
        existing_type=sa.String(length=32),
        nullable=True,
    )
    op.add_column(
        "otp_codes",
        sa.Column("email", sa.String(length=255), nullable=True),
    )
    op.create_index(
        "ix_otp_codes_email_created",
        "otp_codes",
        ["email", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.execute(sa.text("DELETE FROM otp_codes WHERE phone_e164 IS NULL"))
    op.drop_index("ix_otp_codes_email_created", table_name="otp_codes")
    op.drop_column("otp_codes", "email")
    op.alter_column(
        "otp_codes",
        "phone_e164",
        existing_type=sa.String(length=32),
        nullable=False,
    )

    op.execute(sa.text("DELETE FROM customers WHERE phone_e164 IS NULL"))
    op.drop_index("uq_customers_email_lower", table_name="customers")
    op.drop_column("customers", "email_verified")
    op.alter_column(
        "customers",
        "phone_e164",
        existing_type=sa.String(length=32),
        nullable=False,
    )
