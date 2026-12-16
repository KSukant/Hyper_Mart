from __future__ import annotations

from typing import Any

from app.core.security import mask_phone
from app.models.identity import Customer, CustomerAddress


def mask_email(email: str | None) -> str | None:
    """Mask an email address (e.g. pr***@example.com)."""
    if not email or "@" not in email:
        return None
    local, domain = email.split("@", 1)
    prefix = local[:2] if len(local) >= 2 else local[:1]
    return f"{prefix}***@{domain}"


def mask_name(full_name: str | None) -> str:
    """Mask a full name to first name + last initial (e.g. Priya S.)."""
    if not full_name:
        return ""
    parts = [p for p in full_name.strip().split() if p]
    if not parts:
        return ""
    if len(parts) == 1:
        return parts[0]
    return f"{parts[0]} {parts[-1][0].upper()}."


def mask_address(area: str, pincode: str) -> str:
    """Return area and pincode only (hides street/house line1, line2, landmark)."""
    return f"{area}, {pincode}"


def mask_customer_summary(
    customer: Customer,
    default_address: CustomerAddress | None = None,
) -> dict[str, Any]:
    """Build a default masked customer summary for staff responses."""
    data: dict[str, Any] = {
        "id": str(customer.id),
        "customerCode": customer.customer_code,
        "name": mask_name(customer.full_name),
        "phone": mask_phone(customer.phone_e164),
        "email": mask_email(customer.email),
        "masked": True,
    }
    if default_address is not None:
        data["address"] = mask_address(default_address.area, default_address.pincode)
    return data
