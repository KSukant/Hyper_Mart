"""phase7_notifications_jobs

Revision ID: 0013_phase7_notifications_jobs
Revises: 0012_phase5f_refund_sources
Create Date: 2026-12-17 10:15:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0013_phase7_notifications_jobs"
down_revision: str | Sequence[str] | None = "0012_phase5f_refund_sources"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("notifications", sa.Column("warehouse_code", sa.String(length=32), nullable=True))
    op.add_column("notifications", sa.Column("event_type", sa.String(length=64), nullable=True))
    op.add_column("notifications", sa.Column("entity_code", sa.String(length=64), nullable=True))

    op.create_table(
        "notification_outbox",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("event_type", sa.String(length=64), nullable=False),
        sa.Column("recipient_type", sa.String(length=16), nullable=False),
        sa.Column("recipient_id", sa.String(length=64), nullable=True),
        sa.Column("target_role", sa.String(length=32), nullable=True),
        sa.Column("warehouse_code", sa.String(length=32), nullable=True),
        sa.Column("channel", sa.String(length=16), nullable=False),
        sa.Column("template_key", sa.String(length=64), nullable=False),
        sa.Column("template_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("language", sa.String(length=8), nullable=False, server_default="en"),
        sa.Column("data_json", postgresql.JSONB(), nullable=False, server_default="{}"),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="queued"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("max_attempts", sa.Integer(), nullable=False, server_default="5"),
        sa.Column(
            "next_attempt_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("dedupe_key", sa.String(length=160), nullable=False, unique=True),
        sa.Column("source", sa.String(length=16), nullable=False, server_default="real"),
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
        sa.CheckConstraint(
            "channel IN ('in_app', 'sms', 'email')", name="notification_outbox_channel_ck"
        ),
        sa.CheckConstraint(
            "status IN ('queued', 'sent', 'failed', 'dead')",
            name="notification_outbox_status_ck",
        ),
        sa.CheckConstraint(
            "recipient_type IN ('customer', 'staff', 'role')",
            name="notification_outbox_recipient_type_ck",
        ),
        sa.CheckConstraint(
            "source IN ('real', 'sample')",
            name="notification_outbox_source_ck",
        ),
    )
    op.create_index(
        "ix_notification_outbox_status_next",
        "notification_outbox",
        ["status", "next_attempt_at"],
    )

    op.create_table(
        "notification_preferences",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "customer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("customers.id"),
            nullable=False,
            unique=True,
        ),
        sa.Column("marketing_enabled", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("reminders_enabled", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("email_enabled", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column("language", sa.String(length=8), nullable=False, server_default="en"),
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
    )

    op.create_table(
        "job_runs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("job_name", sa.String(length=64), nullable=False, unique=True),
        sa.Column("last_started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="ok"),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("last_result_json", postgresql.JSONB(), nullable=True),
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
        sa.CheckConstraint("status IN ('running', 'ok', 'error')", name="job_runs_status_ck"),
    )

    op.execute(
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') "
        "THEN GRANT SELECT, INSERT, UPDATE, DELETE ON notification_outbox, notification_preferences, job_runs TO hypermart_app; "
        "END IF; END $$;"
    )


def downgrade() -> None:
    op.drop_table("job_runs")
    op.drop_table("notification_preferences")
    op.drop_index("ix_notification_outbox_status_next", table_name="notification_outbox")
    op.drop_table("notification_outbox")
    op.drop_column("notifications", "entity_code")
    op.drop_column("notifications", "event_type")
    op.drop_column("notifications", "warehouse_code")
