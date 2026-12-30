"""Heat-safe delivery service: weather mode, pouch enforcement, and ops board."""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.time import today_ist
from app.models.delivery import DeliveryAssignment, ProofOfDelivery
from app.models.fulfilment import Package
from app.models.governance import AuditLog, Setting
from app.models.heat_delivery import ConsentText, DailyWeather, DeliveryConsent, DoorRefusal
from app.models.identity import Customer
from app.models.orders import Order
from app.models.payments import Payment
from app.models.shipments import OrderShipment
from app.services.notification_service import enqueue_event
from app.services.refund_service import create_refund

DEFAULT_HEAT_SETTINGS: dict[str, Any] = {
    "heat.hotTempC": 34,
    "heat.boxMaxMinutes": 45,
    "heat.recheckHoursBeforeSlot": 2,
    "heat.openMeteoLat": 11.0168,
    "heat.openMeteoLon": 76.9558,
    "heat.fallbackHotMonths": [3, 4, 5, 6],
}


async def _get_heat_settings(db: AsyncSession) -> dict[str, Any]:
    rows = (
        (
            await db.execute(
                select(Setting).where(Setting.key.in_(list(DEFAULT_HEAT_SETTINGS.keys())))
            )
        )
        .scalars()
        .all()
    )
    out = dict(DEFAULT_HEAT_SETTINGS)
    for r in rows:
        out[r.key] = r.value_json
    return out


def _fallback_temp_for_month(
    month: int, hot_temp_c: float, hot_months: list[int]
) -> tuple[float, bool]:
    if month in hot_months:
        return round(hot_temp_c + 2.0, 1), True
    return round(hot_temp_c - 4.0, 1), False


def _fetch_open_meteo_max(lat: float, lon: float, target_date: date) -> float | None:
    url = (
        f"https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}"
        "&daily=temperature_2m_max&timezone=Asia%2FKolkata&forecast_days=3"
    )
    try:
        resp = httpx.get(url, timeout=4.0)
        resp.raise_for_status()
        payload = resp.json()
        daily = payload.get("daily") or {}
        dates = daily.get("time") or []
        temps = daily.get("temperature_2m_max") or []
        iso = target_date.isoformat()
        if iso in dates:
            idx = dates.index(iso)
            return float(temps[idx])
        if temps:
            return float(temps[0])
    except Exception:
        return None
    return None


async def fetch_daily_weather_in_session(
    db: AsyncSession, *, target_date: date | None = None
) -> dict[str, Any]:
    d = target_date or today_ist()
    cfg = await _get_heat_settings(db)
    hot_temp = float(cfg["heat.hotTempC"])
    lat = float(cfg["heat.openMeteoLat"])
    lon = float(cfg["heat.openMeteoLon"])
    fallback_months = [int(m) for m in (cfg["heat.fallbackHotMonths"] or [3, 4, 5, 6])]

    fetched = _fetch_open_meteo_max(lat, lon, d)
    if fetched is not None:
        max_c = round(fetched, 1)
        source = "open_meteo"
        computed_hot = max_c >= hot_temp
    else:
        max_c, computed_hot = _fallback_temp_for_month(d.month, hot_temp, fallback_months)
        source = "fallback_month"

    row = await db.scalar(
        select(DailyWeather).where(
            DailyWeather.city == "coimbatore", DailyWeather.weather_date == d
        )
    )
    now = datetime.now(UTC)
    if row is None:
        row = DailyWeather(
            city="coimbatore",
            weather_date=d,
            forecast_max_c=max_c,
            source=source,
            is_hot_day=computed_hot,
            fetched_at=now,
        )
        db.add(row)
    else:
        row.forecast_max_c = max_c
        if row.manual_override is None:
            row.source = source
            row.is_hot_day = computed_hot
        row.fetched_at = now
    await db.commit()
    return await get_heat_status(db, target_date=d)


