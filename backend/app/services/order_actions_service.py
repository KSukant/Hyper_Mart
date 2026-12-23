"""Order action permissions, ICS calendar, public share links, and slot/address changes."""

from __future__ import annotations

import json
import secrets
from datetime import UTC, date, datetime, time, timedelta
from hashlib import sha256
from typing import Any
from uuid import UUID
from app.core.time import IST as _IST

from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.catalogue import Product, Sku
from app.models.delivery import DeliveryAssignment
from app.models.governance import AuditLog
from app.models.idempotency import IdempotencyKey
from app.models.identity import Customer, CustomerAddress, Staff
from app.models.locations import DeliverySlot
from app.models.orders import Order, OrderItem, OrderShareLink, OrderStatusHistory
from app.models.shipments import OrderShipment
from app.models.subscriptions import SubscriptionRun
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.pricing_engine import get_effective_settings
from app.services.serviceability import (
    release_slot_capacity,
    require_serviceable,
    reserve_slot_capacity,
)

# IST timezone imported from app.core.time

PRE_PACK_CHANGE_STATUSES = ("placed", "confirmed", "on_hold", "released", "picking", "picked")


def _parse_hhmm(raw: str | None, default_h: int, default_m: int) -> time:
    if not raw or ":" not in raw:
        return time(default_h, default_m)
    parts = raw.strip().split(":", 1)
    try:
        return time(int(parts[0]), int(parts[1]))
    except ValueError:
        return time(default_h, default_m)


