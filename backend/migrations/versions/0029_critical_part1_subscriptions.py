"""Critical Solutions Part 1: Morning Basket subscriptions and wallet top-ups."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0029_part1_subscriptions"
down_revision = "0028_checkout_v2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "products",
        sa.Column("subscribable", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "delivery_slots",
        sa.Column("slot_type", sa.String(32), nullable=False, server_default=sa.text("'standard'")),
    )

    # Seed the morning subscription slot (5-7 AM) only if standard slots already exist (dev DB);
    # test/e2e DBs seed it in load_master after s-07..s-21 so LIMIT 1 queries still see s-07 first.
    op.execute(
        """
        INSERT INTO delivery_slots (
            slot_code, label, from_time, to_time, same_day_allowed,
            allowed_handling, capacity_per_warehouse, active, slot_type
        )
        SELECT
            's-sub-05', '5 AM – 7 AM', '05:00:00', '07:00:00', false,
            ARRAY['ambient','chilled','fresh','fragile'], 200, true, 'subscription_morning'
        WHERE EXISTS (SELECT 1 FROM delivery_slots WHERE slot_code = 's-07')
        ON CONFLICT (slot_code) DO UPDATE
        SET slot_type = 'subscription_morning', active = true;
        """
    )
    op.execute(
        """
        UPDATE products
        SET subscribable = true
        WHERE department = 'food'
          AND (
            slug ILIKE '%milk%' OR slug ILIKE '%curd%' OR slug ILIKE '%bread%'
            OR slug ILIKE '%egg%' OR slug ILIKE '%paneer%' OR slug ILIKE '%buttermilk%'
            OR slug ILIKE '%tomato%' OR slug ILIKE '%onion%' OR slug ILIKE '%banana%'
          );
        """
    )

    op.create_table(
        "subscriptions",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("subscription_code", sa.String(24), unique=True, nullable=False),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "address_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customer_addresses.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("status", sa.String(16), nullable=False, server_default=sa.text("'active'")),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancel_reason", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "status IN ('active','paused','cancelled')", name="subscriptions_status_ck"
        ),
    )
    op.create_index("ix_subscriptions_customer_status", "subscriptions", ["customer_id", "status"])

    op.create_table(
        "subscription_items",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "subscription_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("subscriptions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "sku_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("skus.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "qty_by_weekday",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("ripeness_pref", sa.String(32), nullable=True),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index(
        "ix_subscription_items_sub_active", "subscription_items", ["subscription_id", "active"]
    )

    op.create_table(
        "subscription_day_overrides",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "subscription_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("subscriptions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column(
            "sku_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("skus.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("qty", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "action IN ('skip_day','skip_item','set_qty','add_once')",
            name="sub_override_action_ck",
        ),
        sa.CheckConstraint("qty >= 0", name="sub_override_qty_nonneg"),
        sa.UniqueConstraint(
            "subscription_id",
            "date",
            "sku_id",
            "action",
            name="uq_sub_override_key",
            postgresql_nulls_not_distinct=True,
        ),
    )
    op.create_index(
        "ix_sub_overrides_sub_date", "subscription_day_overrides", ["subscription_id", "date"]
    )

    op.create_table(
        "subscription_pauses",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "subscription_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("subscriptions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("from_date", sa.Date(), nullable=False),
        sa.Column("to_date", sa.Date(), nullable=False),
        sa.Column("reason", sa.String(24), nullable=False, server_default=sa.text("'vacation'")),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "reason IN ('vacation','smart_pause','manual','low_balance')",
            name="sub_pause_reason_ck",
        ),
        sa.CheckConstraint("to_date >= from_date", name="sub_pause_range_ck"),
    )
    op.create_index(
        "ix_sub_pauses_sub_dates",
        "subscription_pauses",
        ["subscription_id", "from_date", "to_date"],
    )

    op.create_table(
        "subscription_runs",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "subscription_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("subscriptions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("order_code", sa.String(32), nullable=True),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column(
            "basket_value_paise", sa.BigInteger(), nullable=False, server_default=sa.text("0")
        ),
        sa.Column("charged_paise", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "status IN ('built','skipped_paused','skipped_low_balance','skipped_no_items',"
            "'delivered','partially_delivered','failed')",
            name="sub_runs_status_ck",
        ),
        sa.UniqueConstraint(
            "subscription_id", "date", "status", name="uq_sub_runs_sub_date_status"
        ),
    )
    op.create_index("ix_sub_runs_date", "subscription_runs", ["date", "status"])

    op.create_table(
        "wallet_topups",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("topup_code", sa.String(24), unique=True, nullable=False),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("amount_paise", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default=sa.text("'created'")),
        sa.Column("gateway_order_id", sa.String(64), unique=True, nullable=True),
        sa.Column("gateway_payment_id", sa.String(64), nullable=True),
        sa.Column("idempotency_key", sa.String(128), nullable=True),
        sa.Column(
            "meta_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "status IN ('created','pending','successful','failed')",
            name="wallet_topups_status_ck",
        ),
        sa.CheckConstraint("amount_paise > 0", name="wallet_topups_amount_pos"),
    )
    op.create_index("ix_wallet_topups_customer", "wallet_topups", ["customer_id", "created_at"])

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE
                    ON TABLE subscriptions, subscription_items, subscription_day_overrides,
                             subscription_pauses, wallet_topups
                    TO hypermart_app;
                GRANT SELECT, INSERT
                    ON TABLE subscription_runs
                    TO hypermart_app;
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_table("wallet_topups")
    op.drop_table("subscription_runs")
    op.drop_table("subscription_pauses")
    op.drop_table("subscription_day_overrides")
    op.drop_table("subscription_items")
    op.drop_table("subscriptions")
    op.drop_column("delivery_slots", "slot_type")
    op.drop_column("products", "subscribable")
