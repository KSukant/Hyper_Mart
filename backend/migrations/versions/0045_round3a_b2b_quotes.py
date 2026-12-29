"""Round 3A Part 3: Business accounts, quote-only bulk orders, and B2B invoice columns.

Revision ID: 0045_round3a_b2b_quotes
Revises: 0044_round3a_offers_reorder
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0045_round3a_b2b_quotes"
down_revision = "0044_round3a_offers_reorder"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "business_accounts",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("account_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="RESTRICT"),
            nullable=False,
            unique=True,
        ),
        sa.Column("gstin", sa.String(15), nullable=False),
        sa.Column("legal_name", sa.String(200), nullable=False),
        sa.Column("trade_name", sa.String(200), nullable=True),
        sa.Column(
            "billing_address",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("state_code", sa.String(2), nullable=False),
        sa.Column("contact_name", sa.String(120), nullable=False),
        sa.Column("contact_phone", sa.String(20), nullable=False),
        sa.Column("doc_key", sa.String(255), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default="pending"),
        sa.Column("reviewed_by", sa.String(64), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reject_reason", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "status IN ('pending', 'approved', 'rejected', 'suspended')",
            name="ba_status_ck",
        ),
    )
    op.create_index(
        "uq_ba_approved_gstin",
        "business_accounts",
        ["gstin"],
        unique=True,
        postgresql_where=sa.text("status = 'approved'"),
    )
    op.create_index("ix_ba_status_created", "business_accounts", ["status", "created_at"])

    op.create_table(
        "b2b_quotes",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("quote_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "business_account_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("business_accounts.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("status", sa.String(24), nullable=False, server_default="requested"),
        sa.Column(
            "requested_lines",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("preferred_date", sa.Date(), nullable=True),
        sa.Column(
            "delivery_address_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customer_addresses.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("customer_note", sa.Text(), nullable=True),
        sa.Column("priced_lines", postgresql.JSONB(), nullable=True),
        sa.Column("delivery_fee_paise", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("staff_note", sa.Text(), nullable=True),
        sa.Column("priced_by", sa.String(64), nullable=True),
        sa.Column("priced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("valid_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "source_quote_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("b2b_quotes.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "status IN ('requested', 'priced', 'accepted', 'expired', "
            "'declined', 'cancelled', 'converted')",
            name="b2b_quotes_status_ck",
        ),
    )
    op.create_index("ix_b2b_quotes_ba_status", "b2b_quotes", ["business_account_id", "status"])
    op.create_index("ix_b2b_quotes_valid_until", "b2b_quotes", ["status", "valid_until"])

    op.create_table(
        "b2b_quote_events",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "quote_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("b2b_quotes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("event", sa.String(40), nullable=False),
        sa.Column("actor_type", sa.String(24), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_b2b_quote_events_quote", "b2b_quote_events", ["quote_id", "created_at"])
    op.execute(
        """
        CREATE TRIGGER trg_b2b_quote_events_append_only
        BEFORE UPDATE OR DELETE ON b2b_quote_events
        FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
        """
    )

    op.add_column("orders", sa.Column("buyer_gstin", sa.String(15), nullable=True))
    op.add_column("orders", sa.Column("buyer_legal_name", sa.String(200), nullable=True))
    op.add_column("orders", sa.Column("buyer_billing_address", postgresql.JSONB(), nullable=True))
    op.add_column(
        "orders",
        sa.Column("invoice_type", sa.String(8), nullable=False, server_default="b2c"),
    )
    op.add_column(
        "orders",
        sa.Column(
            "quote_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("b2b_quotes.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "checkout_sessions",
        sa.Column(
            "quote_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("b2b_quotes.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
                GRANT SELECT, INSERT, UPDATE ON
                    business_accounts,
                    b2b_quotes
                TO hypermart_app;
                GRANT SELECT, INSERT ON b2b_quote_events TO hypermart_app;
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_column("checkout_sessions", "quote_id")
    op.drop_column("orders", "quote_id")
    op.drop_column("orders", "invoice_type")
    op.drop_column("orders", "buyer_billing_address")
    op.drop_column("orders", "buyer_legal_name")
    op.drop_column("orders", "buyer_gstin")
    op.execute("DROP TRIGGER IF EXISTS trg_b2b_quote_events_append_only ON b2b_quote_events;")
    op.drop_index("ix_b2b_quote_events_quote", table_name="b2b_quote_events")
    op.drop_table("b2b_quote_events")
    op.drop_index("ix_b2b_quotes_valid_until", table_name="b2b_quotes")
    op.drop_index("ix_b2b_quotes_ba_status", table_name="b2b_quotes")
    op.drop_table("b2b_quotes")
    op.drop_index("ix_ba_status_created", table_name="business_accounts")
    op.drop_index("uq_ba_approved_gstin", table_name="business_accounts")
    op.drop_table("business_accounts")
