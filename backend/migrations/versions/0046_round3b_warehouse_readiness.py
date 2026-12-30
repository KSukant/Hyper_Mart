"""Round 3B Part 1: Warehouse readiness, dispatch bays, zone travel times, packing checklists.

Revision ID: 0046_round3b_warehouse_readiness
Revises: 0045_round3a_b2b_quotes
"""

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0046_round3b_warehouse_readiness"
down_revision = "0045_round3a_b2b_quotes"
branch_labels = None
depends_on = None

_CHECKLIST_TEMPLATES = [
    (
        "liquid",
        [
            {
                "key": "cap_sealed",
                "label": "Cap sealed / taped",
                "icon": "droplets",
                "help": "Verify cap is tight and taped",
            },
            {
                "key": "kept_upright",
                "label": "Kept upright",
                "icon": "arrow-up",
                "help": "Place bottle upright in bag",
            },
            {
                "key": "leak_proof_bag",
                "label": "Leak-proof bag used",
                "icon": "shield",
                "help": "Seal inside leak-proof pouch",
            },
        ],
    ),
    (
        "glass_fragile",
        [
            {
                "key": "bubble_wrap",
                "label": "Bubble wrap on every glass item",
                "icon": "package",
                "help": "Wrap each glass unit individually",
            },
            {
                "key": "empty_space_filled",
                "label": "Empty space filled",
                "icon": "box",
                "help": "Pad voids so items cannot shift",
            },
            {
                "key": "fragile_sticker",
                "label": "FRAGILE sticker on the box",
                "icon": "alert-triangle",
                "help": "Affix visible FRAGILE label",
            },
        ],
    ),
    (
        "heat_sensitive",
        [
            {
                "key": "insulated_pouch",
                "label": "Insulated pouch used",
                "icon": "thermometer",
                "help": "Use thermal liner for heat-sensitive goods",
            },
            {
                "key": "away_from_hot",
                "label": "Kept away from hot items",
                "icon": "sun",
                "help": "Separate from warm/ambient items",
            },
        ],
    ),
    (
        "chilled",
        [
            {
                "key": "ice_pack_added",
                "label": "Ice pack added",
                "icon": "snowflake",
                "help": "Include chilled gel pack",
            },
            {
                "key": "insulated_bag_closed",
                "label": "Insulated bag closed",
                "icon": "lock",
                "help": "Zip/seal thermal bag completely",
            },
        ],
    ),
    (
        "frozen",
        [
            {
                "key": "two_ice_packs",
                "label": "2 ice packs added",
                "icon": "snowflake",
                "help": "Place 2 frozen packs around item",
            },
            {
                "key": "packed_last",
                "label": "Packed last, just before dispatch",
                "icon": "clock",
                "help": "Keep in freezer until bay staging",
            },
        ],
    ),
    (
        "electronics_high_value",
        [
            {
                "key": "proof_photos_done",
                "label": "Proof photos done (serial + sealed box)",
                "icon": "camera",
                "help": "Capture serial and sealed box proof",
            },
            {
                "key": "tamper_tape",
                "label": "Box sealed with tamper tape",
                "icon": "shield-check",
                "help": "Apply HyperMart tamper-evident tape",
            },
        ],
    ),
    (
        "chemical",
        [
            {
                "key": "own_sealed_bag",
                "label": "Packed in its own sealed bag",
                "icon": "flask-conical",
                "help": "Double-seal household chemicals",
            },
            {
                "key": "not_with_food",
                "label": "Not in the same bag as food",
                "icon": "ban",
                "help": "Keep strictly separate from food bags",
            },
        ],
    ),
    (
        "default",
        [
            {
                "key": "items_match_list",
                "label": "Items match the list",
                "icon": "check-square",
                "help": "Verify SKU and quantity match",
            },
            {
                "key": "bag_closed_labelled",
                "label": "Bag/box closed and labelled",
                "icon": "tag",
                "help": "Close and affix order label",
            },
        ],
    ),
]


