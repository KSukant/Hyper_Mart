"""Round 2 Part 1: order edits, payment adjustments, substitution requests, ops call tasks."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0037_round2_order_edits"
down_revision = "0036_order_share_links"
branch_labels = None
depends_on = None

_UUID = postgresql.UUID(as_uuid=True)


def _id() -> sa.Column:
    return sa.Column("id", _UUID, server_default=sa.text("gen_random_uuid()"), nullable=False)


def _ts() -> list[sa.Column]:
    return [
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
    ]


def _grant(table: str, privileges: str) -> None:
    op.execute(
        f"""
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT {privileges} ON {table} TO hypermart_app;
          END IF;
        END $$;
        """
    )


def upgrade() -> None:
    op.add_column("order_items", sa.Column("substitution_pref", sa.String(24), nullable=True))
    op.drop_constraint("refunds_origin_source_ck", "refunds", type_="check")
    op.create_check_constraint(
        "refunds_origin_source_ck",
        "refunds",
        "refund_source IN ('cancellation','return','shortage','weight_adjustment',"
        "'goodwill','complaint','late_payment','order_edit')",
    )

    op.create_table(
        "order_payment_adjustments",
        _id(),
        sa.Column("adjustment_code", sa.String(32), nullable=False),
        sa.Column("order_id", _UUID, nullable=False),
        sa.Column("edit_id", _UUID, nullable=True),
        sa.Column("substitution_id", _UUID, nullable=True),
        sa.Column("direction", sa.String(16), nullable=False),
        sa.Column("amount_paise", sa.BigInteger(), nullable=False),
        sa.Column("method", sa.String(24), nullable=False),
        sa.Column("razorpay_order_id", sa.String(120), nullable=True),
        sa.Column("gateway_payment_id", sa.String(120), nullable=True),
        sa.Column("refund_id", _UUID, nullable=True),
        sa.Column("status", sa.String(16), server_default="pending", nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        *_ts(),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["refund_id"], ["refunds.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint("amount_paise > 0", name="opa_amount_pos"),
        sa.CheckConstraint("direction IN ('collect','refund')", name="opa_direction_ck"),
        sa.CheckConstraint(
            "method IN ('razorpay','wallet','original','cod_due')", name="opa_method_ck"
        ),
        sa.CheckConstraint(
            "status IN ('pending','succeeded','failed','cancelled')", name="opa_status_ck"
        ),
    )
    op.create_index("ix_opa_code", "order_payment_adjustments", ["adjustment_code"], unique=True)
    op.create_index("ix_opa_order", "order_payment_adjustments", ["order_id"])
    op.create_index("ix_opa_rzp", "order_payment_adjustments", ["razorpay_order_id"])

    op.create_table(
        "order_edits",
        _id(),
        sa.Column("edit_code", sa.String(32), nullable=False),
        sa.Column("order_id", _UUID, nullable=False),
        sa.Column("shipment_id", _UUID, nullable=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("before", postgresql.JSONB(), nullable=False),
        sa.Column("after", postgresql.JSONB(), nullable=False),
        sa.Column("delta_paise", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("payment_adjustment_id", _UUID, nullable=True),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reverted_at", sa.DateTime(timezone=True), nullable=True),
        *_ts(),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(
            ["payment_adjustment_id"], ["order_payment_adjustments.id"], ondelete="RESTRICT"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "kind IN ('qty','variant','remove','add','cancel','slot','address','mixed')",
            name="order_edits_kind_ck",
        ),
        sa.CheckConstraint(
            "status IN ('pending_payment','applied','reverted','failed')",
            name="order_edits_status_ck",
        ),
    )
    op.create_index("ix_order_edits_code", "order_edits", ["edit_code"], unique=True)
    op.create_index("ix_order_edits_order_created", "order_edits", ["order_id", "created_at"])
    op.create_index(
        "uq_order_edits_one_pending",
        "order_edits",
        ["order_id"],
        unique=True,
        postgresql_where=sa.text("status = 'pending_payment'"),
    )
    op.create_foreign_key(
        "fk_opa_edit", "order_payment_adjustments", "order_edits", ["edit_id"], ["id"]
    )

    op.create_table(
        "substitution_requests",
        _id(),
        sa.Column("request_code", sa.String(32), nullable=False),
        sa.Column("order_id", _UUID, nullable=False),
        sa.Column("order_item_id", _UUID, nullable=False),
        sa.Column("pick_task_id", _UUID, nullable=False),
        sa.Column("short_qty", sa.Numeric(12, 3), nullable=False),
        sa.Column("candidates", postgresql.JSONB(), nullable=False),
        sa.Column("pref", sa.String(24), nullable=False),
        sa.Column("status", sa.String(16), server_default="waiting", nullable=False),
        sa.Column("chosen_sku_id", _UUID, nullable=True),
        sa.Column("decided_by", sa.String(16), nullable=True),
        sa.Column("result_text", sa.Text(), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        *_ts(),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["order_item_id"], ["order_items.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["pick_task_id"], ["picking_tasks.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["chosen_sku_id"], ["skus.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "status IN ('waiting','approved','skipped','auto_applied','expired')",
            name="subst_status_ck",
        ),
        sa.CheckConstraint(
            "decided_by IS NULL OR decided_by IN ('customer','system','staff')",
            name="subst_decided_by_ck",
        ),
    )
    op.create_index("ix_subst_code", "substitution_requests", ["request_code"], unique=True)
    op.create_index("ix_subst_status_exp", "substitution_requests", ["status", "expires_at"])
    op.create_index(
        "uq_subst_one_waiting_per_item",
        "substitution_requests",
        ["order_item_id"],
        unique=True,
        postgresql_where=sa.text("status = 'waiting'"),
    )

    op.create_table(
        "ops_call_tasks",
        _id(),
        sa.Column("task_code", sa.String(32), nullable=False),
        sa.Column("order_id", _UUID, nullable=False),
        sa.Column("reason", sa.String(32), nullable=False),
        sa.Column("ref_id", _UUID, nullable=True),
        sa.Column("status", sa.String(16), server_default="open", nullable=False),
        sa.Column("assigned_to", sa.String(32), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        *_ts(),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint("status IN ('open','done')", name="ops_call_status_ck"),
    )
    op.create_index("ix_ops_call_code", "ops_call_tasks", ["task_code"], unique=True)
    op.create_index("ix_ops_call_status", "ops_call_tasks", ["status"])

    _grant("order_payment_adjustments", "SELECT, INSERT, UPDATE")
    _grant("order_edits", "SELECT, INSERT, UPDATE")
    _grant("substitution_requests", "SELECT, INSERT, UPDATE")
    _grant("ops_call_tasks", "SELECT, INSERT, UPDATE")


def downgrade() -> None:
    op.drop_constraint("refunds_origin_source_ck", "refunds", type_="check")
    op.execute("UPDATE refunds SET refund_source = 'shortage' WHERE refund_source = 'order_edit'")
    op.create_check_constraint(
        "refunds_origin_source_ck",
        "refunds",
        "refund_source IN ('cancellation','return','shortage','weight_adjustment',"
        "'goodwill','complaint','late_payment')",
    )
    op.drop_table("ops_call_tasks")
    op.drop_table("substitution_requests")
    op.drop_constraint("fk_opa_edit", "order_payment_adjustments", type_="foreignkey")
    op.drop_table("order_edits")
    op.drop_table("order_payment_adjustments")
    op.drop_column("order_items", "substitution_pref")
