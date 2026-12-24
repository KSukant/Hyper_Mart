"""Round 2 Part 3: device models, customer fit devices, accessory compatibility matrix."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0039_round2_accessory_fit"
down_revision = "0038_round2_returns"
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
    op.create_table(
        "device_models",
        _id(),
        sa.Column("device_code", sa.String(24), nullable=False),
        sa.Column("type", sa.String(16), nullable=False),
        sa.Column("brand", sa.String(64), nullable=False),
        sa.Column("model", sa.String(96), nullable=False),
        sa.Column("variant", sa.String(64), server_default="", nullable=False),
        sa.Column("release_year", sa.Integer(), nullable=True),
        sa.Column(
            "aliases",
            postgresql.ARRAY(sa.String(64)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
        sa.Column("active", sa.Boolean(), server_default="true", nullable=False),
        *_ts(),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("device_code", name=op.f("uq_device_models_device_code")),
        sa.UniqueConstraint("brand", "model", "variant", name="uq_device_models_bmv"),
        sa.CheckConstraint(
            "type IN ('phone','tablet','laptop','watch','earbuds')", name="device_models_type_ck"
        ),
    )
    op.create_index("ix_device_models_brand", "device_models", ["brand"])
    op.create_index(
        "ix_device_models_aliases", "device_models", ["aliases"], postgresql_using="gin"
    )

    op.create_table(
        "customer_fit_devices",
        _id(),
        sa.Column("customer_id", _UUID, nullable=False),
        sa.Column("device_model_id", _UUID, nullable=False),
        sa.Column("nickname", sa.String(30), nullable=True),
        sa.Column("is_primary", sa.Boolean(), server_default="false", nullable=False),
        *_ts(),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["customer_id"], ["customers.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["device_model_id"], ["device_models.id"], ondelete="RESTRICT"),
        sa.UniqueConstraint("customer_id", "device_model_id", name="uq_fit_devices_customer_model"),
    )
    op.create_index("ix_fit_devices_customer", "customer_fit_devices", ["customer_id"])
    op.create_index(
        "uq_fit_devices_one_primary",
        "customer_fit_devices",
        ["customer_id"],
        unique=True,
        postgresql_where=sa.text("is_primary"),
    )

    op.add_column("products", sa.Column("accessory_type", sa.String(32), nullable=True))

    op.create_table(
        "accessory_compatibility",
        _id(),
        sa.Column("product_id", _UUID, nullable=False),
        sa.Column("sku_id", _UUID, nullable=True),
        sa.Column("device_model_id", _UUID, nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("note", sa.String(120), nullable=True),
        sa.Column("updated_by", sa.String(32), nullable=True),
        *_ts(),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["sku_id"], ["skus.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["device_model_id"], ["device_models.id"], ondelete="CASCADE"),
        sa.CheckConstraint(
            "status IN ('compatible','not_compatible')", name="acc_compat_status_ck"
        ),
    )
    op.create_index("ix_acc_compat_device", "accessory_compatibility", ["device_model_id"])
    op.create_index(
        "uq_acc_compat_product",
        "accessory_compatibility",
        ["product_id", "device_model_id"],
        unique=True,
        postgresql_where=sa.text("sku_id IS NULL"),
    )
    op.create_index(
        "uq_acc_compat_sku",
        "accessory_compatibility",
        ["product_id", "sku_id", "device_model_id"],
        unique=True,
        postgresql_where=sa.text("sku_id IS NOT NULL"),
    )

    op.create_table(
        "compat_requests",
        _id(),
        sa.Column("customer_id", _UUID, nullable=True),
        sa.Column("product_id", _UUID, nullable=False),
        sa.Column("device_model_id", _UUID, nullable=False),
        sa.Column("notified_at", sa.DateTime(timezone=True), nullable=True),
        *_ts(),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["customer_id"], ["customers.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["device_model_id"], ["device_models.id"], ondelete="CASCADE"),
        sa.UniqueConstraint(
            "customer_id", "product_id", "device_model_id", name="uq_compat_requests_triple"
        ),
    )
    op.create_index("ix_compat_requests_pair", "compat_requests", ["product_id", "device_model_id"])

    op.add_column(
        "cart_items",
        sa.Column("compat_ack_other_device", sa.Boolean(), server_default="false", nullable=False),
    )
    op.add_column("order_items", sa.Column("compat_result", sa.String(16), nullable=True))
    op.add_column("order_items", sa.Column("compat_device_model_id", _UUID, nullable=True))
    op.add_column(
        "order_items",
        sa.Column("compat_ack_other_device", sa.Boolean(), server_default="false", nullable=False),
    )
    op.create_foreign_key(
        "fk_order_items_compat_device_model_id_device_models",
        "order_items",
        "device_models",
        ["compat_device_model_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.add_column(
        "checkout_sessions",
        sa.Column("compat_ack_skus", postgresql.JSONB(), nullable=True),
    )

    _grant("device_models", "SELECT, INSERT, UPDATE")
    _grant("customer_fit_devices", "SELECT, INSERT, UPDATE, DELETE")
    _grant("accessory_compatibility", "SELECT, INSERT, UPDATE, DELETE")
    _grant("compat_requests", "SELECT, INSERT, UPDATE")


def downgrade() -> None:
    op.drop_column("checkout_sessions", "compat_ack_skus")
    op.drop_constraint(
        "fk_order_items_compat_device_model_id_device_models", "order_items", type_="foreignkey"
    )
    op.drop_column("order_items", "compat_ack_other_device")
    op.drop_column("order_items", "compat_device_model_id")
    op.drop_column("order_items", "compat_result")
    op.drop_column("cart_items", "compat_ack_other_device")
    op.drop_table("compat_requests")
    op.drop_table("accessory_compatibility")
    op.drop_column("products", "accessory_type")
    op.drop_table("customer_fit_devices")
    op.drop_table("device_models")