async def get_heat_status(db: AsyncSession, *, target_date: date | None = None) -> dict[str, Any]:
    d = target_date or today_ist()
    cfg = await _get_heat_settings(db)
    hot_temp = float(cfg["heat.hotTempC"])
    fallback_months = [int(m) for m in (cfg["heat.fallbackHotMonths"] or [3, 4, 5, 6])]

    row = await db.scalar(
        select(DailyWeather).where(
            DailyWeather.city == "coimbatore", DailyWeather.weather_date == d
        )
    )
    if row is None:
        max_c, is_hot = _fallback_temp_for_month(d.month, hot_temp, fallback_months)
        return {
            "city": "coimbatore",
            "date": d.isoformat(),
            "forecastMaxC": max_c,
            "hotTempC": hot_temp,
            "isHotDay": is_hot,
            "source": "fallback_month",
            "manualOverride": None,
            "overrideReason": None,
            "boxMaxMinutes": int(cfg["heat.boxMaxMinutes"]),
        }
    return {
        "city": row.city,
        "date": row.weather_date.isoformat(),
        "forecastMaxC": row.forecast_max_c,
        "hotTempC": hot_temp,
        "isHotDay": (
            bool(row.manual_override) if row.manual_override is not None else row.is_hot_day
        ),
        "source": row.source,
        "manualOverride": row.manual_override,
        "overrideReason": row.override_reason,
        "boxMaxMinutes": int(cfg["heat.boxMaxMinutes"]),
    }


def slot_heat_advice(slot_from: str | None, is_hot_day: bool) -> str | None:
    if not is_hot_day or not slot_from:
        return None
    try:
        hour = int(slot_from.split(":", 1)[0])
    except ValueError:
        return None
    if 11 <= hour < 16:
        return (
            "Peak afternoon heat — morning or evening slot recommended for melt-prone beauty items"
        )
    return None


async def set_heat_override(
    db: AsyncSession,
    *,
    weather_date: date | None,
    hot_day: bool | None,
    reason: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    d = weather_date or today_ist()
    cfg = await _get_heat_settings(db)
    hot_temp = float(cfg["heat.hotTempC"])
    fallback_months = [int(m) for m in (cfg["heat.fallbackHotMonths"] or [3, 4, 5, 6])]

    row = await db.scalar(
        select(DailyWeather).where(
            DailyWeather.city == "coimbatore", DailyWeather.weather_date == d
        )
    )
    if row is None:
        max_c, comp_hot = _fallback_temp_for_month(d.month, hot_temp, fallback_months)
        row = DailyWeather(
            city="coimbatore",
            weather_date=d,
            forecast_max_c=max_c,
            source="manual" if hot_day is not None else "fallback_month",
            is_hot_day=hot_day if hot_day is not None else comp_hot,
            manual_override=hot_day,
            override_reason=reason.strip(),
            override_by=actor_id,
        )
        db.add(row)
    else:
        row.manual_override = hot_day
        if hot_day is not None:
            row.is_hot_day = hot_day
            row.source = "manual"
        else:
            row.is_hot_day = row.forecast_max_c >= hot_temp
        row.override_reason = reason.strip()
        row.override_by = actor_id

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="heat.weather_override",
            entity="daily_weather",
            entity_code=d.isoformat(),
            after_state=json.dumps({"hotDay": hot_day, "reason": reason}),
            reason=reason,
        )
    )
    await db.commit()
    return await get_heat_status(db, target_date=d)


async def get_active_consent_text(
    db: AsyncSession, key: str = "leave_at_door_heat"
) -> dict[str, Any]:
    row = await db.scalar(
        select(ConsentText)
        .where(ConsentText.key == key, ConsentText.active.is_(True))
        .order_by(ConsentText.version.desc())
    )
    if row is None:
        raise AppError("NOT_FOUND", "Consent text not found", http_status=404)
    return {
        "id": str(row.id),
        "key": row.key,
        "version": row.version,
        "title": row.title,
        "bodyText": row.body_text,
        "active": row.active,
    }


