"""Critical Solutions Part 4: Warranty templates, auto-created records, and brand claims."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0032_part4_warranty"
down_revision = "0031_part3_damage_proof"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "warranty_templates",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("template_code", sa.String(32), nullable=False, unique=True),
        sa.Column("brand_code", sa.String(32), nullable=True),
        sa.Column("category_code", sa.String(32), nullable=True),
        sa.Column(
            "department", sa.String(24), nullable=False, server_default=sa.text("'electronics'")
        ),
        sa.Column("months", sa.Integer(), nullable=False, server_default=sa.text("12")),
        sa.Column("doa_days", sa.Integer(), nullable=False, server_default=sa.text("7")),
        sa.Column("coverage_text", sa.Text(), nullable=False),
        sa.Column("exclusions_text", sa.Text(), nullable=False),
        sa.Column("service_center_phone", sa.String(32), nullable=False),
        sa.Column("service_center_address", sa.Text(), nullable=False),
        sa.Column("claim_portal_url", sa.Text(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )

    op.execute(
        """
        INSERT INTO warranty_templates (
          template_code, department, months, doa_days,
          coverage_text, exclusions_text, service_center_phone, service_center_address
        ) VALUES (
          'WT-ELEC-STD', 'electronics', 12, 7,
          'Covers manufacturing defects, hardware failures, and battery faults under normal use.',
          'Physical breakage, liquid damage, and unauthorized repairs are excluded.',
          '+91 422 254 8800',
          'HyperMart Authorized Service Desk, Race Course Rd, Coimbatore 641018'
        ) ON CONFLICT (template_code) DO NOTHING
        """
    )

    op.create_table(
        "warranty_records",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("warranty_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("order_code", sa.String(32), nullable=False),
        sa.Column(
            "order_item_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("order_items.id", ondelete="RESTRICT"),
            nullable=False,
            unique=True,
        ),
        sa.Column("product_code", sa.String(48), nullable=False),
        sa.Column("product_name", sa.String(240), nullable=False),
        sa.Column("serial_number", sa.String(64), nullable=True),
        sa.Column("purchased_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'active'")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "status IN ('active','expiring_soon','expired','void')",
            name="warranty_records_status_ck",
        ),
    )
    op.create_index("ix_warranty_records_cust", "warranty_records", ["customer_id", "expires_at"])

    op.create_table(
        "warranty_claims",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("claim_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "warranty_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("warranty_records.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("issue_summary", sa.Text(), nullable=False),
        sa.Column(
            "photo_keys",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("claim_type", sa.String(24), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'opened'")),
        sa.Column("assigned_to", sa.String(64), nullable=True),
        sa.Column("brand_ticket_no", sa.String(64), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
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
            "claim_type IN ('doa_exchange','brand_service','pickup_repair')",
            name="warranty_claims_type_ck",
        ),
        sa.CheckConstraint(
            "status IN ('opened','pack_sent','with_brand','repaired','replaced','closed','rejected')",
            name="warranty_claims_status_ck",
        ),
    )

    op.create_table(
        "warranty_claim_events",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "claim_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("warranty_claims.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_warranty_claim_events_claim", "warranty_claim_events", ["claim_id"])

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE warranty_templates, warranty_records, warranty_claims TO hypermart_app;
            GRANT SELECT, INSERT ON TABLE warranty_claim_events TO hypermart_app;
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_index("ix_warranty_claim_events_claim", table_name="warranty_claim_events")
    op.drop_table("warranty_claim_events")
    op.drop_table("warranty_claims")
    op.drop_index("ix_warranty_records_cust", table_name="warranty_records")
    op.drop_table("warranty_records")
    op.drop_table("warranty_templates")
