"""Round 3A Part 1: Bank transfer expectations, statement imports, lines, and payment matches.

Revision ID: 0043_round3a_bank_transfer
Revises: 0042_phone_orders
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from app.models.enums import (
    BANK_EXPECTATION_STATUSES,
    BANK_LINE_STATUSES,
    ORDER_STATUSES,
    PAYMENT_MATCH_METHODS,
    PAYMENT_METHODS,
    sql_in,
)

revision = "0043_round3a_bank_transfer"
down_revision = "0042_phone_orders"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. Extend enums on orders and payments
    op.drop_constraint("orders_status_ck", "orders", type_="check")
    op.create_check_constraint(
        "orders_status_ck", "orders", f"status IN ({sql_in(ORDER_STATUSES)})"
    )
    op.drop_constraint("orders_pay_method_ck", "orders", type_="check")
    op.create_check_constraint(
        "orders_pay_method_ck", "orders", f"payment_method IN ({sql_in(PAYMENT_METHODS)})"
    )
    op.drop_constraint("payments_method_ck", "payments", type_="check")
    op.create_check_constraint(
        "payments_method_ck", "payments", f"method IN ({sql_in(PAYMENT_METHODS)})"
    )
    op.execute("ALTER TABLE refunds DROP CONSTRAINT IF EXISTS ck_refunds_refunds_method_ck;")
    op.create_check_constraint(
        "refunds_method_ck", "refunds", f"method IN ({sql_in(PAYMENT_METHODS)})"
    )

    # 2. bank_transfer_expectations
    op.create_table(
        "bank_transfer_expectations",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="RESTRICT"),
            nullable=False,
            unique=True,
        ),
        sa.Column("reference", sa.String(32), nullable=False),
        sa.Column("expected_paise", sa.BigInteger(), nullable=False),
        sa.Column("received_paise", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(24), nullable=False, server_default="awaiting"),
        sa.Column("customer_utr", sa.String(32), nullable=True),
        sa.Column("customer_utr_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("hold_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("shortfall_link_code", sa.String(32), nullable=True),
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
            f"status IN ({sql_in(BANK_EXPECTATION_STATUSES)})", name="bte_status_ck"
        ),
        sa.CheckConstraint("expected_paise > 0", name="bte_expected_pos"),
        sa.CheckConstraint("received_paise >= 0", name="bte_received_nonneg"),
    )
    op.create_index("ix_bte_reference", "bank_transfer_expectations", ["reference"])
    op.create_index(
        "ix_bte_status_hold", "bank_transfer_expectations", ["status", "hold_expires_at"]
    )

    # 3. bank_statement_imports
    op.create_table(
        "bank_statement_imports",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("import_code", sa.String(32), nullable=False, unique=True),
        sa.Column("file_key", sa.String(255), nullable=False),
        sa.Column("file_sha256", sa.String(64), nullable=False, unique=True),
        sa.Column("profile", sa.String(64), nullable=False, server_default="default"),
        sa.Column("uploaded_by", sa.String(64), nullable=False),
        sa.Column("row_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("credit_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("auto_matched", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("suggested", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("unmatched", sa.Integer(), nullable=False, server_default="0"),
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
    )

    # 4. bank_statement_lines
    op.create_table(
        "bank_statement_lines",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "import_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("bank_statement_imports.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("txn_date", sa.Date(), nullable=False),
        sa.Column("value_date", sa.Date(), nullable=True),
        sa.Column("amount_paise", sa.BigInteger(), nullable=False),
        sa.Column("narration", sa.Text(), nullable=False),
        sa.Column("utr", sa.String(32), nullable=True),
        sa.Column("payer_name", sa.String(160), nullable=True),
        sa.Column("dedupe_hash", sa.String(64), nullable=False),
        sa.Column(
            "raw",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("status", sa.String(24), nullable=False, server_default="unmatched"),
        sa.Column(
            "matched_expectation_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("bank_transfer_expectations.id", ondelete="SET NULL"),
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
        sa.CheckConstraint(f"status IN ({sql_in(BANK_LINE_STATUSES)})", name="bsl_status_ck"),
        sa.CheckConstraint("amount_paise > 0", name="bsl_amount_pos"),
    )
    op.create_index(
        "uq_bsl_utr_not_null",
        "bank_statement_lines",
        ["utr"],
        unique=True,
        postgresql_where=sa.text("utr IS NOT NULL"),
    )
    op.create_index(
        "uq_bsl_dedupe_no_utr",
        "bank_statement_lines",
        ["dedupe_hash"],
        unique=True,
        postgresql_where=sa.text("utr IS NULL"),
    )
    op.create_index("ix_bsl_status_date", "bank_statement_lines", ["status", "txn_date"])

    # 5. payment_matches (append-only)
    op.create_table(
        "payment_matches",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "line_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("bank_statement_lines.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "expectation_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("bank_transfer_expectations.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("method", sa.String(24), nullable=False),
        sa.Column("amount_paise", sa.BigInteger(), nullable=False),
        sa.Column("actor", sa.String(64), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("approved_by", sa.String(64), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default="applied"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(f"method IN ({sql_in(PAYMENT_MATCH_METHODS)})", name="pm_method_ck"),
        sa.CheckConstraint("amount_paise > 0", name="pm_amount_pos"),
    )
    op.create_index("ix_pm_line", "payment_matches", ["line_id"])
    op.create_index("ix_pm_expectation", "payment_matches", ["expectation_id"])
    op.execute(
        """
        CREATE TRIGGER trg_payment_matches_append_only
        BEFORE UPDATE OR DELETE ON payment_matches
        FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
        """
    )

    op.alter_column("payment_links", "created_by_staff_id", nullable=True)

    # 6. hypermart_app grants
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
                GRANT SELECT, INSERT, UPDATE ON
                    bank_transfer_expectations,
                    bank_statement_imports,
                    bank_statement_lines
                TO hypermart_app;
                GRANT SELECT, INSERT ON payment_matches TO hypermart_app;
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.execute("DELETE FROM payment_links WHERE created_by_staff_id IS NULL;")
    op.alter_column("payment_links", "created_by_staff_id", nullable=False)
    op.execute("DROP TRIGGER IF EXISTS trg_payment_matches_append_only ON payment_matches;")
    op.drop_table("payment_matches")
    op.drop_index("ix_bsl_status_date", table_name="bank_statement_lines")
    op.drop_index("uq_bsl_dedupe_no_utr", table_name="bank_statement_lines")
    op.drop_index("uq_bsl_utr_not_null", table_name="bank_statement_lines")
    op.drop_table("bank_statement_lines")
    op.drop_table("bank_statement_imports")
    op.drop_index("ix_bte_status_hold", table_name="bank_transfer_expectations")
    op.drop_index("ix_bte_reference", table_name="bank_transfer_expectations")
    op.drop_table("bank_transfer_expectations")
