"""Round 3B Part 3: Fit check templates/results, installation terms, installation requests & events.

Revision ID: 0048_round3b_installations
Revises: 0047_round3b_services
"""

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0048_round3b_installations"
down_revision = "0047_round3b_services"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "fit_check_templates",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("category_code", sa.String(40), nullable=False, unique=True),
        sa.Column(
            "questions_json",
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
        "fit_check_results",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("customer_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("session_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("order_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "product_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("products.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("template_category", sa.String(40), nullable=False),
        sa.Column("template_version", sa.Integer(), nullable=False),
        sa.Column(
            "answers_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("outcome", sa.String(16), nullable=False, server_default="pass"),
        sa.Column(
            "warnings_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint("outcome IN ('pass', 'tight', 'fail')", name="fit_outcome_ck"),
    )
    op.create_index("ix_fit_check_results_prod", "fit_check_results", ["product_id", "created_at"])

    op.create_table(
        "installation_terms",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("category_code", sa.String(40), nullable=False, unique=True),
        sa.Column("brand_name", sa.String(80), nullable=True),
        sa.Column("included_text", sa.Text(), nullable=False, server_default=""),
        sa.Column("extra_charges_text", sa.Text(), nullable=False, server_default=""),
        sa.Column("sla_hours", sa.Integer(), nullable=False, server_default="48"),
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
        "installation_requests",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("request_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "order_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "order_item_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("order_items.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "product_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("products.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("brand_name", sa.String(80), nullable=False, server_default=""),
        sa.Column("preferred_date", sa.Date(), nullable=True),
        sa.Column("preferred_window", sa.String(32), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default="awaiting_brand"),
        sa.Column("brand_ticket_no", sa.String(64), nullable=True),
        sa.Column("technician_name", sa.String(120), nullable=True),
        sa.Column("technician_phone", sa.String(24), nullable=True),
        sa.Column("scheduled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sla_due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sla_breached_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("customer_rating", sa.Integer(), nullable=True),
        sa.Column("customer_feedback", sa.Text(), nullable=True),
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
            "status IN ('pending_delivery', 'awaiting_brand', 'scheduled', 'in_progress', 'completed', 'cancelled')",
            name="inst_req_status_ck",
        ),
    )
    op.create_index("ix_inst_req_cust", "installation_requests", ["customer_id", "status"])
    op.create_index("ix_inst_req_order", "installation_requests", ["order_id"])

    op.create_table(
        "installation_events",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "installation_request_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("installation_requests.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("event_type", sa.String(40), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("actor_role", sa.String(32), nullable=False),
        sa.Column(
            "payload_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index(
        "ix_inst_events_req", "installation_events", ["installation_request_id", "created_at"]
    )

    # Seed fit check templates
    fit_templates = [
        (
            "elec-tv",
            [
                {"key": "doorWidthMm", "label": "Doorway width (mm)", "type": "number", "min": 750},
                {
                    "key": "passageWidthMm",
                    "label": "Passage / stairs width (mm)",
                    "type": "number",
                    "min": 800,
                },
                {
                    "key": "wallWidthMm",
                    "label": "Wall / stand width (mm)",
                    "type": "number",
                    "min": 1100,
                },
                {
                    "key": "wallType",
                    "label": "Wall type",
                    "type": "select",
                    "options": ["Concrete / Brick", "Gypsum / Partition", "Table stand"],
                },
            ],
        ),
        (
            "elec-appliances",
            [
                {"key": "doorWidthMm", "label": "Doorway width (mm)", "type": "number", "min": 700},
                {
                    "key": "passageWidthMm",
                    "label": "Passage width (mm)",
                    "type": "number",
                    "min": 750,
                },
                {
                    "key": "spaceWidthMm",
                    "label": "Installation space width (mm)",
                    "type": "number",
                    "min": 650,
                },
                {
                    "key": "powerSocket",
                    "label": "Dedicated 16A power socket nearby?",
                    "type": "select",
                    "options": ["Yes", "No"],
                },
            ],
        ),
        (
            "default",
            [
                {"key": "doorWidthMm", "label": "Doorway width (mm)", "type": "number", "min": 700},
                {
                    "key": "passageWidthMm",
                    "label": "Passage width (mm)",
                    "type": "number",
                    "min": 750,
                },
                {
                    "key": "spaceWidthMm",
                    "label": "Room / placement width (mm)",
                    "type": "number",
                    "min": 600,
                },
            ],
        ),
    ]
    for cat, qs in fit_templates:
        op.execute(
            sa.text(
                "INSERT INTO fit_check_templates (category_code, questions_json, version, active) "
                "VALUES (:c, CAST(:q AS jsonb), 1, true) ON CONFLICT (category_code) DO NOTHING"
            ).bindparams(c=cat, q=json.dumps(qs))
        )

    # Seed installation terms
    terms = [
        (
            "elec-tv",
            "Brand Authorised",
            "Standard wall-mount or table-top setup, power-on check, and demo included free.",
            "Extra HDMI cables, concealed trunking, or masonry drilling beyond standard bracket charged by brand technician.",
            48,
        ),
        (
            "elec-appliances",
            "Brand Authorised",
            "Standard unbox, levelling, inlet/outlet hookup, and demo included free.",
            "Copper piping beyond 3m, outdoor stand, or 16A electrical point work billed directly by brand technician.",
            48,
        ),
        (
            "default",
            "Brand Authorised",
            "Standard brand-authorised installation and product demo included free.",
            "Additional plumbing/electrical/masonry accessories billed by technician per brand rate card.",
            48,
        ),
    ]
    for cat, brand, inc, ext, sla in terms:
        op.execute(
            sa.text(
                "INSERT INTO installation_terms (category_code, brand_name, included_text, extra_charges_text, sla_hours, version, active) "
                "VALUES (:c, :b, :i, :e, :s, 1, true) ON CONFLICT (category_code) DO NOTHING"
            ).bindparams(c=cat, b=brand, i=inc, e=ext, s=sla)
        )

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON fit_check_templates TO hypermart_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON fit_check_results TO hypermart_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON installation_terms TO hypermart_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON installation_requests TO hypermart_app;
            GRANT SELECT, INSERT ON installation_events TO hypermart_app;
          END IF;
        END $$;
        """
    )
    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'prevent_append_only_mutation') THEN
            CREATE TRIGGER trg_installation_events_append_only
            BEFORE UPDATE OR DELETE ON installation_events
            FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_installation_events_append_only ON installation_events")
    op.drop_table("installation_events")
    op.drop_table("installation_requests")
    op.drop_table("installation_terms")
    op.drop_table("fit_check_results")
    op.drop_table("fit_check_templates")
