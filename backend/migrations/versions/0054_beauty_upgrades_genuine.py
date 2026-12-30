"""Genuine proof: batch provenance fields, authenticity_seals, seal_verifications, authenticity_claims.

Revision ID: 0054_beauty_upgrades_genuine
Revises: 0053_beauty_upgrades_tryon
Create Date: 2026-12-30
"""

from __future__ import annotations

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0054_beauty_upgrades_genuine"
down_revision = "0053_beauty_upgrades_tryon"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("stock_batches", sa.Column("supplier_name", sa.String(120), nullable=True))
    op.add_column(
        "stock_batches",
        sa.Column(
            "brand_document_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("brand_documents.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "stock_batches", sa.Column("received_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("stock_batches", sa.Column("po_ref", sa.String(64), nullable=True))
    op.add_column(
        "stock_batches",
        sa.Column("status", sa.String(24), nullable=False, server_default="active"),
    )
    op.add_column("stock_batches", sa.Column("hold_reason", sa.Text(), nullable=True))
    op.add_column(
        "stock_batches", sa.Column("held_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("stock_batches", sa.Column("released_by", sa.String(64), nullable=True))
    op.create_check_constraint(
        "stock_batches_status_ck", "stock_batches", "status IN ('active','on_hold')"
    )

    op.create_table(
        "authenticity_seals",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("code", sa.String(16), nullable=False, unique=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "order_item_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("order_items.id", ondelete="RESTRICT"),
            nullable=True,
        ),
        sa.Column(
            "package_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("packages.id", ondelete="RESTRICT"),
            nullable=True,
        ),
        sa.Column(
            "stock_batch_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("stock_batches.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "sku_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("skus.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("printed_by", sa.String(64), nullable=False),
        sa.Column(
            "printed_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("applied_by", sa.String(64), nullable=True),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(16), nullable=False, server_default="printed"),
        sa.Column("void_reason", sa.Text(), nullable=True),
        sa.Column("first_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("first_verified_customer_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("verify_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint("kind IN ('item','bag')", name="auth_seals_kind_ck"),
        sa.CheckConstraint("status IN ('printed','applied','void')", name="auth_seals_status_ck"),
    )
    op.create_index("ix_auth_seals_pkg", "authenticity_seals", ["package_id", "status"])

    op.create_table(
        "seal_verifications",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "seal_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("authenticity_seals.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "verified_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("customer_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("is_owner", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("ip_hash", sa.String(64), nullable=False),
        sa.Column("user_agent_short", sa.String(120), nullable=False, server_default=""),
    )
    op.create_index("ix_seal_verif_seal", "seal_verifications", ["seal_id", "verified_at"])

    op.create_table(
        "authenticity_claims",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("claim_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "order_item_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("order_items.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("seal_code", sa.String(16), nullable=True),
        sa.Column(
            "stock_batch_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("stock_batches.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "photos_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False, server_default="open"),
        sa.Column("decided_by", sa.String(64), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_note", sa.Text(), nullable=True),
        sa.Column("refund_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("pickup_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("support_case_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("sla_due_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint(
            "status IN ('open','checking_with_brand','genuine','fake','withdrawn')",
            name="auth_claims_status_ck",
        ),
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_auth_claim_open_oi ON authenticity_claims (order_item_id) "
        "WHERE status IN ('open', 'checking_with_brand')"
    )

    conn = op.get_bind()
    for k, vt, v in [
        ("seal.minItemPricePaise", "number", 50000),
        ("seal.bagSealForCheaperItems", "bool", True),
        ("authClaim.windowDays", "number", 30),
        ("authClaim.slaDays", "number", 7),
        ("authClaim.batchHoldThreshold", "number", 2),
    ]:
        conn.execute(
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
            GRANT SELECT, INSERT, UPDATE, DELETE ON authenticity_seals TO hypermart_app;
            GRANT SELECT, INSERT ON seal_verifications TO hypermart_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON authenticity_claims TO hypermart_app;
          END IF;
        END $$;
        """
    )
    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'prevent_append_only_mutation') THEN
            CREATE TRIGGER trg_seal_verifications_append_only
            BEFORE UPDATE OR DELETE ON seal_verifications
            FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_seal_verifications_append_only ON seal_verifications")
    op.drop_table("authenticity_claims")
    op.drop_table("seal_verifications")
    op.drop_table("authenticity_seals")
    op.drop_constraint("stock_batches_status_ck", "stock_batches", type_="check")
    for col in (
        "released_by",
        "held_at",
        "hold_reason",
        "status",
        "po_ref",
        "received_at",
        "brand_document_id",
        "supplier_name",
    ):
        op.drop_column("stock_batches", col)
