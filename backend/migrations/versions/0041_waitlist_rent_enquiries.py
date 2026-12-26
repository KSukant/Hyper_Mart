"""Stock waitlist and rental enquiries."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0041_waitlist_rent"
down_revision = "0040_exchange_price_diff"
branch_labels = None
depends_on = None

_UUID = postgresql.UUID(as_uuid=True)


def _base() -> list[sa.Column]:  # type: ignore[type-arg]
    return [
        sa.Column("id", _UUID, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "stock_waitlist",
        *_base(),
        sa.Column(
            "customer_id", _UUID, sa.ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "product_id", _UUID, sa.ForeignKey("products.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("sku_id", _UUID, sa.ForeignKey("skus.id", ondelete="SET NULL"), nullable=True),
        sa.Column("size", sa.String(64), nullable=False, server_default=""),
        sa.Column("colour", sa.String(64), nullable=True),
        sa.Column("status", sa.String(16), nullable=False, server_default="waiting"),
        sa.Column("notified_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("customer_id", "product_id", "size", name="uq_waitlist_customer_size"),
    )
    op.create_index("ix_waitlist_product_status", "stock_waitlist", ["product_id", "status"])
    op.create_table(
        "rent_enquiries",
        *_base(),
        sa.Column("enquiry_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "customer_id", _UUID, sa.ForeignKey("customers.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "product_id", _UUID, sa.ForeignKey("products.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("size", sa.String(64), nullable=True),
        sa.Column("start_date", sa.Date(), nullable=True),
        sa.Column("return_date", sa.Date(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("status", sa.String(16), nullable=False, server_default="new"),
    )
    op.execute(
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') "
        "THEN GRANT SELECT, INSERT, UPDATE, DELETE ON stock_waitlist, rent_enquiries "
        "TO hypermart_app; END IF; END $$;"
    )


def downgrade() -> None:
    op.drop_table("rent_enquiries")
    op.drop_index("ix_waitlist_product_status", table_name="stock_waitlist")
    op.drop_table("stock_waitlist")