async def update_consent_text(
    db: AsyncSession,
    *,
    key: str,
    title: str,
    body_text: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    existing = (await db.execute(select(ConsentText).where(ConsentText.key == key))).scalars().all()
    max_ver = max((r.version for r in existing), default=0)
    for r in existing:
        r.active = False

    new_row = ConsentText(
        key=key,
        version=max_ver + 1,
        title=title.strip(),
        body_text=body_text.strip(),
        active=True,
    )
    db.add(new_row)
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="consent_text.update",
            entity="consent_text",
            entity_code=f"{key}:v{new_row.version}",
            after_state=json.dumps({"title": new_row.title, "version": new_row.version}),
            reason="Updated versioned consent text",
        )
    )
    await db.commit()
    return {
        "id": str(new_row.id),
        "key": new_row.key,
        "version": new_row.version,
        "title": new_row.title,
        "bodyText": new_row.body_text,
        "active": new_row.active,
    }


async def set_order_drop_preference(
    db: AsyncSession,
    *,
    order_code: str,
    customer_id: UUID,
    drop_preference: str,
    drop_spot: str | None,
    consent_accepted: bool,
    ip_addr: str,
) -> dict[str, Any]:
    if drop_preference not in ("hand_to_me", "leave_at_door", "call_me"):
        raise AppError("VALIDATION_ERROR", "Invalid drop preference", http_status=422)

    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None or order.customer_id != customer_id:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    if drop_preference == "leave_at_door":
        if not drop_spot or not drop_spot.strip():
            raise AppError("VALIDATION_ERROR", "Please specify a shaded drop spot", http_status=422)
        if not consent_accepted:
            raise AppError(
                "CONSENT_REQUIRED",
                "Customer consent is required for Leave at door",
                http_status=422,
            )
        ct = await db.scalar(
            select(ConsentText)
            .where(ConsentText.key == "leave_at_door_heat", ConsentText.active.is_(True))
            .order_by(ConsentText.version.desc())
        )
        if ct is None:
            raise AppError("CONFIG_ERROR", "Leave-at-door consent text missing", http_status=500)
        salt = get_settings().OTP_HMAC_SECRET or "hypermart-consent"
        ip_hash = hashlib.sha256(f"{salt}:{ip_addr}".encode()).hexdigest()
        db.add(
            DeliveryConsent(
                order_id=order.id,
                customer_id=customer_id,
                consent_key=ct.key,
                consent_version=ct.version,
                consent_text_snapshot=ct.body_text,
                accepted=True,
                drop_spot=drop_spot.strip(),
                ip_hash=ip_hash,
            )
        )
        order.drop_spot = drop_spot.strip()
    else:
        order.drop_spot = drop_spot.strip() if drop_spot else None

    order.drop_preference = drop_preference
    await db.commit()
    return {
        "orderCode": order.order_code,
        "dropPreference": order.drop_preference,
        "dropSpot": order.drop_spot,
    }


async def mark_package_heat_pouch(
    db: AsyncSession,
    *,
    package_ref: str,
    applied: bool,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    pkg = await db.scalar(select(Package).where(Package.package_code == package_ref))
    if pkg is None:
        raise AppError("NOT_FOUND", "Package not found", http_status=404)
    order = await db.get(Order, pkg.order_id)
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    order.heat_pouch_applied = applied
    shipments = (
        (await db.execute(select(OrderShipment).where(OrderShipment.order_id == order.id)))
        .scalars()
        .all()
    )
    for sh in shipments:
        sh.heat_pouch_applied = applied

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="heat.pouch_applied" if applied else "heat.pouch_removed",
            entity="order",
            entity_code=order.order_code,
            after_state=json.dumps({"heatPouchApplied": applied, "package": pkg.package_code}),
            reason="Packer updated cool pouch status",
        )
    )
    await db.commit()
    return {"orderCode": order.order_code, "heatPouchApplied": order.heat_pouch_applied}


async def assert_heat_pouch_if_needed(db: AsyncSession, order_id: Any) -> None:
    order = await db.get(Order, order_id)
    if order is None or not order.heat_sensitive:
        return
    status = await get_heat_status(db)
    if status["isHotDay"] and not order.heat_pouch_applied:
        raise AppError(
            "POUCH_REQUIRED",
            "Insulated cool pouch is required for heat-sensitive beauty items on hot days",
            http_status=422,
        )


