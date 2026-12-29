"""Round 3A Part 2: Offer caps/claims and reorder suggestions.

Revision ID: 0044_round3a_offers_reorder
Revises: 0043_round3a_bank_transfer
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0044_round3a_offers_reorder"
down_revision = "0043_round3a_bank_transfer"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("offers", sa.Column("deal_stock_cap", sa.Integer(), nullable=True))
    op.add_column(
        "offers",
        sa.Column("deal_claimed", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "offers",
        sa.Column("status", sa.String(24), nullable=False, server_default="active"),
    )

    op.create_table(
        "offer_claims",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "offer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("offers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "sku_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("skus.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("qty", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="reserved"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.UniqueConstraint(
            "offer_id", "order_id", "sku_id", name="uq_offer_claims_offer_order_sku"
        ),
        sa.CheckConstraint(
            "status IN ('reserved', 'confirmed', 'released')",
            name="offer_claims_status_ck",
        ),
        sa.CheckConstraint("qty > 0", name="offer_claims_qty_pos"),
    )
    op.create_index("ix_offer_claims_offer_cust", "offer_claims", ["offer_id", "customer_id"])

    op.create_table(
        "reorder_suggestions",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "sku_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("skus.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("avg_daily_sales", sa.Numeric(10, 2), nullable=False),
        sa.Column("days_left", sa.Numeric(10, 2), nullable=False),
        sa.Column("suggested_qty", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="open"),
        sa.Column("decided_by", sa.String(64), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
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
            "status IN ('open', 'ordered', 'dismissed')",
            name="reorder_suggestions_status_ck",
        ),
        sa.CheckConstraint("suggested_qty > 0", name="reorder_suggestions_qty_pos"),
    )
    op.create_index("ix_reorder_suggestions_status", "reorder_suggestions", ["status", "days_left"])

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON offer_claims TO hypermart_app;
                GRANT SELECT, INSERT, UPDATE ON reorder_suggestions TO hypermart_app;
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_index("ix_reorder_suggestions_status", table_name="reorder_suggestions")
    op.drop_table("reorder_suggestions")
    op.drop_index("ix_offer_claims_offer_cust", table_name="offer_claims")
    op.drop_table("offer_claims")
    op.drop_column("offers", "status")
    op.drop_column("offers", "deal_claimed")
    op.drop_column("offers", "deal_stock_cap")
