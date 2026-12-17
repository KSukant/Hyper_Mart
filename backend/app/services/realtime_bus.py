from __future__ import annotations

import json
import logging
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any

from redis.asyncio import Redis

logger = logging.getLogger("hypermart.realtime")

EVENTS_CHANNEL = "hm:events"


async def publish_realtime_event(
    redis: Redis | None,
    *,
    event: str,
    customer_code: str | None = None,
    target_role: str | None = None,
    target_user: str | None = None,
    warehouse_code: str | None = None,
    order_code: str | None = None,
    entity_code: str | None = None,
    extra: dict[str, Any] | None = None,
) -> None:
    """Publish a lightweight, PII-free realtime event to Redis pub/sub."""
    if redis is None:
        return
    payload: dict[str, Any] = {
        "event": event,
        "at": datetime.now(UTC).isoformat(),
    }
    if customer_code:
        payload["customerCode"] = customer_code
    if target_role:
        payload["targetRole"] = target_role
    if target_user:
        payload["targetUser"] = target_user
    if warehouse_code:
        payload["warehouseCode"] = warehouse_code
    if order_code:
        payload["orderCode"] = order_code
    if entity_code:
        payload["entityCode"] = entity_code
    if extra:
        payload["meta"] = extra
    try:
        await redis.publish(EVENTS_CHANNEL, json.dumps(payload))
    except Exception as exc:  # pragma: no cover - best-effort after commit
        logger.warning("Failed publishing realtime event %s: %s", event, type(exc).__name__)


def event_visible_to_customer(payload: dict[str, Any], customer_code: str) -> bool:
    """Return True iff the event belongs to the authenticated customer."""
    return payload.get("customerCode") == customer_code


def event_visible_to_staff(
    payload: dict[str, Any],
    *,
    employee_id: str,
    role_code: str,
    warehouse_code: str | None,
    permissions: Mapping[str, str],
) -> bool:
    """Filter realtime events by staff role, warehouse scope, and permissions."""
    if payload.get("targetUser") and payload.get("targetUser") == employee_id:
        return True
    target_role = payload.get("targetRole")
    if target_role:
        if role_code not in (target_role, "super_admin", "admin"):
            return False
    elif payload.get("customerCode") and not target_role:
        # Customer-private notifications without a staff target are never broadcast to staff
        return False

    ev_wh = payload.get("warehouseCode")
    if (
        ev_wh
        and role_code
        not in (
            "super_admin",
            "admin",
            "operations_manager",
            "finance_manager",
            "finance_executive",
            "support_agent",
            "support_lead",
        )
        and warehouse_code
        and ev_wh != warehouse_code
    ):
        return False

    # Permission checks for domain-level streams
    ev = str(payload.get("event") or "")
    if ev.startswith("refund.") or ev.startswith("cod."):
        return any(
            p in permissions
            for p in (
                "refund.prepare",
                "refund.approve",
                "refund.release",
                "cod.deposit.verify",
                "cod.settlement.approve",
                "cod.deposit.submit",
            )
        ) or role_code in ("super_admin", "admin")
    if ev.startswith("inventory."):
        return any(
            p in permissions
            for p in ("stock.receive", "stock.adjust.request", "stock.adjust.approve")
        ) or role_code in ("super_admin", "admin")
    return True
