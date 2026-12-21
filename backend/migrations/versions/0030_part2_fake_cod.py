"""Critical Solutions Part 2: Fake COD protection (customer trust, events, confirm tokens)."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0030_part2_fake_cod"
down_revision = "0029_part1_subscriptions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "customer_trust",
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("score", sa.Integer(), nullable=False, server_default=sa.text("100")),
        sa.Column(
            "cod_tier", sa.String(16), nullable=False, server_default=sa.text("'trusted'")
        ),
        sa.Column(
            "successful_cod_count", sa.Integer(), nullable=False, server_default=sa.text("0")
        ),
        sa.Column(
            "failed_cod_count", sa.Integer(), nullable=False, server_default=sa.text("0")
        ),
        sa.Column("no_show_30d", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("fake_refusal_30d", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("last_event_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint("score >= 0 AND score <= 100", name="customer_trust_score_range"),
        sa.CheckConstraint(
            "cod_tier IN ('trusted','caution','prepaid_only')",
            name="customer_trust_tier_ck",
        ),
    )

    op.create_table(
        "trust_events",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("order_code", sa.String(32), nullable=True),
        sa.Column("event_type", sa.String(32), nullable=False),
        sa.Column("delta", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(240), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False, server_default=sa.text("'system'")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index(
        "ix_trust_events_cust_created", "trust_events", ["customer_id", "created_at"]
    )

    op.create_table(
        "cod_confirm_tokens",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )

    op.add_column(
        "orders",
        sa.Column(
            "cod_confirm_required", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )
    op.add_column(
        "orders",
        sa.Column("cod_confirmed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "orders",
        sa.Column("cod_confirm_deadline", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "orders",
        sa.Column("advance_paid_paise", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
    )
    op.add_column(
        "orders",
        sa.Column("cod_due_paise", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
    )

    op.add_column(
        "delivery_attempts",
        sa.Column("reason_code", sa.String(32), nullable=True),
    )

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE customer_trust, cod_confirm_tokens TO hypermart_app;
            GRANT SELECT, INSERT ON TABLE trust_events TO hypermart_app;
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_column("delivery_attempts", "reason_code")
    op.drop_column("orders", "cod_due_paise")
    op.drop_column("orders", "advance_paid_paise")
    op.drop_column("orders", "cod_confirm_deadline")
    op.drop_column("orders", "cod_confirmed_at")
    op.drop_column("orders", "cod_confirm_required")
    op.drop_table("cod_confirm_tokens")
    op.drop_index("ix_trust_events_cust_created", table_name="trust_events")
    op.drop_table("trust_events")
    op.drop_table("customer_trust")
