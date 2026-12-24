"""Round 2 Part 2: versioned return policies, order snapshots, pickup QR and checklist, exchange."""

from __future__ import annotations

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0038_round2_returns"
down_revision = "0037_round2_order_edits"
branch_labels = None
depends_on = None

_UUID = postgresql.UUID(as_uuid=True)

OLD_STATUSES = (
    "requested",
    "approved",
    "rejected",
    "pickup_assigned",
    "collected",
    "handed_to_warehouse",
    "inspected_accepted",
    "inspected_damaged",
)
NEW_STATUSES = OLD_STATUSES + (
    "pickup_scheduled",
    "picked_up",
    "qc_pending",
    "qc_passed",
    "refunded",
    "exchanged",
    "qc_failed",
    "returned_to_customer",
    "partial_refund_offered",
    "closed",
    "cancelled",
)
EVIDENCE_REASONS = ["damaged", "wrong_item", "missing_parts", "not_as_described"]


def _in(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{v}'" for v in values)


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


def rules_for(policy_type: str, window_days: int, window_hours: int | None) -> dict:
    """Map a legacy policy row to the Round 2 rules JSON."""
    base: dict = {
        "type": "returnable",
        "windowDays": window_days,
        "openedRule": "any",
        "requirements": [],
        "exchangeAllowed": False,
        "evidenceReasons": EVIDENCE_REASONS,
    }
    if policy_type in ("non_returnable", "quality_complaint_only"):
        base.update(
            type="not_returnable",
            windowDays=0,
            defectWindowHours=24 if policy_type == "quality_complaint_only" else 48,
        )
    elif policy_type == "exchange_only":
        base.update(
            type="exchange_only", requirements=["tags_attached", "unworn"], exchangeAllowed=True
        )
    elif policy_type == "returnable_if_sealed":
        base.update(openedRule="sealed_only", requirements=["sealed"])
    elif policy_type == "replacement_only":
        base.update(
            openedRule="defective_only",
            requirements=["box", "all_accessories", "serial_match", "invoice"],
        )
    else:  # returnable
        base.update(requirements=["tags_attached", "unworn"], exchangeAllowed=True)
    return base


def summary_for(rules: dict) -> str:
    t = rules["type"]
    days = rules["windowDays"]
    if t == "not_returnable":
        return f"Not returnable · report damaged or wrong items within {rules.get('defectWindowHours', 48)} hours"
    lead = "Exchange only" if t == "exchange_only" else "Returnable"
    parts = [f"{lead} within {days} days"]
    reqs = rules.get("requirements") or []
    if "tags_attached" in reqs:
        parts.append("tags must be attached")
    elif "sealed" in reqs:
        parts.append("must be sealed")
    elif "serial_match" in reqs:
        parts.append("box, accessories and serial must match")
    return " · ".join(parts)


def upgrade() -> None:
    conn = op.get_bind()

    op.create_table(
        "return_policy_versions",
        _id(),
        sa.Column("version_code", sa.String(32), nullable=False),
        sa.Column("policy_id", _UUID, nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("rules", postgresql.JSONB(), nullable=False),
        sa.Column("summary_text", sa.Text(), nullable=False),
        sa.Column("effective_from", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.String(64), nullable=False),
        *_ts(),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["policy_id"], ["return_policies.id"], ondelete="RESTRICT"),
        sa.UniqueConstraint("policy_id", "version", name="uq_return_policy_versions_pv"),
        sa.UniqueConstraint("version_code", name=op.f("uq_return_policy_versions_version_code")),
    )
    _grant("return_policy_versions", "SELECT, INSERT")

    op.add_column("return_policies", sa.Column("current_version_id", _UUID, nullable=True))
    op.create_foreign_key(
        "fk_return_policies_current_version",
        "return_policies",
        "return_policy_versions",
        ["current_version_id"],
        ["id"],
        ondelete="SET NULL",
    )

    # Existing policies become version 1.
    rows = conn.execute(
        sa.text("SELECT id, policy_type, window_days, window_hours FROM return_policies")
    ).all()
    for pid, ptype, wdays, whours in rows:
        rules = rules_for(ptype, int(wdays), whours)
        code = conn.execute(sa.text("SELECT next_business_code('RPV', 5)")).scalar_one()
        vid = conn.execute(
            sa.text(
                "INSERT INTO return_policy_versions (version_code, policy_id, version, rules, "
                "summary_text, effective_from, created_by) VALUES (:c, :p, 1, "
                "CAST(:r AS jsonb), :s, now(), 'migration') RETURNING id"
            ),
            {"c": code, "p": pid, "r": json.dumps(rules), "s": summary_for(rules)},
        ).scalar_one()
        conn.execute(
            sa.text("UPDATE return_policies SET current_version_id = :v WHERE id = :p"),
            {"v": vid, "p": pid},
        )

    # Order snapshots.
    op.add_column("order_items", sa.Column("return_policy_version_id", _UUID, nullable=True))
    op.add_column(
        "order_items", sa.Column("return_policy_snapshot", postgresql.JSONB(), nullable=True)
    )
    op.create_foreign_key(
        "fk_order_items_return_policy_version",
        "order_items",
        "return_policy_versions",
        ["return_policy_version_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.execute(
        """
        UPDATE order_items oi
           SET return_policy_version_id = v.id,
               return_policy_snapshot = jsonb_build_object(
                 'policyCode', p.policy_code, 'version', v.version,
                 'rules', v.rules, 'summary', v.summary_text)
          FROM return_policies p
          JOIN return_policy_versions v ON v.id = p.current_version_id
         WHERE p.policy_code = oi.return_policy_code
        """
    )

    op.add_column("orders", sa.Column("return_rules_ack_at", sa.DateTime(timezone=True)))
    op.add_column("orders", sa.Column("return_rules_ack_lines", postgresql.JSONB()))
    op.add_column("checkout_sessions", sa.Column("return_rules_ack_lines", postgresql.JSONB()))

    # Returns: new columns and statuses.
    op.add_column("returns", sa.Column("flow", sa.String(8), server_default="v1", nullable=False))
    op.add_column("returns", sa.Column("reason_code", sa.String(32)))
    op.add_column("returns", sa.Column("evidence_keys", postgresql.ARRAY(sa.Text())))
    op.add_column("returns", sa.Column("resolution", sa.String(16)))
    op.add_column("returns", sa.Column("refund_method", sa.String(16)))
    op.add_column("returns", sa.Column("exchange_sku_id", _UUID))
    op.add_column("returns", sa.Column("exchange_reservation_id", sa.String(64)))
    op.add_column("returns", sa.Column("exchange_state", sa.String(16)))
    op.add_column("returns", sa.Column("exchange_received_at", sa.DateTime(timezone=True)))
    op.add_column(
        "returns", sa.Column("mismatch", sa.Boolean(), server_default="false", nullable=False)
    )
    op.add_column(
        "returns", sa.Column("swap_suspected", sa.Boolean(), server_default="false", nullable=False)
    )
    op.add_column(
        "returns", sa.Column("refund_hold", sa.Boolean(), server_default="false", nullable=False)
    )
    op.add_column("returns", sa.Column("qc_result", sa.String(16), server_default="pending"))
    op.add_column("returns", sa.Column("qc_notes", sa.Text()))
    op.add_column("returns", sa.Column("qc_photos", postgresql.ARRAY(sa.Text())))
    op.add_column("returns", sa.Column("qc_by", sa.String(64)))
    op.add_column("returns", sa.Column("qc_at", sa.DateTime(timezone=True)))
    op.add_column("returns", sa.Column("qc_due_at", sa.DateTime(timezone=True)))
    op.add_column("returns", sa.Column("qc_alerted_at", sa.DateTime(timezone=True)))
    op.add_column("returns", sa.Column("picked_up_at", sa.DateTime(timezone=True)))
    op.add_column("returns", sa.Column("pickup_date", sa.Date()))
    op.add_column("returns", sa.Column("pickup_slot_code", sa.String(16)))
    op.add_column("returns", sa.Column("pickup_slot_label", sa.String(64)))
    op.add_column("returns", sa.Column("refund_id", _UUID))
    op.add_column("returns", sa.Column("partial_refund_paise", sa.BigInteger()))
    op.create_foreign_key(
        "fk_returns_exchange_sku",
        "returns",
        "skus",
        ["exchange_sku_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_returns_refund", "returns", "refunds", ["refund_id"], ["id"], ondelete="SET NULL"
    )
    op.drop_constraint("returns_status_ck", "returns", type_="check")
    op.create_check_constraint("returns_status_ck", "returns", f"status IN ({_in(NEW_STATUSES)})")
    op.create_check_constraint(
        "returns_resolution_ck",
        "returns",
        "resolution IS NULL OR resolution IN ('refund','size_exchange')",
    )
    op.create_check_constraint(
        "returns_refund_method_ck",
        "returns",
        "refund_method IS NULL OR refund_method IN ('original','wallet')",
    )
    op.create_check_constraint(
        "returns_qc_result_ck",
        "returns",
        "qc_result IS NULL OR qc_result IN ('pending','passed','failed')",
    )
    op.create_index("ix_returns_qc_queue", "returns", ["status", "qc_due_at"])

    op.add_column("return_items", sa.Column("reason_code", sa.String(32)))
    op.add_column("return_items", sa.Column("evidence_keys", postgresql.ARRAY(sa.Text())))

    op.create_table(
        "return_pickup_codes",
        _id(),
        sa.Column("return_id", _UUID, nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("short_hash", sa.String(64), nullable=False),
        sa.Column("nonce", sa.String(32), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True)),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
        *_ts(),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["return_id"], ["returns.id"], ondelete="RESTRICT"),
        sa.UniqueConstraint("token_hash", name=op.f("uq_return_pickup_codes_token_hash")),
    )
    op.create_index("ix_return_pickup_codes_short_hash", "return_pickup_codes", ["short_hash"])
    op.create_index("ix_return_pickup_codes_return", "return_pickup_codes", ["return_id"])
    _grant("return_pickup_codes", "SELECT, INSERT, UPDATE")

    op.create_table(
        "return_pickup_checks",
        _id(),
        sa.Column("return_id", _UUID, nullable=False),
        sa.Column("rider_id", sa.String(32), nullable=False),
        sa.Column("checklist", postgresql.JSONB(), nullable=False),
        sa.Column("photos", postgresql.ARRAY(sa.Text())),
        sa.Column("serial_seen", sa.String(64)),
        sa.Column("serial_match", sa.Boolean()),
        sa.Column("mismatch", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("mismatch_note", sa.Text()),
        sa.Column("customer_handover_at", sa.DateTime(timezone=True)),
        sa.Column("handover_method", sa.String(16)),
        sa.Column("receipt_key", sa.String(255)),
        *_ts()[:1],
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["return_id"], ["returns.id"], ondelete="RESTRICT"),
        sa.CheckConstraint(
            "handover_method IS NULL OR handover_method IN ('customer_app','otp')",
            name="return_pickup_checks_method_ck",
        ),
    )
    op.create_index(
        "ix_return_pickup_checks_return", "return_pickup_checks", ["return_id", "created_at"]
    )
    _grant("return_pickup_checks", "SELECT, INSERT")


def downgrade() -> None:
    op.drop_index("ix_return_pickup_checks_return", table_name="return_pickup_checks")
    op.drop_table("return_pickup_checks")
    op.drop_index("ix_return_pickup_codes_return", table_name="return_pickup_codes")
    op.drop_index("ix_return_pickup_codes_short_hash", table_name="return_pickup_codes")
    op.drop_table("return_pickup_codes")
    op.drop_column("return_items", "evidence_keys")
    op.drop_column("return_items", "reason_code")
    op.drop_index("ix_returns_qc_queue", table_name="returns")
    op.drop_constraint("returns_qc_result_ck", "returns", type_="check")
    op.drop_constraint("returns_refund_method_ck", "returns", type_="check")
    op.drop_constraint("returns_resolution_ck", "returns", type_="check")
    op.drop_constraint("returns_status_ck", "returns", type_="check")
    v2 = "SELECT id FROM returns WHERE flow = 'v2'"
    op.execute(f"UPDATE refunds SET return_id = NULL WHERE return_id IN ({v2})")
    op.execute(f"DELETE FROM return_inspections WHERE return_id IN ({v2})")
    op.execute(f"DELETE FROM return_items WHERE return_id IN ({v2})")
    op.execute("DELETE FROM returns WHERE flow = 'v2'")
    op.create_check_constraint("returns_status_ck", "returns", f"status IN ({_in(OLD_STATUSES)})")
    op.drop_constraint("fk_returns_refund", "returns", type_="foreignkey")
    op.drop_constraint("fk_returns_exchange_sku", "returns", type_="foreignkey")
    for col in (
        "partial_refund_paise", "refund_id", "pickup_slot_label", "pickup_slot_code", "pickup_date",
        "picked_up_at", "qc_alerted_at", "qc_due_at", "qc_at", "qc_by", "qc_photos", "qc_notes",
        "qc_result", "refund_hold", "swap_suspected", "mismatch", "exchange_received_at",
        "exchange_state", "exchange_reservation_id", "exchange_sku_id", "refund_method",
        "resolution", "evidence_keys", "reason_code", "flow",
    ):  # fmt: skip
        op.drop_column("returns", col)
    op.drop_column("checkout_sessions", "return_rules_ack_lines")
    op.drop_column("orders", "return_rules_ack_lines")
    op.drop_column("orders", "return_rules_ack_at")
    op.drop_constraint("fk_order_items_return_policy_version", "order_items", type_="foreignkey")
    op.drop_column("order_items", "return_policy_snapshot")
    op.drop_column("order_items", "return_policy_version_id")
    op.drop_constraint("fk_return_policies_current_version", "return_policies", type_="foreignkey")
    op.drop_column("return_policies", "current_version_id")
    op.drop_table("return_policy_versions")
