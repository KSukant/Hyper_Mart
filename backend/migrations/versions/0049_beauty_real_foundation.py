"""Beauty Real Part 1: brand_documents, batch_qc_checks, order_item_batches, and Beauty settings.

Revision ID: 0049_beauty_real_foundation
Revises: 0048_round3b_installations
"""

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0049_beauty_real_foundation"
down_revision = "0048_round3b_installations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "brand_documents",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("brand", sa.String(80), nullable=False),
        sa.Column("doc_type", sa.String(40), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("file_key", sa.String(255), nullable=False, server_default=""),
        sa.Column("valid_from", sa.Date(), nullable=False),
        sa.Column("valid_until", sa.Date(), nullable=True),
        sa.Column(
            "covers",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{\"allProducts\": true}'::jsonb"),
        ),
        sa.Column("status", sa.String(24), nullable=False, server_default="pending"),
        sa.Column("verified_by", sa.String(64), nullable=True),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reject_reason", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "doc_type IN ('authorisation_letter','distributor_invoice','cdsco_import_licence',"
            "'manufacturing_licence','test_report','certification')",
            name="brand_docs_type_ck",
        ),
        sa.CheckConstraint(
            "status IN ('pending','verified','expired','rejected')",
            name="brand_docs_status_ck",
        ),
    )
    op.create_index("ix_brand_docs_brand_status", "brand_documents", ["brand", "status"])

    op.create_table(
        "batch_qc_checks",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "stock_batch_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("stock_batches.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("seal_ok", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("packaging_ok", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "expiry_label_matches", sa.Boolean(), nullable=False, server_default=sa.text("true")
        ),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("photo_key", sa.String(255), nullable=True),
        sa.Column("checked_by", sa.String(64), nullable=False),
        sa.Column(
            "checked_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_batch_qc_batch", "batch_qc_checks", ["stock_batch_id", "checked_at"])

    op.create_table(
        "order_item_batches",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "order_item_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("order_items.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "stock_batch_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("stock_batches.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("qty", sa.Integer(), nullable=False, server_default="1"),
        sa.Column(
            "allocated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint("qty > 0", name="order_item_batches_qty_pos"),
    )
    op.create_index("ix_order_item_batches_oi", "order_item_batches", ["order_item_id"])

    # Seed Beauty settings
    for k, vt, v in [
        ("beauty.sampleCreditDays", "int", 30),
        ("beauty.minShelfLifeDays", "int", 90),
        ("beauty.runningLowDays", "int", 5),
        ("beauty.defaultDaysPerPack", "int", 45),
        ("beauty.statsMinAnswers", "int", 5),
        ("beauty.requireBatchQcBeforeSale", "bool", True),
    ]:
        op.execute(
            sa.text(
                "INSERT INTO settings (key, value_type, value_json, updated_by) "
                "VALUES (:k, :vt, CAST(:v AS jsonb), 'migration') ON CONFLICT (key) DO NOTHING"
            ).bindparams(k=k, vt=vt, v=json.dumps(v))
        )

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON brand_documents TO hypermart_app;
            GRANT SELECT, INSERT ON batch_qc_checks TO hypermart_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON order_item_batches TO hypermart_app;
          END IF;
        END $$;
        """
    )
    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'prevent_append_only_mutation') THEN
            CREATE TRIGGER trg_batch_qc_checks_append_only
            BEFORE UPDATE OR DELETE ON batch_qc_checks
            FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_batch_qc_checks_append_only ON batch_qc_checks")
    op.drop_table("order_item_batches")
    op.drop_table("batch_qc_checks")
    op.drop_table("brand_documents")
