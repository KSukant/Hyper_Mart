"""Food Real Part 2: batch statuses, disposal_tasks, and Food admin settings.

Revision ID: 0058_food_real_expiry
Revises: 0057_food_real_adjustments
Create Date: 2026-12-30
"""

from __future__ import annotations

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0058_food_real_expiry"
down_revision = "0057_food_real_adjustments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("stock_batches_status_ck", "stock_batches", type_="check")
    op.create_check_constraint(
        "stock_batches_status_ck",
        "stock_batches",
        "status IN ('active','on_hold','short_dated','expired','disposed')",
    )

    op.create_table(
        "disposal_tasks",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("task_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "stock_batch_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("stock_batches.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "sku_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("skus.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("warehouse_code", sa.String(32), nullable=False, server_default="wh-cbe-01"),
        sa.Column("batch_no", sa.String(64), nullable=False),
        sa.Column("expiry_date", sa.Date(), nullable=True),
        sa.Column("qty", sa.Integer(), nullable=False),
        sa.Column("value_paise", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(16), nullable=False, server_default="open"),
        sa.Column("disposed_qty", sa.Integer(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("photo_key", sa.Text(), nullable=True),
        sa.Column("done_by", sa.String(64), nullable=True),
        sa.Column("done_at", sa.DateTime(timezone=True), nullable=True),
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
        sa.CheckConstraint("status IN ('open','done')", name="disposal_tasks_status_ck"),
        sa.UniqueConstraint("stock_batch_id", name="uq_disposal_tasks_batch"),
    )

    food_settings = [
        ("food.complaintHours.fresh", "int", 12),
        ("food.complaintHours.shortLife", "int", 24),
        ("food.complaintPhotoRequired", "bool", True),
        ("food.substitutionDefault", "str", "ask"),
        ("food.substitutionReplyMinutes", "int", 10),
        ("food.weightToleranceOverPct", "int", 10),
        ("food.weightWarnOverPct", "int", 5),
        ("food.weightToleranceUnderPct", "int", 10),
        ("food.gradeCapPct", "int", 35),
        (
            "food.minShelfLifeDays",
            "json",
            {
                "fruit": 1,
                "vegetables": 1,
                "meat": 1,
                "fish": 1,
                "eggs": 5,
                "dairy": 2,
                "bakery": 1,
                "batter": 1,
                "packaged": 30,
                "frozen": 30,
                "staples": 60,
            },
        ),
        ("food.tempText.chilled", "str", "0–4°C"),
        ("food.tempText.frozen", "str", "−18°C or colder"),
    ]
    for key, vt, val in food_settings:
        op.execute(
            sa.text(
                "INSERT INTO settings (key, value_type, value_json, updated_by) "
                "VALUES (:k, :vt, CAST(:v AS jsonb), 'migration_0058') ON CONFLICT (key) DO NOTHING"
            ).bindparams(k=key, vt=vt, v=json.dumps(val))
        )

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON disposal_tasks TO hypermart_app;
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_table("disposal_tasks")
    op.execute(
        "UPDATE stock_batches SET status = 'on_hold' "
        "WHERE status IN ('short_dated','expired','disposed')"
    )
    op.drop_constraint("stock_batches_status_ck", "stock_batches", type_="check")
    op.create_check_constraint(
        "stock_batches_status_ck",
        "stock_batches",
        "status IN ('active','on_hold')",
    )
