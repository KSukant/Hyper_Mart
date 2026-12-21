"""Critical Solutions Part 6: Restricted goods, courier rules, vans, and split shipments."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0034_part6_shipments"
down_revision = "0033_part5_phone_exchange"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "delivery_slots",
        sa.Column("vehicle_type", sa.String(16), nullable=False, server_default=sa.text("'bike'")),
    )
    op.add_column(
        "staff",
        sa.Column("vehicle_type", sa.String(16), nullable=False, server_default=sa.text("'bike'")),
    )

    op.execute(
        """
        INSERT INTO delivery_slots (
          slot_code, label, from_time, to_time, same_day_allowed,
          allowed_handling, capacity_per_warehouse, active, slot_type, vehicle_type
        )
        SELECT * FROM (VALUES
          (
            's-van-10', '10 AM – 1 PM (Van)', '10:00:00'::time, '13:00:00'::time, true,
            ARRAY['heavy','two_person','restricted_flammable','standard','fragile']::varchar[],
            40, true, 'standard', 'van'
          ),
          (
            's-van-16', '4 PM – 7 PM (Van)', '16:00:00'::time, '19:00:00'::time, true,
            ARRAY['heavy','two_person','restricted_flammable','standard','fragile']::varchar[],
            40, true, 'standard', 'van'
          )
        ) AS v(slot_code, label, from_time, to_time, same_day_allowed, allowed_handling, capacity_per_warehouse, active, slot_type, vehicle_type)
        WHERE EXISTS (SELECT 1 FROM delivery_slots WHERE slot_code = 's-07')
        ON CONFLICT (slot_code) DO NOTHING
        """
    )

    op.execute(
        """
        UPDATE staff SET vehicle_type = 'van' WHERE employee_id = 'DL-502'
        """
    )

    op.create_table(
        "courier_rules",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("rule_code", sa.String(32), nullable=False, unique=True),
        sa.Column("handling_tag", sa.String(32), nullable=False, unique=True),
        sa.Column("allow_air", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("allow_bike", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("allow_van", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "block_heat_hours", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
        sa.Column(
            "separate_bag_required", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )

    op.execute(
        """
        INSERT INTO courier_rules
          (rule_code, handling_tag, allow_air, allow_bike, allow_van, block_heat_hours, separate_bag_required, notes)
        VALUES
          ('CR-FLAM', 'restricted_flammable', false, false, true, false, true, 'Aerosols/flammables via surface van in sealed bag'),
          ('CR-BATT', 'restricted_battery', false, true, true, false, false, 'Lithium batteries restricted from air'),
          ('CR-HEAVY', 'heavy', false, false, true, false, false, 'Heavy/bulky appliances require van'),
          ('CR-HEAT', 'heat_sensitive', true, true, true, true, false, 'Blocked 12 PM–4 PM IST heat window'),
          ('CR-LEAK', 'leak_prone', true, true, true, false, true, 'Pack in separate sealed leak-proof bag')
        ON CONFLICT (rule_code) DO NOTHING
        """
    )

    op.create_table(
        "order_shipments",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("shipment_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("shipment_type", sa.String(16), nullable=False),
        sa.Column("slot_date", sa.Date(), nullable=False),
        sa.Column("slot_code", sa.String(16), nullable=False),
        sa.Column("partner_id", sa.String(32), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default=sa.text("'pending'")),
        sa.Column(
            "handling_tags",
            postgresql.ARRAY(sa.String(32)),
            nullable=False,
            server_default=sa.text("'{}'::varchar[]"),
        ),
        sa.Column(
            "separate_bag_required", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
        sa.Column("tracking_code", sa.String(64), nullable=True),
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
            "shipment_type IN ('bike','van','courier')",
            name="order_shipments_type_ck",
        ),
        sa.CheckConstraint(
            "status IN ('pending','assigned','handed_over','out_for_delivery','delivered','failed')",
            name="order_shipments_status_ck",
        ),
    )
    op.create_index("ix_order_shipments_order", "order_shipments", ["order_id"])

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE courier_rules, order_shipments TO hypermart_app;
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_index("ix_order_shipments_order", table_name="order_shipments")
    op.drop_table("order_shipments")
    op.drop_table("courier_rules")
    op.drop_column("staff", "vehicle_type")
    op.drop_column("delivery_slots", "vehicle_type")