async def open_heat_box(db: AsyncSession, *, order_code: str, actor_id: str) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    now = datetime.now(UTC)
    if order.heat_box_opened_at is None:
        order.heat_box_opened_at = now
    shipments = (
        (await db.execute(select(OrderShipment).where(OrderShipment.order_id == order.id)))
        .scalars()
        .all()
    )
    for sh in shipments:
        if sh.heat_box_opened_at is None:
            sh.heat_box_opened_at = now
    await db.commit()
    return {
        "orderCode": order.order_code,
        "heatBoxOpenedAt": order.heat_box_opened_at.isoformat(),
        "actorId": actor_id,
    }


async def record_left_at_door(
    db: AsyncSession,
    *,
    order_code: str,
    drop_spot: str,
    photo_key: str | None,
    note: str | None,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.drop_preference != "leave_at_door":
        raise AppError(
            "CONSENT_REQUIRED",
            "Customer has not consented to leave-at-door delivery",
            http_status=422,
        )
    assignment = await db.scalar(
        select(DeliveryAssignment)
        .where(DeliveryAssignment.order_id == order.id)
        .order_by(DeliveryAssignment.created_at.desc())
    )
    if assignment is not None:
        pod = await db.scalar(
            select(ProofOfDelivery).where(ProofOfDelivery.assignment_id == assignment.id)
        )
        if pod is not None:
            pod.drop_spot = drop_spot.strip()
            if photo_key:
                pod.photo_object_key = photo_key
            if note:
                pod.note = note.strip()
    order.drop_spot = drop_spot.strip()
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="heat.left_at_door",
            entity="order",
            entity_code=order.order_code,
            after_state=json.dumps({"dropSpot": order.drop_spot, "photoKey": photo_key}),
            reason="Rider left heat-sensitive order at consented shaded spot",
        )
    )
    await db.commit()
    return {"orderCode": order.order_code, "dropSpot": order.drop_spot}


async def record_door_refusal(
    db: AsyncSession,
    *,
    order_code: str,
    reason: str,
    photo_key: str | None,
    resolution: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    if resolution not in ("pending", "redeliver", "refund_requested"):
        raise AppError("VALIDATION_ERROR", "Invalid resolution", http_status=422)
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    refusal = DoorRefusal(
        refusal_code=await next_business_code(db, "DRF"),
        order_id=order.id,
        customer_id=order.customer_id,
        rider_id=actor_id,
        reason=reason.strip(),
        photo_key=photo_key,
        resolution=resolution,
    )
    db.add(refusal)
    await db.flush()

    if resolution == "refund_requested":
        pay = await db.scalar(
            select(Payment)
            .where(Payment.order_id == order.id, Payment.status == "captured")
            .order_by(Payment.created_at.desc())
        )
        ref = await create_refund(
            db,
            order=order,
            payment=pay,
            amount_paise=order.final_payable_paise,
            reason=f"priority:heat_door_refusal:{refusal.refusal_code}",
            refund_source="return",
            initiated_by=actor_id,
            auto_release=False,
        )
        refusal.refund_id = ref.id

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="heat.door_refusal",
            entity="door_refusal",
            entity_code=refusal.refusal_code,
            after_state=json.dumps({"resolution": resolution, "reason": reason}),
            reason=reason,
        )
    )
    cust = await db.get(Customer, order.customer_id)
    if cust:
        await enqueue_event(
            db,
            event_type="heat.door_refusal",
            recipient_type="customer",
            recipient_id=cust.customer_code,
            link=f"/orders/{order.order_code}",
            data={"orderCode": order.order_code, "resolution": resolution},
            channels=("in_app", "email"),
            dedupe_key=f"heat_refusal:{refusal.refusal_code}",
            source="real",
            notif_type="heat_door_refusal",
        )
    await db.commit()
    return {
        "id": str(refusal.id),
        "refusalCode": refusal.refusal_code,
        "orderCode": order.order_code,
        "resolution": refusal.resolution,
        "refundId": str(refusal.refund_id) if refusal.refund_id else None,
    }


async def return_to_warehouse_heat(
    db: AsyncSession,
    *,
    order_code: str,
    reason: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="heat.return_to_warehouse",
            entity="order",
            entity_code=order.order_code,
            after_state=json.dumps({"reason": reason, "freeRedelivery": True}),
            reason=reason,
        )
    )
    await db.commit()
    return {
        "orderCode": order.order_code,
        "status": "return_to_warehouse_scheduled",
        "freeRedelivery": True,
    }


