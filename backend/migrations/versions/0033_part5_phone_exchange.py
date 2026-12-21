"""Critical Solutions Part 5: Phone exchange rate cards, quotes, and handover receipts."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0033_part5_phone_exchange"
down_revision = "0032_part4_warranty"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "exchange_rate_cards",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("brand", sa.String(64), nullable=False),
        sa.Column("model", sa.String(120), nullable=False),
        sa.Column("storage", sa.String(32), nullable=False),
        sa.Column("base_value_paise", sa.BigInteger(), nullable=False),
        sa.Column(
            "min_value_paise", sa.BigInteger(), nullable=False, server_default=sa.text("100000")
        ),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.UniqueConstraint("brand", "model", "storage", name="uq_exchange_rate_card"),
    )

    op.execute(
        """
        INSERT INTO exchange_rate_cards (brand, model, storage, base_value_paise, min_value_paise)
        VALUES
          ('Apple', 'iPhone 13', '128GB', 2400000, 500000),
          ('Samsung', 'Galaxy S22', '128GB', 1800000, 350000),
          ('OnePlus', '11 5G', '128GB', 1900000, 350000),
          ('Xiaomi', 'Redmi Note 12', '128GB', 750000, 150000)
        ON CONFLICT (brand, model, storage) DO NOTHING
        """
    )

    op.create_table(
        "exchange_deductions",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("code", sa.String(48), nullable=False, unique=True),
        sa.Column("question_key", sa.String(32), nullable=False),
        sa.Column("option_key", sa.String(32), nullable=False),
        sa.Column("label", sa.String(160), nullable=False),
        sa.Column("deduction_pct", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("deduction_paise", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
        sa.Column("reject_trade_in", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )

    op.execute(
        """
        INSERT INTO exchange_deductions
          (code, question_key, option_key, label, deduction_pct, deduction_paise, reject_trade_in)
        VALUES
          ('scr_flawless', 'screen', 'flawless', 'Flawless display, no scratches', 0, 0, false),
          ('scr_minor', 'screen', 'minor_scratches', 'Minor surface scratches', 10, 0, false),
          ('scr_cracked', 'screen', 'cracked', 'Cracked glass or dead pixels', 35, 0, false),
          ('scr_dead', 'screen', 'no_display', 'Display dead / does not power on', 0, 0, true),
          ('body_clean', 'body', 'clean', 'Clean frame, no dents', 0, 0, false),
          ('body_dents', 'body', 'dents', 'Visible dents or bent frame', 15, 0, false),
          ('bat_good', 'battery', 'above_80', 'Battery health 80%+', 0, 0, false),
          ('bat_weak', 'battery', 'below_80', 'Battery health below 80%', 12, 0, false),
          ('fn_all', 'functions', 'all_ok', 'Camera, Face/Touch ID & buttons work', 0, 0, false),
          ('fn_issue', 'functions', 'partial', 'Speaker, mic or camera fault', 20, 0, false),
          ('box_yes', 'box', 'with_box', 'Original box & charger included', 0, 0, false),
          ('box_no', 'box', 'phone_only', 'Phone only (no box/charger)', 0, 50000, false)
        ON CONFLICT (code) DO NOTHING
        """
    )

    op.create_table(
        "exchange_quotes",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("quote_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("brand", sa.String(64), nullable=False),
        sa.Column("model", sa.String(120), nullable=False),
        sa.Column("storage", sa.String(32), nullable=False),
        sa.Column("imei_last4", sa.String(4), nullable=False),
        sa.Column("imei_hash", sa.String(64), nullable=False),
        sa.Column(
            "answers_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("quoted_paise", sa.BigInteger(), nullable=False),
        sa.Column("revised_paise", sa.BigInteger(), nullable=True),
        sa.Column("revision_reason", sa.Text(), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'quoted'")),
        sa.Column("checkout_session_code", sa.String(32), nullable=True),
        sa.Column("order_code", sa.String(32), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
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
            "status IN ('quoted','applied','inspected_match','revised_pending',"
            "'customer_accepted','customer_rejected','handed_over','expired','cancelled')",
            name="exchange_quotes_status_ck",
        ),
    )
    op.create_index("ix_exchange_quotes_cust", "exchange_quotes", ["customer_id", "created_at"])

    op.create_table(
        "exchange_handover_receipts",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("receipt_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "quote_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("exchange_quotes.id", ondelete="RESTRICT"),
            nullable=False,
            unique=True,
        ),
        sa.Column("order_code", sa.String(32), nullable=False),
        sa.Column("partner_id", sa.String(32), nullable=False),
        sa.Column(
            "reset_checklist_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "photo_keys",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("imei_verified", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "signed_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )

    op.add_column(
        "checkout_sessions",
        sa.Column("exchange_quote_code", sa.String(32), nullable=True),
    )
    op.add_column(
        "checkout_sessions",
        sa.Column(
            "exchange_credit_paise", sa.BigInteger(), nullable=False, server_default=sa.text("0")
        ),
    )

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
              exchange_rate_cards, exchange_deductions, exchange_quotes, exchange_handover_receipts
            TO hypermart_app;
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_column("checkout_sessions", "exchange_credit_paise")
    op.drop_column("checkout_sessions", "exchange_quote_code")
    op.drop_table("exchange_handover_receipts")
    op.drop_index("ix_exchange_quotes_cust", table_name="exchange_quotes")
    op.drop_table("exchange_quotes")
    op.drop_table("exchange_deductions")
    op.drop_table("exchange_rate_cards")