def _format_ist(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    base = dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    return base.astimezone(_IST).strftime("%d %b %Y, %I:%M %p IST")


async def compute_order_actions(
    db: AsyncSession,
    *,
    order: Order,
    items: list[OrderItem] | None = None,
    cancel_statuses: tuple[str, ...] = ("placed", "confirmed", "on_hold"),
) -> dict[str, Any]:
    if items is None:
        items = list(
            (await db.execute(select(OrderItem).where(OrderItem.order_id == order.id)))
            .scalars()
            .all()
        )
    has_weighted = any(bool(oi.sold_by_weight) for oi in items)
    sub_run = await db.scalar(
        select(SubscriptionRun.id).where(SubscriptionRun.order_code == order.order_code).limit(1)
    )
    is_subscription = sub_run is not None

    # 1. Calendar
    if order.status in ("delivered", "cancelled", "returned_to_warehouse"):
        cal = {"allowed": False, "reason": "Available only for active scheduled orders"}
    elif order.slot_date is None or not order.slot_code:
        cal = {"allowed": False, "reason": "No delivery slot scheduled"}
    else:
        cal = {"allowed": True}

    # 2. Share tracking
    if order.status == "cancelled":
        share = {"allowed": False, "reason": "Order is cancelled"}
    else:
        share = {"allowed": True}

    # 3. Change slot/address
    if order.status == "cancelled":
        change = {"allowed": False, "reason": "Order is cancelled"}
    elif order.status == "delivered":
        change = {"allowed": False, "reason": "Already delivered"}
    elif order.status in PRE_PACK_CHANGE_STATUSES:
        change = {"allowed": True, "isSubscription": is_subscription}
    else:
        change = {"allowed": False, "reason": "Your order is packed – contact us for changes"}

    # 4. Cancel
    if order.status == "cancelled":
        cancel = {"allowed": False, "reason": "Order is already cancelled"}
    elif order.status == "delivered":
        cancel = {"allowed": False, "reason": "Already delivered"}
    elif order.status in cancel_statuses:
        cancel = {"allowed": True, "isSubscription": is_subscription}
    else:
        cancel = {"allowed": False, "reason": "Your order is packed – contact us for changes"}

    # 5. Invoice PDF
    if order.status == "cancelled":
        invoice = {"allowed": False, "reason": "Order is cancelled"}
    elif order.payment_method == "cod" and order.status != "delivered":
        invoice = {"allowed": False, "reason": "Available after COD delivery"}
    elif order.payment_method != "cod" and order.payment_status != "successful":
        invoice = {"allowed": False, "reason": "Available after payment confirmation"}
    elif has_weighted and order.status in (
        "placed",
        "confirmed",
        "on_hold",
        "released",
        "picking",
        "picked",
        "packing",
    ):
        invoice = {"allowed": False, "reason": "Available after packing (final weights)"}
    elif not order.invoice_no:
        invoice = {"allowed": False, "reason": "Available after packing"}
    else:
        invoice = {"allowed": True}

    # 6. Help
    help_action = {"allowed": True}

    return {
        "calendar": cal,
        "share": share,
        "change": change,
        "cancel": cancel,
        "invoice": invoice,
        "help": help_action,
    }


def _ics_escape(val: str) -> str:
    return val.replace("\\", "\\\\").replace(",", "\\,").replace(";", "\\;").replace("\n", "\\n")


async def generate_order_ics_v2(
    db: AsyncSession,
    *,
    customer_id: UUID,
    order_code: str,
    base_url: str = "",
) -> str:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status in ("delivered", "cancelled", "returned_to_warehouse"):
        raise AppError(
            "CALENDAR_NOT_ALLOWED",
            "Calendar invite is only available for active orders",
            http_status=409,
        )

    items_count = len(
        (await db.execute(select(OrderItem.id).where(OrderItem.order_id == order.id))).all()
    )
    shipments = list(
        (
            await db.execute(
                select(OrderShipment)
                .where(OrderShipment.order_id == order.id)
                .order_by(OrderShipment.shipment_code.asc())
            )
        )
        .scalars()
        .all()
    )
    slots = {s.slot_code: s for s in (await db.execute(select(DeliverySlot))).scalars().all()}

    addr = order.address_snapshot or {}
    loc_parts = [
        str(addr.get("area") or ""),
        str(addr.get("city") or ""),
        str(addr.get("pincode") or ""),
    ]
    location_str = _ics_escape(", ".join(p for p in loc_parts if p) or "Coimbatore")
    track_link = (
        f"{base_url.rstrip('/')}/orders/{order.order_code}"
        if base_url
        else f"/orders/{order.order_code}"
    )
    dt_stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//HyperMart//Delivery Slot//EN",
        "CALSCALE:GREGORIAN",
        "BEGIN:VTIMEZONE",
        "TZID:Asia/Kolkata",
        "BEGIN:STANDARD",
        "DTSTART:19700101T000000",
        "TZOFFSETFROM:+0530",
        "TZOFFSETTO:+0530",
        "TZNAME:IST",
        "END:STANDARD",
        "END:VTIMEZONE",
    ]

    targets: list[tuple[str, date, str, str | None]] = []
    if len(shipments) > 1:
        for sh in shipments:
            targets.append(
                (
                    f"{order.order_code}-{sh.shipment_code}",
                    sh.slot_date,
                    sh.slot_code,
                    sh.shipment_type,
                )
            )
    else:
        targets.append((order.order_code, order.slot_date, order.slot_code, None))

    for uid_prefix, s_date, s_code, sh_type in targets:
        slot = slots.get(s_code)
        t_from = slot.from_time if slot else time(9, 0)
        t_to = slot.to_time if slot else time(11, 0)
        dt_start = datetime.combine(s_date, t_from, tzinfo=_IST).strftime("%Y%m%dT%H%M%S")
        dt_end = datetime.combine(s_date, t_to, tzinfo=_IST).strftime("%Y%m%dT%H%M%S")
        suffix = f" ({sh_type.upper()})" if sh_type else ""
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:{uid_prefix}@hypermart.local",
                f"DTSTAMP:{dt_stamp}",
                f"DTSTART;TZID=Asia/Kolkata:{dt_start}",
                f"DTEND;TZID=Asia/Kolkata:{dt_end}",
                f"SUMMARY:{_ics_escape(f'HyperMart delivery · {order.order_code}{suffix}')}",
                f"LOCATION:{location_str}",
                f"DESCRIPTION:{_ics_escape(f'{items_count} item(s) · Track: {track_link}')}",
                "BEGIN:VALARM",
                "TRIGGER:-PT30M",
                "ACTION:DISPLAY",
                "DESCRIPTION:HyperMart delivery in 30 minutes",
                "END:VALARM",
                "END:VEVENT",
            ]
        )

    lines.extend(["END:VCALENDAR", ""])
    return "\r\n".join(lines)


