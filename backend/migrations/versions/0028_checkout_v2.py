"""Checkout v2: checkout_sessions and checkout_events.

Revision ID: 0028_checkout_v2
Revises: 0027_batch4_heavy_load_earnings
Create Date: 2026-12-21
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0028_checkout_v2"
down_revision = "0027_batch4_heavy_load_earnings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "checkout_sessions",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("session_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("source", sa.String(16), nullable=False, server_default=sa.text("'cart'")),
        sa.Column(
            "items_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "address_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customer_addresses.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("slot_date", sa.Date(), nullable=True),
        sa.Column("slot_code", sa.String(32), nullable=True),
        sa.Column(
            "slot_booking_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("slot_bookings.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("payment_method", sa.String(24), nullable=True),
        sa.Column("payment_submethod", sa.String(32), nullable=True),
        sa.Column("applied_offer_code", sa.String(32), nullable=True),
        sa.Column(
            "manual_offer_choice",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column(
            "credits_applied_paise",
            sa.BigInteger(),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column(
            "gift_wrap",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column("gift_name", sa.String(120), nullable=True),
        sa.Column("gift_message", sa.String(300), nullable=True),
        sa.Column(
            "gift_hide_price",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("true"),
        ),
        sa.Column("installation_slot", sa.String(64), nullable=True),
        sa.Column(
            "substitution_pref",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'cancel_item'"),
        ),
        sa.Column("notes", sa.String(500), nullable=True),
        sa.Column(
            "quote_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "quote_version",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("1"),
        ),
        sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'open'")),
        sa.Column("order_code", sa.String(32), nullable=True),
        sa.Column("hold_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "hold_extended",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column("abandoned_reminder_sent_at", sa.DateTime(timezone=True), nullable=True),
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
    op.create_index("ix_checkout_sessions_customer", "checkout_sessions", ["customer_id", "status"])
    op.create_index("ix_checkout_sessions_order", "checkout_sessions", ["order_code"])

    op.create_table(
        "checkout_events",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "session_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("checkout_sessions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("event", sa.String(48), nullable=False),
        sa.Column(
            "meta_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_checkout_events_session", "checkout_events", ["session_id", "at"])
    op.create_index("ix_checkout_events_event_at", "checkout_events", ["event", "at"])

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE
                    ON TABLE checkout_sessions, checkout_events
                    TO hypermart_app;
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_index("ix_checkout_events_event_at", table_name="checkout_events")
    op.drop_index("ix_checkout_events_session", table_name="checkout_events")
    op.drop_table("checkout_events")
    op.drop_index("ix_checkout_sessions_order", table_name="checkout_sessions")
    op.drop_index("ix_checkout_sessions_customer", table_name="checkout_sessions")
    op.drop_table("checkout_sessions")
