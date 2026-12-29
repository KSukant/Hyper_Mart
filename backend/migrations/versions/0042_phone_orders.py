"""Phone orders ("Order on call"): role/order/session/customer columns, OTPs, payment links."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from app.models.enums import ORDER_SOURCES, ORDER_STATUSES, sql_in

revision = "0042_phone_orders"
down_revision = "0041_waitlist_rent"
branch_labels = None
depends_on = None

_UUID = postgresql.UUID(as_uuid=True)


def _base() -> list[sa.Column]:  # type: ignore[type-arg]
    return [
        sa.Column("id", _UUID, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    ]


def upgrade() -> None:
    # 1. orders: phone source, awaiting_payment status, staff attribution, confirmation, verbal notes
    op.add_column(
        "orders",
        sa.Column(
            "created_by_staff_id",
            _UUID,
            sa.ForeignKey("staff.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "orders",
        sa.Column("phone_confirmed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("orders", sa.Column("phone_confirm_method", sa.String(16), nullable=True))
    op.add_column(
        "orders", sa.Column("verbal_notes", postgresql.JSONB(astext_type=sa.Text()), nullable=True)
    )
    op.create_index("ix_orders_created_by_staff", "orders", ["created_by_staff_id", "created_at"])

    op.drop_constraint("orders_source_ck", "orders", type_="check")
    op.create_check_constraint("orders_source_ck", "orders", f"source IN ({sql_in(ORDER_SOURCES)})")
    op.drop_constraint("orders_status_ck", "orders", type_="check")
    op.create_check_constraint(
        "orders_status_ck", "orders", f"status IN ({sql_in(ORDER_STATUSES)})"
    )

    # 2. checkout_sessions: staff attribution
    op.add_column(
        "checkout_sessions",
        sa.Column(
            "created_by_staff_id",
            _UUID,
            sa.ForeignKey("staff.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )

    # 3. customers: created_via & verbal terms ack
    op.add_column(
        "customers",
        sa.Column("created_via", sa.String(16), nullable=False, server_default="self"),
    )
    op.add_column(
        "customers",
        sa.Column(
            "created_by_staff_id",
            _UUID,
            sa.ForeignKey("staff.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "customers",
        sa.Column("terms_ack_method", sa.String(16), nullable=False, server_default="app"),
    )
    op.add_column(
        "customers",
        sa.Column(
            "terms_ack_staff_id",
            _UUID,
            sa.ForeignKey("staff.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )

    # 4. phone_order_otps
    op.create_table(
        "phone_order_otps",
        *_base(),
        sa.Column(
            "session_id",
            _UUID,
            sa.ForeignKey("checkout_sessions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "customer_id",
            _UUID,
            sa.ForeignKey("customers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("code_hash", sa.String(128), nullable=False),
        sa.Column("sent_to", sa.String(64), nullable=False),
        sa.Column("channel", sa.String(16), nullable=False, server_default="sms"),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(16), nullable=False, server_default="sent"),
        sa.Column(
            "created_by_staff_id",
            _UUID,
            sa.ForeignKey("staff.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_phone_order_otps_session_created",
        "phone_order_otps",
        ["session_id", "created_at"],
    )
    op.create_index(
        "ix_phone_order_otps_customer_created",
        "phone_order_otps",
        ["customer_id", "created_at"],
    )

    # 5. payment_links
    op.create_table(
        "payment_links",
        *_base(),
        sa.Column("link_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "order_id",
            _UUID,
            sa.ForeignKey("orders.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("token_hash", sa.String(128), nullable=False, unique=True),
        sa.Column("amount_paise", sa.BigInteger(), nullable=False),
        sa.Column("purpose", sa.String(24), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="active"),
        sa.Column("razorpay_order_id", sa.String(64), nullable=True),
        sa.Column(
            "created_by_staff_id",
            _UUID,
            sa.ForeignKey("staff.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "sent_via",
            postgresql.ARRAY(sa.Text()),
            nullable=False,
            server_default=sa.text("ARRAY[]::text[]"),
        ),
        sa.Column("paid_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_payment_links_order", "payment_links", ["order_id"])
    op.create_index("ix_payment_links_status_expires", "payment_links", ["status", "expires_at"])

    # 6. Grants for hypermart_app
    op.execute(
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') "
        "THEN GRANT SELECT, INSERT, UPDATE ON phone_order_otps, payment_links "
        "TO hypermart_app; END IF; END $$;"
    )


def downgrade() -> None:
    op.drop_index("ix_payment_links_status_expires", table_name="payment_links")
    op.drop_index("ix_payment_links_order", table_name="payment_links")
    op.drop_table("payment_links")
    op.drop_index("ix_phone_order_otps_customer_created", table_name="phone_order_otps")
    op.drop_index("ix_phone_order_otps_session_created", table_name="phone_order_otps")
    op.drop_table("phone_order_otps")
    op.drop_column("customers", "terms_ack_staff_id")
    op.drop_column("customers", "terms_ack_method")
    op.drop_column("customers", "created_by_staff_id")
    op.drop_column("customers", "created_via")
    op.drop_column("checkout_sessions", "created_by_staff_id")
    op.drop_index("ix_orders_created_by_staff", table_name="orders")
    op.drop_column("orders", "verbal_notes")
    op.drop_column("orders", "phone_confirm_method")
    op.drop_column("orders", "phone_confirmed_at")
    op.drop_column("orders", "created_by_staff_id")
