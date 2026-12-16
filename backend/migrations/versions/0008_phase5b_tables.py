"""0008_phase5b_tables

Revision ID: 0008_phase5b_tables
Revises: 0007_phase5a_columns
Create Date: 2026-12-16
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0008_phase5b_tables"
down_revision: str | Sequence[str] | None = "0007_phase5a_columns"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "delivery_slots",
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )

    op.create_table(
        "delivery_holidays",
        sa.Column("holiday_date", sa.Date(), nullable=False),
        sa.Column("warehouse_code", sa.String(length=32), nullable=True),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["warehouse_code"], ["warehouses.code"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_delivery_holidays"),
        sa.UniqueConstraint("holiday_date", "warehouse_code", name="uq_delivery_holidays_date_wh"),
    )

    op.create_table(
        "slot_bookings",
        sa.Column("warehouse_code", sa.String(length=32), nullable=False),
        sa.Column("slot_date", sa.Date(), nullable=False),
        sa.Column("slot_code", sa.String(length=16), nullable=False),
        sa.Column("booked_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("booked_count >= 0", name="ck_slot_bookings_slot_bookings_nonneg"),
        sa.ForeignKeyConstraint(["slot_code"], ["delivery_slots.slot_code"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["warehouse_code"], ["warehouses.code"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_slot_bookings"),
        sa.UniqueConstraint(
            "warehouse_code", "slot_date", "slot_code", name="uq_slot_bookings_key"
        ),
    )

    op.create_table(
        "idempotency_keys",
        sa.Column("scope_key", sa.String(length=128), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("request_hash", sa.String(length=64), nullable=False),
        sa.Column("status_code", sa.Integer(), nullable=False, server_default=sa.text("200")),
        sa.Column("response_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name="pk_idempotency_keys"),
        sa.UniqueConstraint("scope_key", "idempotency_key", name="uq_idempotency_scope_key"),
    )

    op.execute(
        "GRANT SELECT, INSERT, UPDATE, DELETE ON delivery_holidays, slot_bookings, idempotency_keys TO hypermart_app"
    )


def downgrade() -> None:
    op.drop_table("idempotency_keys")
    op.drop_table("slot_bookings")
    op.drop_table("delivery_holidays")
    op.drop_column("delivery_slots", "active")
