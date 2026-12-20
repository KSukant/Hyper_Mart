"""support_canned_replies_and_links

Revision ID: 0018_support_canned_replies
Revises: 0017_sold_by_weight_grams
Create Date: 2026-12-20 11:45:00.000000
"""

from collections.abc import Sequence
from uuid import uuid4

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0018_support_canned_replies"
down_revision: str | Sequence[str] | None = "0017_sold_by_weight_grams"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        sa.text(
            "ALTER TABLE support_cases DROP CONSTRAINT IF EXISTS ck_support_cases_cases_status_ck"
        )
    )
    op.execute(sa.text("ALTER TABLE support_cases DROP CONSTRAINT IF EXISTS cases_status_ck"))
    op.create_check_constraint(
        "cases_status_ck",
        "support_cases",
        "status IN ('open', 'in_progress', 'pending_customer', 'routed', 'resolved', 'closed')",
    )
    op.add_column(
        "support_cases",
        sa.Column("linked_return_code", sa.String(length=32), nullable=True),
    )

    canned_tbl = op.create_table(
        "canned_replies",
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("category", sa.String(length=64), nullable=False, server_default="general"),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_by", sa.String(length=64), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_canned_replies")),
    )

    op.bulk_insert(
        canned_tbl,
        [
            {
                "id": uuid4(),
                "title": "Order Delayed Apology",
                "category": "late_delivery",
                "body": "We apologize for the delay on your order. Our delivery team is prioritizing your dispatch and will update you shortly.",
                "created_by": "SYSTEM",
                "active": True,
            },
            {
                "id": uuid4(),
                "title": "Fresh Produce Quality Credit",
                "category": "quality_complaint",
                "body": "Thank you for sharing the details. We have initiated a refund request for the affected produce item; it will be processed shortly.",
                "created_by": "SYSTEM",
                "active": True,
            },
            {
                "id": uuid4(),
                "title": "Return Pickup Scheduled",
                "category": "damaged_item",
                "body": "Your return request has been approved and reverse pickup has been scheduled. Please keep the item ready in its original packaging.",
                "created_by": "SYSTEM",
                "active": True,
            },
            {
                "id": uuid4(),
                "title": "Replacement Requested",
                "category": "missing_item",
                "body": "We have flagged a replacement request with our Operations & Warehouse team for the missing/wrong item.",
                "created_by": "SYSTEM",
                "active": True,
            },
            {
                "id": uuid4(),
                "title": "Payment Verification",
                "category": "payment_issue",
                "body": "We are reviewing your payment status with our Finance team. Any duplicate or failed-order debit is automatically refunded.",
                "created_by": "SYSTEM",
                "active": True,
            },
        ],
    )
    op.execute(
        sa.text(
            "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') "
            "THEN GRANT SELECT, INSERT, UPDATE, DELETE ON canned_replies TO hypermart_app; "
            "END IF; END $$;"
        )
    )


def downgrade() -> None:
    op.drop_table("canned_replies")
    op.drop_column("support_cases", "linked_return_code")
    op.execute(
        sa.text(
            "ALTER TABLE support_cases DROP CONSTRAINT IF EXISTS ck_support_cases_cases_status_ck"
        )
    )
    op.execute(sa.text("ALTER TABLE support_cases DROP CONSTRAINT IF EXISTS cases_status_ck"))
    op.create_check_constraint(
        "cases_status_ck",
        "support_cases",
        "status IN ('open', 'in_progress', 'routed', 'resolved', 'closed')",
    )
