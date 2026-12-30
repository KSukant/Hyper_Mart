"""Food Real Part 5: address distance columns and distance-based delivery fee settings.

Revision ID: 0060_food_real_delivery_fee
Revises: 0059_food_real_options
Create Date: 2026-12-30
"""

from __future__ import annotations

import json

import sqlalchemy as sa
from alembic import op

revision = "0060_food_real_delivery_fee"
down_revision = "0059_food_real_options"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("customer_addresses", sa.Column("distance_km", sa.Float(), nullable=True))
    op.add_column(
        "customer_addresses", sa.Column("distance_source", sa.String(24), nullable=True)
    )
    op.add_column(
        "customer_addresses",
        sa.Column("distance_computed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("customer_addresses", sa.Column("distance_from_lat", sa.Float(), nullable=True))
    op.add_column("customer_addresses", sa.Column("distance_from_lng", sa.Float(), nullable=True))
    op.add_column(
        "customer_addresses",
        sa.Column("outside_area", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )

    seed_settings = [
        (
            "warehouse.location",
            "json",
            {"lat": 11.0168, "lng": 76.9558, "name": "Coimbatore Hub (wh-cbe-01)"},
        ),
        ("deliveryFee.freeOrderPaise", "int", 30000),
        (
            "deliveryFee.tiers",
            "json",
            [
                {"maxKm": 5, "feePaise": 2500},
                {"maxKm": 10, "feePaise": 4000},
                {"maxKm": 15, "feePaise": 6000},
            ],
        ),
        ("distance.maxDeliveryKm", "float", 15),
        ("distance.haversineRoadFactor", "float", 1.3),
        ("distance.mode", "str", "TWO_WHEELER"),
    ]
    conn = op.get_bind()
    for key, vtype, val in seed_settings:
        conn.execute(
            sa.text(
                "INSERT INTO settings (id, key, value_type, value_json) "
                "VALUES (gen_random_uuid(), :k, :vt, CAST(:v AS jsonb)) "
                "ON CONFLICT (key) DO NOTHING"
            ),
            {"k": key, "vt": vtype, "v": json.dumps(val)},
        )


def downgrade() -> None:
    op.drop_column("customer_addresses", "outside_area")
    op.drop_column("customer_addresses", "distance_from_lng")
    op.drop_column("customer_addresses", "distance_from_lat")
    op.drop_column("customer_addresses", "distance_computed_at")
    op.drop_column("customer_addresses", "distance_source")
    op.drop_column("customer_addresses", "distance_km")
