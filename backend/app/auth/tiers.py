from __future__ import annotations

from app.core.config import Settings

TIER_1_ROLES: frozenset[str] = frozenset({"super_admin", "finance_manager", "finance_executive"})
TIER_2_ROLES: frozenset[str] = frozenset(
    {
        "catalogue_manager",
        "support_lead",
        "support_agent",
        "operations_manager",
        "warehouse_manager",
        "order_assistant",
    }
)
TIER_3_ROLES: frozenset[str] = frozenset(
    {
        "picker",
        "packer",
        "quality_checker",
        "inventory_officer",
        "delivery_partner",
    }
)

ROLE_TO_TIER: dict[str, int] = {
    **{role: 1 for role in TIER_1_ROLES},
    **{role: 2 for role in TIER_2_ROLES},
    **{role: 3 for role in TIER_3_ROLES},
}


def get_role_tier(role_code: str) -> int:
    """Return authentication security tier (1, 2, or 3) for a staff role."""
    return ROLE_TO_TIER.get(role_code, 3)


def get_staff_timeouts(tier: int, settings: Settings) -> tuple[int, int]:
    """Return (idle_seconds, abs_seconds) for a staff tier."""
    if tier == 1:
        return settings.STAFF_TIER1_IDLE_SECONDS, settings.STAFF_TIER1_ABS_SECONDS
    if tier == 2:
        return settings.STAFF_TIER2_IDLE_SECONDS, settings.STAFF_TIER2_ABS_SECONDS
    return settings.STAFF_TIER3_IDLE_SECONDS, settings.STAFF_TIER3_ABS_SECONDS