async def get_heat_board(db: AsyncSession) -> dict[str, Any]:
    weather = await get_heat_status(db)
    hot_orders = (
        (
            await db.execute(
                select(Order)
                .where(
                    Order.heat_sensitive.is_(True), Order.status.notin_(["delivered", "cancelled"])
                )
                .order_by(Order.created_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    refusals = (
        (await db.execute(select(DoorRefusal).order_by(DoorRefusal.created_at.desc()).limit(50)))
        .scalars()
        .all()
    )
    cfg = await _get_heat_settings(db)
    max_mins = int(cfg["heat.boxMaxMinutes"])
    now = datetime.now(UTC)

    active_rows = []
    open_boxes = []
    for o in hot_orders:
        mins_open = (
            int((now - o.heat_box_opened_at).total_seconds() // 60)
            if o.heat_box_opened_at
            else None
        )
        row = {
            "orderCode": o.order_code,
            "status": o.status,
            "dropPreference": o.drop_preference,
            "dropSpot": o.drop_spot,
            "heatPouchApplied": o.heat_pouch_applied,
            "heatBoxOpenedAt": o.heat_box_opened_at.isoformat() if o.heat_box_opened_at else None,
            "boxMinutesOpen": mins_open,
            "boxOverdue": bool(mins_open is not None and mins_open > max_mins),
        }
        active_rows.append(row)
        if o.heat_box_opened_at is not None:
            open_boxes.append(row)

    refusal_rows = [
        {
            "id": str(r.id),
            "refusalCode": r.refusal_code,
            "reason": r.reason,
            "resolution": r.resolution,
            "riderId": r.rider_id,
            "createdAt": r.created_at.isoformat(),
        }
        for r in refusals
    ]
    return {
        "weather": weather,
        "activeOrders": active_rows,
        "openBoxes": open_boxes,
        "doorRefusals": refusal_rows,
    }


async def heat_recheck_notifications_in_session(db: AsyncSession) -> int:
    status = await get_heat_status(db)
    if not status["isHotDay"]:
        return 0
    rows = (
        (
            await db.execute(
                select(Order).where(
                    Order.heat_sensitive.is_(True),
                    Order.drop_preference == "leave_at_door",
                    Order.status.in_(["placed", "confirmed", "picking", "packed"]),
                )
            )
        )
        .scalars()
        .all()
    )
    sent = 0
    for o in rows:
        cust = await db.get(Customer, o.customer_id)
        if not cust:
            continue
        await enqueue_event(
            db,
            event_type="heat.recheck_drop",
            recipient_type="customer",
            recipient_id=cust.customer_code,
            link=f"/orders/{o.order_code}",
            data={"orderCode": o.order_code, "tempC": status["forecastMaxC"]},
            channels=("in_app", "email"),
            dedupe_key=f"heat_recheck:{o.order_code}:{status['date']}",
            source="real",
            notif_type="heat_recheck_drop",
        )
        sent += 1
    await db.commit()
    return sent


async def heat_box_timers_in_session(db: AsyncSession) -> int:
    cfg = await _get_heat_settings(db)
    max_mins = int(cfg["heat.boxMaxMinutes"])
    cutoff = datetime.now(UTC) - timedelta(minutes=max_mins)
    rows = (
        (
            await db.execute(
                select(Order).where(
                    Order.heat_box_opened_at.is_not(None),
                    Order.heat_box_opened_at <= cutoff,
                    Order.status.notin_(["delivered", "cancelled"]),
                )
            )
        )
        .scalars()
        .all()
    )
    for o in rows:
        await enqueue_event(
            db,
            event_type="heat.box_overdue",
            recipient_type="role",
            recipient_id="operations_manager",
            link="/portal/heat-board",
            data={"orderCode": o.order_code, "maxMinutes": max_mins},
            channels=("in_app",),
            dedupe_key=f"heat_box_overdue:{o.order_code}",
            source="real",
            notif_type="warning",
        )
    await db.commit()
    return len(rows)
