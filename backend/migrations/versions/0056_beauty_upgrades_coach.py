"""Routine Coach: routine_step_rules, active_intro_plans, skin_checkins, coach.* settings.

Revision ID: 0056_beauty_upgrades_coach
Revises: 0055_beauty_upgrades_heat
Create Date: 2026-12-30
"""

from __future__ import annotations

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0056_beauty_upgrades_coach"
down_revision = "0055_beauty_upgrades_heat"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "routine_step_rules",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("step_key", sa.String(48), nullable=False, unique=True),
        sa.Column("label", sa.String(80), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="10"),
        sa.Column("time_of_day", sa.String(16), nullable=False, server_default="both"),
        sa.Column("wait_minutes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "required_after_keys",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("tip_text", sa.Text(), nullable=False, server_default=""),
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
    )

    op.create_table(
        "active_intro_plans",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("active_key", sa.String(48), nullable=False, unique=True),
        sa.Column("label", sa.String(80), nullable=False),
        sa.Column(
            "week1_days",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text('\'["Mon","Thu"]\'::jsonb'),
        ),
        sa.Column(
            "week2_days",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text('\'["Mon","Wed","Fri"]\'::jsonb'),
        ),
        sa.Column(
            "week3_days",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text('\'["Mon","Wed","Fri","Sun"]\'::jsonb'),
        ),
        sa.Column("checkin_days", sa.Integer(), nullable=False, server_default="14"),
        sa.Column("guidance", sa.Text(), nullable=False, server_default=""),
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
    )

    op.create_table(
        "skin_checkins",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("item_id", sa.String(64), nullable=False),
        sa.Column("product_slug", sa.String(160), nullable=False),
        sa.Column("feeling", sa.String(24), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column(
            "checked_at",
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
        sa.CheckConstraint(
            "feeling IN ('great','mild_tingle','irritated')",
            name="skin_checkins_feeling_ck",
        ),
    )

    rules = [
        ("cleanser", "Cleanser", 10, "both", 0, [], "Start with a gentle cleanser before actives."),
        ("toner", "Toner / Essence", 20, "both", 1, [], "Pat toner onto damp skin."),
        (
            "serum",
            "Treatment Serum",
            30,
            "both",
            2,
            [],
            "Apply actives on clean dry skin and wait 2 min.",
        ),
        (
            "moisturiser",
            "Moisturiser",
            40,
            "both",
            1,
            ["serum"],
            "Seal in actives with a barrier moisturiser.",
        ),
        (
            "sunscreen",
            "Sunscreen SPF 30+",
            50,
            "am",
            0,
            ["serum", "moisturiser"],
            "Finish every AM routine with broad-spectrum SPF.",
        ),
    ]
    for sk, lbl, so, tod, wm, req, tip in rules:
        op.execute(
            sa.text(
                "INSERT INTO routine_step_rules (step_key, label, sort_order, time_of_day, wait_minutes, required_after_keys, tip_text) "
                "VALUES (:sk, :lbl, :so, :tod, :wm, CAST(:req AS jsonb), :tip) "
                "ON CONFLICT (step_key) DO NOTHING"
            ).bindparams(sk=sk, lbl=lbl, so=so, tod=tod, wm=wm, req=json.dumps(req), tip=tip)
        )

    plans = [
        (
            "retinol",
            "Retinol (PM)",
            ["Mon", "Thu"],
            ["Mon", "Wed", "Fri"],
            ["Mon", "Wed", "Fri", "Sun"],
            14,
            "Start 2 nights/week with moisturiser sandwich; PM only.",
        ),
        (
            "retinal",
            "Retinaldehyde (PM)",
            ["Mon", "Thu"],
            ["Mon", "Wed", "Fri"],
            ["Mon", "Wed", "Fri", "Sun"],
            14,
            "Introduce slowly 2 nights/week; avoid pairing with AHA/BHA.",
        ),
        (
            "aha",
            "AHA Exfoliant (PM)",
            ["Tue", "Fri"],
            ["Tue", "Thu", "Sat"],
            ["Tue", "Thu", "Sat"],
            14,
            "Use 2 nights/week at first; always wear SPF next morning.",
        ),
        (
            "bha",
            "BHA Salicylic Acid",
            ["Wed", "Sat"],
            ["Mon", "Wed", "Sat"],
            ["Mon", "Wed", "Fri", "Sat"],
            14,
            "Start twice weekly on congestion-prone zones.",
        ),
    ]
    for ak, lbl, w1, w2, w3, cd, gd in plans:
        op.execute(
            sa.text(
                "INSERT INTO active_intro_plans (active_key, label, week1_days, week2_days, week3_days, checkin_days, guidance) "
                "VALUES (:ak, :lbl, CAST(:w1 AS jsonb), CAST(:w2 AS jsonb), CAST(:w3 AS jsonb), :cd, :gd) "
                "ON CONFLICT (active_key) DO NOTHING"
            ).bindparams(
                ak=ak,
                lbl=lbl,
                w1=json.dumps(w1),
                w2=json.dumps(w2),
                w3=json.dumps(w3),
                cd=cd,
                gd=gd,
            )
        )

    coach_settings = [
        ("coach.quietAfterHour", "int", 22),
        ("coach.maxRemindersPerDay", "int", 1),
        ("coach.defaultReminderHour", "int", 21),
    ]
    for k, vt, val in coach_settings:
        op.execute(
            sa.text(
                "INSERT INTO settings (key, value_type, value_json, updated_by) "
                "VALUES (:k, :vt, CAST(:v AS jsonb), 'migration_0056') ON CONFLICT (key) DO NOTHING"
            ).bindparams(k=k, vt=vt, v=json.dumps(val))
        )

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON routine_step_rules, active_intro_plans, skin_checkins TO hypermart_app;
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_table("skin_checkins")
    op.drop_table("active_intro_plans")
    op.drop_table("routine_step_rules")
