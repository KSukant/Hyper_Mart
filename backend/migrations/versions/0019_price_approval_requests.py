"""price_approval_requests

Revision ID: 0019_price_approval_requests
Revises: 0018_support_canned_replies
Create Date: 2026-12-20 12:15:00.000000
"""

from collections.abc import Sequence
from uuid import uuid4

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0019_price_approval_requests"
down_revision: str | Sequence[str] | None = "0018_support_canned_replies"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "price_approval_requests",
        sa.Column("request_code", sa.String(length=32), nullable=False),
        sa.Column("sku_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("sku_code", sa.String(length=64), nullable=False),
        sa.Column("city_code", sa.String(length=16), nullable=False),
        sa.Column("current_price_paise", sa.BigInteger(), nullable=False),
        sa.Column("requested_price_paise", sa.BigInteger(), nullable=False),
        sa.Column("requested_mrp_paise", sa.BigInteger(), nullable=True),
        sa.Column("requested_member_price_paise", sa.BigInteger(), nullable=True),
        sa.Column("pct_change", sa.Numeric(precision=8, scale=2), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="pending"),
        sa.Column("requested_by", sa.String(length=64), nullable=False),
        sa.Column("decided_by", sa.String(length=64), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_note", sa.Text(), nullable=True),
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
        sa.CheckConstraint(
            "status IN ('pending', 'approved', 'rejected')",
            name=op.f("ck_price_approval_requests_price_approval_status_ck"),
        ),
        sa.CheckConstraint(
            "requested_price_paise >= 0",
            name=op.f("ck_price_approval_requests_price_approval_req_price_nonneg"),
        ),
        sa.ForeignKeyConstraint(
            ["sku_id"],
            ["skus.id"],
            name=op.f("fk_price_approval_requests_sku_id_skus"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_price_approval_requests")),
        sa.UniqueConstraint("request_code", name=op.f("uq_price_approval_requests_request_code")),
    )
    op.create_index(
        "ix_price_approval_status_created",
        "price_approval_requests",
        ["status", "created_at"],
        unique=False,
    )

    op.execute(
        sa.text(
            "INSERT INTO permissions (id, code, module, description, locked, created_at, updated_at) "
            "VALUES (:id, 'price.approve', 'catalogue', "
            "'Approve or reject large price change requests', false, now(), now()) "
            "ON CONFLICT (code) DO NOTHING"
        ).bindparams(id=uuid4())
    )
    for role_code in ("super_admin", "catalogue_manager"):
        op.execute(
            sa.text(
                "INSERT INTO role_permissions (id, role_id, permission_id, scope, locked, created_at, updated_at) "
                "SELECT :rp_id, r.id, p.id, 'all', false, now(), now() "
                "FROM roles r, permissions p "
                "WHERE r.code = :role_code AND p.code = 'price.approve' "
                "ON CONFLICT (role_id, permission_id) DO NOTHING"
            ).bindparams(rp_id=uuid4(), role_code=role_code)
        )
    op.execute(
        sa.text(
            "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') "
            "THEN GRANT SELECT, INSERT, UPDATE, DELETE ON price_approval_requests TO hypermart_app; "
            "END IF; END $$;"
        )
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            "DELETE FROM role_permissions WHERE permission_id IN "
            "(SELECT id FROM permissions WHERE code = 'price.approve')"
        )
    )
    op.execute(sa.text("DELETE FROM permissions WHERE code = 'price.approve'"))
    op.drop_index("ix_price_approval_status_created", table_name="price_approval_requests")
    op.drop_table("price_approval_requests")