async def get_or_create_share_link(
    db: AsyncSession,
    *,
    customer_id: UUID,
    customer_code: str,
    order_code: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status == "cancelled":
        raise AppError("SHARE_NOT_ALLOWED", "Cancelled orders cannot be shared", http_status=409)

    existing = await db.scalar(
        select(OrderShareLink).where(
            OrderShareLink.order_id == order.id,
            OrderShareLink.revoked_at.is_(None),
            OrderShareLink.expires_at > now,
        )
    )
    if existing is not None:
        return {
            "token": existing.token,
            "orderCode": order.order_code,
            "expiresAt": existing.expires_at.isoformat(),
            "viewCount": existing.view_count,
        }

    max_exp = now + timedelta(days=7)
    if order.status == "delivered":
        deliv_hist = await db.scalar(
            select(OrderStatusHistory.at)
            .where(
                OrderStatusHistory.order_id == order.id, OrderStatusHistory.to_status == "delivered"
            )
            .order_by(OrderStatusHistory.at.desc())
            .limit(1)
        )
        ref = deliv_hist or now
        exp = min(max_exp, ref + timedelta(hours=24))
    else:
        exp = max_exp

    token = secrets.token_urlsafe(32)
    link = OrderShareLink(
        token=token,
        order_id=order.id,
        created_by=customer_code,
        expires_at=exp,
    )
    db.add(link)
    await db.flush()
    return {
        "token": link.token,
        "orderCode": order.order_code,
        "expiresAt": link.expires_at.isoformat(),
        "viewCount": 0,
    }


async def revoke_share_link(
    db: AsyncSession,
    *,
    customer_id: UUID,
    order_code: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    rows = list(
        (
            await db.execute(
                select(OrderShareLink).where(
                    OrderShareLink.order_id == order.id,
                    OrderShareLink.revoked_at.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )
    for row in rows:
        row.revoked_at = now
    await db.flush()
    return {"revoked": len(rows), "orderCode": order.order_code}


async def get_public_tracking_by_token(
    db: AsyncSession,
    *,
    token: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    link = await db.scalar(select(OrderShareLink).where(OrderShareLink.token == token))
    if link is None:
        raise AppError("NOT_FOUND", "Tracking link not found", http_status=404)
    if link.revoked_at is not None or link.expires_at <= now:
        raise AppError(
            "TRACK_LINK_EXPIRED",
            "This tracking link has expired or been stopped by the sender.",
            http_status=410,
        )

    order = await db.scalar(select(Order).where(Order.id == link.order_id))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    link.view_count += 1
    await db.flush()

    slot = await db.scalar(select(DeliverySlot).where(DeliverySlot.slot_code == order.slot_code))
    items_count = len(
        (
            await db.execute(
                select(OrderItem.id).where(
                    OrderItem.order_id == order.id, OrderItem.item_status != "cancelled"
                )
            )
        ).all()
    )
    history = list(
        (
            await db.execute(
                select(OrderStatusHistory)
                .where(OrderStatusHistory.order_id == order.id)
                .order_by(OrderStatusHistory.at.asc())
            )
        )
        .scalars()
        .all()
    )
    shipments = list(
        (
            await db.execute(
                select(OrderShipment)
                .where(OrderShipment.order_id == order.id)
                .order_by(OrderShipment.shipment_code.asc())
            )
        )
        .scalars()
        .all()
    )

    rider_first_name: str | None = None
    if order.status == "out_for_delivery":
        asg = await db.scalar(
            select(DeliveryAssignment)
            .where(DeliveryAssignment.order_id == order.id, DeliveryAssignment.status != "rejected")
            .order_by(DeliveryAssignment.created_at.desc())
        )
        if asg:
            st = await db.scalar(select(Staff).where(Staff.employee_id == asg.partner_id))
            if st and st.name:
                rider_first_name = st.name.strip().split()[0]

    eta_text = (
        "Out for delivery now"
        if order.status == "out_for_delivery"
        else (
            "Delivered"
            if order.status == "delivered"
            else f"{order.slot_date.isoformat()} · {slot.label if slot else order.slot_code}"
        )
    )

    return {
        "orderCode": order.order_code,
        "status": order.status,
        "slot": {
            "date": order.slot_date.isoformat(),
            "code": order.slot_code,
            "label": slot.label if slot else order.slot_code,
        },
        "etaText": eta_text,
        "riderFirstName": rider_first_name,
        "itemsCount": items_count,
        "timeline": [
            {
                "status": h.to_status,
                "at": h.at.isoformat(),
                "atIst": _format_ist(h.at),
            }
            for h in history
        ],
        "shipments": [
            {
                "shipmentCode": sh.shipment_code,
                "shipmentType": sh.shipment_type,
                "status": sh.status,
                "slotDate": sh.slot_date.isoformat(),
                "slotCode": sh.slot_code,
            }
            for sh in shipments
        ],
    }


async def _check_or_replay_idempotency(
    db: AsyncSession,
    *,
    scope_key: str,
    idempotency_key: str | None,
    payload: dict[str, Any],
    now: datetime,
) -> dict[str, Any] | None:
    if not idempotency_key:
        return None
    idem_clean = idempotency_key.strip()
    if not idem_clean:
        return None
    req_hash = sha256(json.dumps(payload, sort_keys=True, default=str).encode("utf-8")).hexdigest()
    existing = await db.scalar(
        select(IdempotencyKey).where(
            IdempotencyKey.scope_key == scope_key,
            IdempotencyKey.idempotency_key == idem_clean,
            IdempotencyKey.expires_at > now,
        )
    )
    if existing is not None:
        if existing.request_hash != req_hash:
            raise AppError(
                "IDEMPOTENCY_CONFLICT",
                "Idempotency-Key reused with different request parameters",
                http_status=409,
            )
        return dict(existing.response_json or {})
    return None


async def _save_idempotency(
    db: AsyncSession,
    *,
    scope_key: str,
    idempotency_key: str | None,
    payload: dict[str, Any],
    response_json: dict[str, Any],
    now: datetime,
) -> None:
    if not idempotency_key or not idempotency_key.strip():
        return
    req_hash = sha256(json.dumps(payload, sort_keys=True, default=str).encode("utf-8")).hexdigest()
    db.add(
        IdempotencyKey(
            scope_key=scope_key,
            idempotency_key=idempotency_key.strip(),
            request_hash=req_hash,
            response_json=response_json,
            expires_at=now + timedelta(hours=24),
        )
    )


async def change_order_slot(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    order_code: str,
    slot_date: date,
    slot_code: str,
    shipment_code: str | None = None,
    idempotency_key: str | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    scope = f"order_change_slot:{customer_id}:{order_code}"
    payload = {
        "slotDate": slot_date.isoformat(),
        "slotCode": slot_code,
        "shipmentCode": shipment_code,
    }
    replay = await _check_or_replay_idempotency(
        db, scope_key=scope, idempotency_key=idempotency_key, payload=payload, now=now
    )
    if replay is not None:
        return replay

    order = (
        await db.execute(
            select(Order)
            .where(Order.order_code == order_code, Order.customer_id == customer_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    if order.status not in PRE_PACK_CHANGE_STATUSES:
        raise AppError(
            "CHANGE_NOT_ALLOWED",
            "Your order is packed – contact us for changes",
            http_status=409,
        )

    items_rows = (
        await db.execute(
            select(OrderItem, Product.handling)
            .join(Sku, Sku.id == OrderItem.sku_id)
            .join(Product, Product.id == Sku.product_id)
            .where(OrderItem.order_id == order.id)
        )
    ).all()
    handling: list[str] = []
    for _oi, h in items_rows:
        if isinstance(h, list):
            handling.extend(str(x) for x in h)

    pincode = str((order.address_snapshot or {}).get("pincode") or "641004")
    pin, wh, _ = await require_serviceable(db, pincode)
    new_slot = await reserve_slot_capacity(
        db,
        warehouse_code=order.warehouse_code,
        slot_date=slot_date,
        slot_code=slot_code,
        pin=pin,
        wh=wh,
        handling=handling,
        at=now,
    )

    old_date = order.slot_date
    old_code = order.slot_code
    await release_slot_capacity(
        db, warehouse_code=order.warehouse_code, slot_date=old_date, slot_code=old_code
    )

    if shipment_code:
        sh = await db.scalar(
            select(OrderShipment).where(
                OrderShipment.order_id == order.id,
                OrderShipment.shipment_code == shipment_code,
            )
        )
        if sh is None:
            raise AppError("NOT_FOUND", "Shipment not found", http_status=404)
        sh.slot_date = slot_date
        sh.slot_code = slot_code
    else:
        order.slot_date = slot_date
        order.slot_code = slot_code

    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    actor_code = customer.customer_code if customer else str(customer_id)

    db.add(
        OrderStatusHistory(
            source=order.source,
            order_id=order.id,
            from_status=order.status,
            to_status=order.status,
            actor_id=actor_code,
            actor_role="customer",
            note=f"Delivery slot changed to {slot_date.isoformat()} ({new_slot.label})",
            at=now,
        )
    )
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD", pad=5),
            source=order.source,
            actor_id=actor_code,
            actor_role="customer",
            action="order.change_slot",
            entity="order",
            entity_code=order.order_code,
            before_state=json.dumps({"slotDate": old_date.isoformat(), "slotCode": old_code}),
            after_state=json.dumps({"slotDate": slot_date.isoformat(), "slotCode": slot_code}),
            reason="Customer slot change",
            at=now,
        )
    )

    cust_target = notification_target_for_customer(customer) if customer else actor_code
    await enqueue_event(
        db,
        event_type="order_slot_changed",
        recipient_type="customer",
        recipient_id=cust_target,
        entity_code=order.order_code,
        link=f"/orders/{order.order_code}",
        data={
            "orderCode": order.order_code,
            "slotDate": slot_date.isoformat(),
            "slotCode": slot_code,
            "slotLabel": new_slot.label,
        },
        dedupe_key=f"slot-chg:{order.order_code}:{slot_date.isoformat()}:{slot_code}",
    )
    await enqueue_event(
        db,
        event_type="order_slot_changed",
        recipient_type="role",
        target_role="operations_manager",
        warehouse_code=order.warehouse_code,
        entity_code=order.order_code,
        data={
            "orderCode": order.order_code,
            "slotDate": slot_date.isoformat(),
            "slotCode": slot_code,
        },
        dedupe_key=f"ops-slot-chg:{order.order_code}:{slot_date.isoformat()}:{slot_code}",
    )

    result = {
        "orderCode": order.order_code,
        "slotDate": slot_date.isoformat(),
        "slotCode": slot_code,
        "slotLabel": new_slot.label,
    }
    await _save_idempotency(
        db,
        scope_key=scope,
        idempotency_key=idempotency_key,
        payload=payload,
        response_json=result,
        now=now,
    )
    await db.flush()
    return result


async def change_order_address(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    order_code: str,
    address_id: UUID,
    idempotency_key: str | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    scope = f"order_change_addr:{customer_id}:{order_code}"
    payload = {"addressId": str(address_id)}
    replay = await _check_or_replay_idempotency(
        db, scope_key=scope, idempotency_key=idempotency_key, payload=payload, now=now
    )
    if replay is not None:
        return replay

    order = (
        await db.execute(
            select(Order)
            .where(Order.order_code == order_code, Order.customer_id == customer_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    if order.status not in PRE_PACK_CHANGE_STATUSES:
        raise AppError(
            "CHANGE_NOT_ALLOWED",
            "Your order is packed – contact us for changes",
            http_status=409,
        )

    addr = await db.scalar(
        select(CustomerAddress).where(
            CustomerAddress.id == address_id,
            CustomerAddress.customer_id == customer_id,
        )
    )
    if addr is None:
        raise AppError("NOT_FOUND", "Address not found", http_status=404)

    old_pin_code = str((order.address_snapshot or {}).get("pincode") or "")
    try:
        new_pin, new_wh, _ = await require_serviceable(db, addr.pincode)
        old_pin, _old_wh, _ = await require_serviceable(db, old_pin_code)
    except AppError as exc:
        raise AppError(
            "ADDRESS_CHANGE_REQUIRES_SUPPORT",
            "Please contact support to change to this address",
            http_status=422,
        ) from exc

    eff = await get_effective_settings(db, redis)
    fees_map = eff.get("deliveryFees", {})
    old_fee = int(fees_map.get(old_pin.distance_band, 0))
    new_fee = int(fees_map.get(new_pin.distance_band, 0))
    if (new_wh and new_wh.code != order.warehouse_code) or old_fee != new_fee:
        raise AppError(
            "ADDRESS_CHANGE_REQUIRES_SUPPORT",
            "Please contact support to change to this address",
            http_status=422,
        )

    order.address_snapshot = {
        "label": addr.label,
        "recipientName": addr.recipient_name,
        "phone": addr.phone_e164,
        "line1": addr.line1,
        "line2": addr.line2,
        "area": addr.area,
        "city": addr.city,
        "state": addr.state,
        "pincode": addr.pincode,
        "landmark": addr.landmark,
    }

    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    actor_code = customer.customer_code if customer else str(customer_id)
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD", pad=5),
            source=order.source,
            actor_id=actor_code,
            actor_role="customer",
            action="order.change_address",
            entity="order",
            entity_code=order.order_code,
            before_state=json.dumps({"pincode": old_pin_code}),
            after_state=json.dumps({"pincode": addr.pincode, "area": addr.area}),
            reason="Customer address change",
            at=now,
        )
    )

    await enqueue_event(
        db,
        event_type="order_address_changed",
        recipient_type="role",
        target_role="operations_manager",
        warehouse_code=order.warehouse_code,
        entity_code=order.order_code,
        data={"orderCode": order.order_code, "pincode": addr.pincode},
        dedupe_key=f"ops-addr-chg:{order.order_code}:{addr.id}",
    )

    result = {
        "orderCode": order.order_code,
        "address": order.address_snapshot,
    }
    await _save_idempotency(
        db,
        scope_key=scope,
        idempotency_key=idempotency_key,
        payload=payload,
        response_json=result,
        now=now,
    )
    await db.flush()
    return result