def upgrade() -> None:
    op.add_column(
        "order_shipments", sa.Column("ready_by_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column(
        "order_shipments", sa.Column("packed_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("order_shipments", sa.Column("bay_code", sa.String(16), nullable=True))
    op.add_column(
        "order_shipments",
        sa.Column("late_alert_sent_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_order_shipments_ready_by", "order_shipments", ["ready_by_at"])

    op.create_table(
        "zone_travel_times",
        sa.Column("pincode", sa.String(10), primary_key=True),
        sa.Column("travel_minutes", sa.Integer(), nullable=False, server_default="20"),
        sa.Column("van_travel_minutes", sa.Integer(), nullable=False, server_default="30"),
        sa.Column("updated_by", sa.String(64), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint("travel_minutes > 0 AND travel_minutes <= 240", name="ztt_bike_ck"),
        sa.CheckConstraint(
            "van_travel_minutes > 0 AND van_travel_minutes <= 240", name="ztt_van_ck"
        ),
    )

    op.create_table(
        "dispatch_bays",
        sa.Column("code", sa.String(16), primary_key=True),
        sa.Column("label", sa.String(64), nullable=False),
        sa.Column(
            "rules_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("updated_by", sa.String(64), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )

    op.create_table(
        "packing_checklist_templates",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("profile", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "items_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("updated_by", sa.String(64), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )

    op.create_table(
        "package_checklist_results",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "package_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("packages.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("template_profile", sa.String(32), nullable=False),
        sa.Column("template_version", sa.Integer(), nullable=False),
        sa.Column(
            "checked_items",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("packer_id", sa.String(64), nullable=False),
        sa.Column(
            "completed_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_pkg_checklist_results_pkg", "package_checklist_results", ["package_id"])

    # Seed zone travel times from serviceable pincodes
    op.execute(
        """
        INSERT INTO zone_travel_times (pincode, travel_minutes, van_travel_minutes)
        SELECT pincode, 20, 30 FROM pincodes
        ON CONFLICT (pincode) DO NOTHING
        """
    )

    # Seed dispatch bays B1..B8
    for i in range(1, 9):
        code = f"B{i}"
        label = f"Bay {i}"
        rules = {"vehicle": "van"} if i >= 7 else {"vehicle": "bike"}
        op.execute(
            sa.text(
                "INSERT INTO dispatch_bays (code, label, rules_json, active, sort_order) "
                "VALUES (:code, :label, CAST(:rules AS jsonb), true, :sort_order) "
                "ON CONFLICT (code) DO NOTHING"
            ).bindparams(code=code, label=label, rules=json.dumps(rules), sort_order=i)
        )

    # Seed packing checklist templates
    for profile, items in _CHECKLIST_TEMPLATES:
        op.execute(
            sa.text(
                "INSERT INTO packing_checklist_templates (profile, items_json, version, active) "
                "VALUES (:profile, CAST(:items AS jsonb), 1, true) "
                "ON CONFLICT (profile) DO NOTHING"
            ).bindparams(profile=profile, items=json.dumps(items))
        )

    # Seed Warehouse readiness settings
    readiness_settings = [
        ("readiness.bufferMinutes", "int", 15),
        ("readiness.defaultTravelMinutes", "int", 20),
        ("readiness.lateAlertMinutesBefore", "int", 15),
        ("readiness.dueSoonMinutes", "int", 30),
        (
            "readiness.shifts",
            "json",
            [
                {"name": "Morning", "from": "05:00", "to": "13:00"},
                {"name": "Evening", "from": "13:00", "to": "22:00"},
            ],
        ),
    ]
    for key, vtype, val in readiness_settings:
        op.execute(
            sa.text(
                "INSERT INTO settings (key, value_type, value_json, updated_by) "
                "VALUES (:k, :vt, CAST(:v AS jsonb), 'migration') "
                "ON CONFLICT (key) DO NOTHING"
            ).bindparams(k=key, vt=vtype, v=json.dumps(val))
        )

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON zone_travel_times TO hypermart_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON dispatch_bays TO hypermart_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON packing_checklist_templates TO hypermart_app;
            GRANT SELECT, INSERT ON package_checklist_results TO hypermart_app;
          END IF;
        END $$;
        """
    )
    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'prevent_append_only_mutation') THEN
            CREATE TRIGGER trg_package_checklist_results_append_only
            BEFORE UPDATE OR DELETE ON package_checklist_results
            FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.execute(
        "DROP TRIGGER IF EXISTS trg_package_checklist_results_append_only ON package_checklist_results"
    )
    op.drop_table("package_checklist_results")
    op.drop_table("packing_checklist_templates")
    op.drop_table("dispatch_bays")
    op.drop_table("zone_travel_times")
    op.drop_index("ix_order_shipments_ready_by", table_name="order_shipments")
    op.drop_column("order_shipments", "late_alert_sent_at")
    op.drop_column("order_shipments", "bay_code")
    op.drop_column("order_shipments", "packed_at")
    op.drop_column("order_shipments", "ready_by_at")
