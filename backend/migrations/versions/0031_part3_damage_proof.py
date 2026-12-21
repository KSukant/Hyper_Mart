"""Critical Solutions Part 3: Transit damage proof (serials, custody checkpoints, damage cases)."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0031_part3_damage_proof"
down_revision = "0030_part2_fake_cod"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "products",
        sa.Column(
            "requires_serial", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )
    op.add_column(
        "products",
        sa.Column(
            "open_box_required", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )
    op.add_column(
        "products",
        sa.Column(
            "pack_photo_required", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )
    op.add_column(
        "order_items",
        sa.Column("open_box_status", sa.String(24), nullable=True),
    )

    op.execute(
        """
        UPDATE products
        SET requires_serial = true, open_box_required = true, pack_photo_required = true
        WHERE department = 'electronics' OR 'high_value' = ANY(handling)
        """
    )
    op.execute(
        """
        UPDATE products
        SET pack_photo_required = true
        WHERE 'fragile' = ANY(handling) OR 'glass' = ANY(handling)
        """
    )

    op.create_table(
        "stock_serials",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "sku_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("skus.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("serial_number", sa.String(64), nullable=False, unique=True),
        sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'in_stock'")),
        sa.Column("order_code", sa.String(32), nullable=True),
        sa.Column(
            "received_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("sold_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "status IN ('in_stock','reserved','packed','sold','damaged','returned')",
            name="stock_serials_status_ck",
        ),
    )
    op.create_index("ix_stock_serials_sku_status", "stock_serials", ["sku_id", "status"])

    op.create_table(
        "custody_checkpoints",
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
        ),
        sa.Column("stage", sa.String(32), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("actor_role", sa.String(32), nullable=False),
        sa.Column(
            "photo_keys",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("seal_code", sa.String(64), nullable=True),
        sa.Column("serial_scanned", sa.String(64), nullable=True),
        sa.Column("condition_ok", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "stage IN ('pack_before_seal','pack_sealed','rider_pickup','door_open_box',"
            "'door_deliver','customer_claim')",
            name="custody_checkpoints_stage_ck",
        ),
    )
    op.create_index(
        "ix_custody_order_created", "custody_checkpoints", ["order_id", "created_at"]
    )

    op.create_table(
        "damage_cases",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("damage_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "order_item_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("order_items.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("support_case_code", sa.String(32), nullable=True),
        sa.Column("claimed_serial", sa.String(64), nullable=True),
        sa.Column("packed_serial", sa.String(64), nullable=True),
        sa.Column(
            "serial_mismatch", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
        sa.Column("fault_stage", sa.String(32), nullable=True),
        sa.Column("resolution", sa.String(32), nullable=False, server_default=sa.text("'pending'")),
        sa.Column(
            "photo_keys",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("decided_by", sa.String(64), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "resolution IN ('pending','replace_zero','refund_full','reject_mismatch')",
            name="damage_cases_resolution_ck",
        ),
    )

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE stock_serials, damage_cases TO hypermart_app;
            GRANT SELECT, INSERT ON TABLE custody_checkpoints TO hypermart_app;
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_table("damage_cases")
    op.drop_index("ix_custody_order_created", table_name="custody_checkpoints")
    op.drop_table("custody_checkpoints")
    op.drop_index("ix_stock_serials_sku_status", table_name="stock_serials")
    op.drop_table("stock_serials")
    op.drop_column("order_items", "open_box_status")
    op.drop_column("products", "pack_photo_required")
    op.drop_column("products", "open_box_required")
    op.drop_column("products", "requires_serial")
