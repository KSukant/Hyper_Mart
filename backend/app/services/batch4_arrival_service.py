from __future__ import annotations

import math
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models.delivery import DeliveryAssignment
from app.models.identity import CustomerAddress, Staff
from app.models.orders import Order
from app.services.notification_service import (
    enqueue_event,
    resolve_customer_notification_target,
)

# Coimbatore DC / city center reference (lat, lng) and generous 30km radius check
COIMBATORE_LAT = 11.0168
COIMBATORE_LNG = 76.9558
MAX_CBE_RADIUS_KM = 30.0


class RiderArrivedIn(BaseModel):
    note: str | None = Field(default=None, max_length=240)


class ArrivalResponseIn(BaseModel):
    response: Literal["coming_down", "leave_at_guard", "call_me"]
    note: str | None = Field(default=None, max_length=240)


class AddressPinIn(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


async def mark_rider_arrived(
    db: AsyncSession,
    *,
    order_code: str,
    staff_emp_id: str,
    payload: RiderArrivedIn,
) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    asg = await db.scalar(
        select(DeliveryAssignment)
        .where(DeliveryAssignment.order_id == order.id)
        .order_by(DeliveryAssignment.assigned_at.desc())
        .limit(1)
    )
    if asg is None:
        raise AppError("NOT_FOUND", "Delivery assignment not found", http_status=404)
    if asg.partner_id != staff_emp_id:
        raise AppError("FORBIDDEN", "Not assigned to this delivery", http_status=403)

    now = datetime.now(UTC)
    asg.arrived_at = now
    asg.arrival_note = payload.note.strip() if payload.note else None
    if not asg.guard_pass_token or (asg.guard_pass_expires_at and asg.guard_pass_expires_at < now):
        asg.guard_pass_token = secrets.token_urlsafe(18)
    asg.guard_pass_expires_at = now + timedelta(hours=2)

    cust_target = await resolve_customer_notification_target(db, order.customer_id)
    if cust_target:
        await enqueue_event(
            db,
            event_type="delivery.arrived",
            recipient_type="customer",
            recipient_id=cust_target,
            link=f"/orders/{order.order_code}",
            data={
                "message": f"Your HyperMart rider is at the gate for {order.order_code}!",
                "orderCode": order.order_code,
                "arrivedAt": now.isoformat(),
                "guardPassToken": asg.guard_pass_token,
            },
            channels=("in_app",),
            dedupe_key=f"delivery.arrived:{order.order_code}:{uuid4().hex[:8]}",
            source=order.source,
            notif_type="rider_arrived",
        )

    await db.commit()
    return {
        "orderCode": order.order_code,
        "arrivedAt": asg.arrived_at.isoformat(),
        "arrivalNote": asg.arrival_note,
        "guardPassToken": asg.guard_pass_token,
    }


async def respond_to_arrival(
    db: AsyncSession,
    *,
    order_code: str,
    customer_id: UUID,
    payload: ArrivalResponseIn,
) -> dict[str, Any]:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    asg = await db.scalar(
        select(DeliveryAssignment)
        .where(DeliveryAssignment.order_id == order.id)
        .order_by(DeliveryAssignment.assigned_at.desc())
        .limit(1)
    )
    if asg is None:
        raise AppError("NOT_FOUND", "Delivery assignment not found", http_status=404)

    asg.customer_arrival_response = payload.response
    asg.customer_arrival_note = payload.note.strip() if payload.note else None

    await enqueue_event(
        db,
        event_type="delivery.customer_response",
        recipient_type="staff",
        recipient_id=asg.partner_id,
        link=f"/delivery-partner/tasks/{order.order_code}",
        data={
            "message": f"Customer ({order.order_code}): {payload.response.replace('_', ' ')}",
            "orderCode": order.order_code,
            "response": payload.response,
        },
        channels=("in_app",),
        dedupe_key=f"delivery.cust_resp:{order.order_code}:{uuid4().hex[:8]}",
        source=order.source,
        notif_type="arrival_response",
    )

    await db.commit()
    return {
        "orderCode": order.order_code,
        "customerResponse": asg.customer_arrival_response,
        "customerNote": asg.customer_arrival_note,
    }


async def get_guard_pass(db: AsyncSession, *, order_code: str, customer_id: UUID) -> dict[str, Any]:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    asg = await db.scalar(
        select(DeliveryAssignment)
        .where(DeliveryAssignment.order_id == order.id)
        .order_by(DeliveryAssignment.assigned_at.desc())
        .limit(1)
    )
    if asg is None:
        raise AppError("NOT_FOUND", "Delivery assignment not found", http_status=404)
    now = datetime.now(UTC)
    if not asg.guard_pass_token or (asg.guard_pass_expires_at and asg.guard_pass_expires_at < now):
        asg.guard_pass_token = secrets.token_urlsafe(18)
        asg.guard_pass_expires_at = now + timedelta(hours=2)
        await db.commit()

    staff = await db.scalar(select(Staff).where(Staff.employee_id == asg.partner_id))
    return {
        "token": asg.guard_pass_token,
        "orderCode": order.order_code,
        "riderName": staff.name if staff else "HyperMart Rider",
        "arrivedAt": asg.arrived_at.isoformat() if asg.arrived_at else None,
        "customerResponse": asg.customer_arrival_response,
        "expiresAt": asg.guard_pass_expires_at.isoformat() if asg.guard_pass_expires_at else None,
    }


async def get_public_guard_pass(db: AsyncSession, *, token: str) -> dict[str, Any]:
    asg = await db.scalar(
        select(DeliveryAssignment).where(DeliveryAssignment.guard_pass_token == token)
    )
    if asg is None:
        raise AppError("NOT_FOUND", "Guard pass not found or expired", http_status=404)
    now = datetime.now(UTC)
    expired = bool(asg.guard_pass_expires_at and asg.guard_pass_expires_at < now)
    order = await db.get(Order, asg.order_id)
    staff = await db.scalar(select(Staff).where(Staff.employee_id == asg.partner_id))
    return {
        "valid": not expired and (order is not None and order.status != "cancelled"),
        "orderCode": order.order_code if order else "",
        "riderName": staff.name if staff else "HyperMart Rider",
        "riderId": asg.partner_id,
        "expiresAt": asg.guard_pass_expires_at.isoformat() if asg.guard_pass_expires_at else None,
    }


async def update_address_map_pin(
    db: AsyncSession,
    *,
    address_id: UUID,
    customer_id: UUID,
    payload: AddressPinIn,
) -> dict[str, Any]:
    addr = await db.scalar(
        select(CustomerAddress).where(
            CustomerAddress.id == address_id, CustomerAddress.customer_id == customer_id
        )
    )
    if addr is None:
        raise AppError("NOT_FOUND", "Address not found", http_status=404)
    dist = _haversine_km(COIMBATORE_LAT, COIMBATORE_LNG, payload.lat, payload.lng)
    if dist > MAX_CBE_RADIUS_KM:
        raise AppError(
            "PIN_OUTSIDE_SERVICE_AREA",
            "Map pin must be within our Coimbatore delivery area",
            http_status=422,
        )
    addr.lat = payload.lat
    addr.lng = payload.lng
    from app.services.distance_service import compute_and_save_address_distance

    await compute_and_save_address_distance(db, addr)
    await db.commit()
    return {
        "addressId": str(addr.id),
        "lat": addr.lat,
        "lng": addr.lng,
        "distanceKm": addr.distance_km,
        "distanceSource": addr.distance_source,
        "outsideArea": addr.outside_area,
    }
