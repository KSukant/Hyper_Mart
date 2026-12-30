"""Heat-safe delivery: daily_weather, consent_texts, delivery_consents, door_refusals, order/shipment/pod columns.

Revision ID: 0055_beauty_upgrades_heat
Revises: 0054_beauty_upgrades_genuine
Create Date: 2026-12-30
"""

from __future__ import annotations

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0055_beauty_upgrades_heat"
down_revision = "0054_beauty_upgrades_genuine"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "daily_weather",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("city", sa.String(32), nullable=False, server_default="coimbatore"),
        sa.Column("weather_date", sa.Date(), nullable=False),
        sa.Column("forecast_max_c", sa.Float(), nullable=False),
        sa.Column("source", sa.String(24), nullable=False, server_default="open_meteo"),
        sa.Column("is_hot_day", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("manual_override", sa.Boolean(), nullable=True),
        sa.Column("override_reason", sa.Text(), nullable=True),
        sa.Column("override_by", sa.String(64), nullable=True),
        sa.Column(
            "fetched_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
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
        sa.UniqueConstraint("city", "weather_date", name="uq_daily_weather_city_date"),
        sa.CheckConstraint(
            "source IN ('open_meteo','fallback_month','manual')",
            name="daily_weather_source_ck",
        ),
    )

    op.create_table(
        "consent_texts",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("key", sa.String(64), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("body_text", sa.Text(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default="true"),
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
        sa.UniqueConstraint("key", "version", name="uq_consent_texts_key_ver"),
    )

    op.create_table(
        "delivery_consents",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("consent_key", sa.String(64), nullable=False),
        sa.Column("consent_version", sa.Integer(), nullable=False),
        sa.Column("consent_text_snapshot", sa.Text(), nullable=False),
        sa.Column("accepted", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column("drop_spot", sa.Text(), nullable=True),
        sa.Column(
            "accepted_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("ip_hash", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.execute(
        "CREATE TRIGGER trg_delivery_consents_no_mut "
        "BEFORE UPDATE OR DELETE ON delivery_consents "
        "FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();"
    )

    op.create_table(
        "door_refusals",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("refusal_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "shipment_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("order_shipments.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("rider_id", sa.String(64), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("photo_key", sa.Text(), nullable=True),
        sa.Column("resolution", sa.String(24), nullable=False, server_default="pending"),
        sa.Column("refund_id", postgresql.UUID(as_uuid=True), nullable=True),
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
            "resolution IN ('pending','redeliver','refund_requested')",
            name="door_refusals_res_ck",
        ),
    )

    op.add_column(
        "orders",
        sa.Column("drop_preference", sa.String(24), nullable=False, server_default="hand_to_me"),
    )
    op.add_column("orders", sa.Column("drop_spot", sa.Text(), nullable=True))
    op.add_column(
        "orders",
        sa.Column("heat_sensitive", sa.Boolean(), nullable=False, server_default="false"),
    )
    op.add_column(
        "orders",
        sa.Column("heat_pouch_applied", sa.Boolean(), nullable=False, server_default="false"),
    )
    op.add_column(
        "orders",
        sa.Column("heat_box_opened_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_check_constraint(
        "orders_drop_pref_ck",
        "orders",
        "drop_preference IN ('hand_to_me','leave_at_door','call_me')",
    )

    op.add_column(
        "order_shipments",
        sa.Column("heat_sensitive", sa.Boolean(), nullable=False, server_default="false"),
    )
    op.add_column(
        "order_shipments",
        sa.Column("heat_pouch_applied", sa.Boolean(), nullable=False, server_default="false"),
    )
    op.add_column(
        "order_shipments",
        sa.Column("heat_box_opened_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("proof_of_delivery", sa.Column("drop_spot", sa.Text(), nullable=True))

    op.execute(
        sa.text(
            """
            INSERT INTO consent_texts (key, version, title, body_text, active)
            VALUES (
                'leave_at_door_heat',
                1,
                'Leave heat-sensitive beauty items at door',
                'I ask HyperMart to leave my beauty order at my chosen shaded spot. I understand it may warm up if left outside after delivery, and I can still request a free re-delivery or priority refund if it arrives melted or damaged.',
                true
            )
            ON CONFLICT (key, version) DO NOTHING
            """
        )
    )

    heat_settings = [
        ("heat.hotTempC", "int", 34),
        ("heat.boxMaxMinutes", "int", 45),
        ("heat.recheckHoursBeforeSlot", "int", 2),
        ("heat.openMeteoLat", "float", 11.0168),
        ("heat.openMeteoLon", "float", 76.9558),
        ("heat.fallbackHotMonths", "json", [3, 4, 5, 6]),
    ]
    for key, vt, val in heat_settings:
        op.execute(
            sa.text(
                "INSERT INTO settings (key, value_type, value_json, updated_by) "
                "VALUES (:k, :vt, CAST(:v AS jsonb), 'migration_0055') ON CONFLICT (key) DO NOTHING"
            ).bindparams(k=key, vt=vt, v=json.dumps(val))
        )

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON daily_weather, consent_texts, door_refusals TO hypermart_app;
            GRANT SELECT, INSERT ON delivery_consents TO hypermart_app;
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_column("proof_of_delivery", "drop_spot")
    op.drop_column("order_shipments", "heat_box_opened_at")
    op.drop_column("order_shipments", "heat_pouch_applied")
    op.drop_column("order_shipments", "heat_sensitive")
    op.drop_constraint("orders_drop_pref_ck", "orders", type_="check")
    op.drop_column("orders", "heat_box_opened_at")
    op.drop_column("orders", "heat_pouch_applied")
    op.drop_column("orders", "heat_sensitive")
    op.drop_column("orders", "drop_spot")
    op.drop_column("orders", "drop_preference")
    op.drop_table("door_refusals")
    op.execute("DROP TRIGGER IF EXISTS trg_delivery_consents_no_mut ON delivery_consents")
    op.drop_table("delivery_consents")
    op.drop_table("consent_texts")
    op.drop_table("daily_weather")
