from __future__ import annotations

import json
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.delivery import DeliveryAssignment
from app.models.governance import AuditLog
from app.models.identity import Customer, CustomerAddress
from app.models.orders import Order


async def reveal_customer_contact(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    customer_id: UUID,
    reason: str,
) -> dict[str, Any]:
    """Return unmasked customer contact details and emit an audit_log record."""
    cleaned_reason = reason.strip()
    if len(cleaned_reason) < 3:
        raise AppError(
            code="VALIDATION_ERROR",
            message="A reason (at least 3 characters) is required to reveal customer contact",
            http_status=422,
        )

    if actor.scope != "all":
        raise AppError(
            code="FORBIDDEN",
            message="Use active delivery assignment to view recipient contact",
            http_status=403,
        )

    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    if customer is None:
        raise AppError(code="NOT_FOUND", message="Customer not found", http_status=404)

    addresses = (
        await db.scalars(select(CustomerAddress).where(CustomerAddress.customer_id == customer.id))
    ).all()

    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="customer.contact_revealed",
            entity="customer",
            entity_code=customer.customer_code,
            reason=cleaned_reason,
            after_state=json.dumps({"fields": ["full_name", "phone_e164", "email", "addresses"]}),
        )
    )
    await db.commit()

    return {
        "id": str(customer.id),
        "customerCode": customer.customer_code,
        "fullName": customer.full_name,
        "phone": customer.phone_e164,
        "email": customer.email,
        "masked": False,
        "addresses": [
            {
                "id": str(a.id),
                "label": a.label,
                "recipientName": a.recipient_name,
                "phone": a.phone_e164,
                "line1": a.line1,
                "line2": a.line2,
                "landmark": a.landmark,
                "area": a.area,
                "city": a.city,
                "state": a.state,
                "pincode": a.pincode,
            }
            for a in addresses
        ],
    }


async def get_delivery_assignment_contact(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    order_id: UUID,
) -> dict[str, Any]:
    """Return recipient phone and delivery address only for partner's active assignment."""
    assignment = await db.scalar(
        select(DeliveryAssignment).where(
            DeliveryAssignment.order_id == order_id,
            DeliveryAssignment.partner_id == actor.staff_id,
            DeliveryAssignment.status.in_(("assigned", "accepted", "out_for_delivery")),
        )
    )
    if assignment is None:
        raise AppError(code="NOT_FOUND", message="Assignment not found", http_status=404)

    order = await db.scalar(select(Order).where(Order.id == order_id))
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)

    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="delivery.contact_viewed",
            entity="order",
            entity_code=order.order_code,
            reason="Active delivery assignment",
        )
    )
    await db.commit()

    return {
        "orderId": str(order.id),
        "orderCode": order.order_code,
        "addressSnapshot": order.address_snapshot,
    }
