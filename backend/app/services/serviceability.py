from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta, timezone
from typing import Any, Literal, overload

from redis.asyncio import Redis
from sqlalchemy import delete, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.governance import AuditLog
from app.models.locations import (
    City,
    DeliveryHoliday,
    DeliverySlot,
    Pincode,
    SlotBooking,
    Warehouse,
)
from app.services.pricing_engine import get_effective_settings

_IST = timezone(timedelta(hours=5, minutes=30))
_DEFAULT_LEAD_DAYS = {"food": 1, "fashion": 2, "beauty": 2, "electronics": 2}
SINGLE_WAREHOUSE_CODE = "wh-cbe-01"


@overload
def require_single_warehouse(
    warehouse_code: str | None, *, allow_none: Literal[False] = False
) -> str: ...


@overload
def require_single_warehouse(
    warehouse_code: str | None, *, allow_none: Literal[True]
) -> str | None: ...


def require_single_warehouse(warehouse_code: str | None, *, allow_none: bool = False) -> str | None:
    """Enforce the single Coimbatore DC warehouse; default when omitted, 422 on any other code."""
    if warehouse_code is None or warehouse_code.strip() == "":
        return None if allow_none else SINGLE_WAREHOUSE_CODE
    if warehouse_code.strip() != SINGLE_WAREHOUSE_CODE:
        raise AppError(
            code="VALIDATION_ERROR",
            message=(
                f"Only single warehouse '{SINGLE_WAREHOUSE_CODE}' (Coimbatore DC) is supported; "
                f"got '{warehouse_code}'."
            ),
            http_status=422,
        )
    return SINGLE_WAREHOUSE_CODE


def _ist_now(at: datetime | None) -> datetime:
    base = at or datetime.now(UTC)
    if base.tzinfo is None:
        base = base.replace(tzinfo=UTC)
    return base.astimezone(_IST)


def _cutoff_remaining_ms(wh: Warehouse | None, ist_now: datetime) -> int:
    cutoff_t = wh.same_day_cutoff if wh else datetime.strptime("14:00", "%H:%M").time()
    cutoff_dt = ist_now.replace(hour=cutoff_t.hour, minute=cutoff_t.minute, second=0, microsecond=0)
    return int((cutoff_dt - ist_now).total_seconds() * 1000)


async def require_serviceable(
    db: AsyncSession, pincode: str
) -> tuple[Pincode, Warehouse | None, City | None]:
    """Ensure pincode exists, is serviceable, and its warehouse is active."""
    cleaned = pincode.strip()
    pin = await db.scalar(select(Pincode).where(Pincode.pincode == cleaned))
    if pin is None or not pin.serviceable:
        raise AppError(
            code="PINCODE_NOT_SERVICEABLE",
            message=f"Pincode {cleaned} is not currently serviceable",
            http_status=422,
        )
    wh = (
        await db.scalar(select(Warehouse).where(Warehouse.code == pin.warehouse_code))
        if pin.warehouse_code
        else None
    )
    if wh is not None and not wh.active:
        raise AppError(
            code="PINCODE_NOT_SERVICEABLE",
            message=f"Warehouse for pincode {cleaned} is temporarily unavailable",
            http_status=422,
        )
    city = (
        await db.scalar(select(City).where(City.code == pin.city_code)) if pin.city_code else None
    )
    return pin, wh, city


def _estimate_lead_days(
    *,
    department: str,
    handling: list[str],
    pin: Pincode,
    wh: Warehouse | None,
    ist_now: datetime,
) -> int:
    if department == "food":
        return 0 if (pin.same_day_fresh and _cutoff_remaining_ms(wh, ist_now) > 0) else 1
    d = _DEFAULT_LEAD_DAYS.get(department, 2)
    if "two_person" in handling:
        d = 3
    if department in ("fashion", "electronics"):
        target = ist_now.date() + timedelta(days=d)
        if target.weekday() == 6:  # Sunday
            d += 1
    return d


def _slot_handling_needs(handling: list[str]) -> list[str]:
    needs: list[str] = []
    if "chilled" in handling or "frozen" in handling:
        needs.append("chilled")
    if "heavy" in handling or "two_person" in handling:
        needs.append("heavy")
    if "heat_sensitive" in handling:
        needs.append("heat_sensitive")
    return needs or ["standard"]


async def check_pincode_serviceability(
    db: AsyncSession,
    redis: Redis | None,
    *,
    pincode: str,
    days: int = 3,
    handling: list[str] | None = None,
    department: str = "food",
    at: datetime | None = None,
) -> dict[str, Any]:
    cleaned = pincode.strip()
    ist_now = _ist_now(at)
    pin = await db.scalar(select(Pincode).where(Pincode.pincode == cleaned))
    if pin is None:
        return {
            "pincode": cleaned,
            "serviceable": False,
            "reason": "HyperMart does not deliver to this pincode yet.",
            "codEligible": False,
            "codReason": "Pincode is not serviceable.",
            "city": None,
            "warehouse": None,
            "slotsByDay": [],
        }

    wh = (
        await db.scalar(select(Warehouse).where(Warehouse.code == pin.warehouse_code))
        if pin.warehouse_code
        else None
    )
    city = (
        await db.scalar(select(City).where(City.code == pin.city_code)) if pin.city_code else None
    )
    settings_map = await get_effective_settings(db, redis)
    cod_rules = settings_map["codRules"]

    is_wh_active = wh.active if wh is not None else False
    serviceable = bool(pin.serviceable and is_wh_active)
    reason = None
    if not pin.serviceable:
        reason = "Delivery to this pincode is currently unavailable."
    elif wh is None or not wh.active:
        reason = "Serving fulfilment centre is currently inactive."

    cod_eligible = bool(serviceable and pin.cod_eligible and cod_rules.get("enabled", True))
    cod_reason = None
    if not cod_eligible:
        if not serviceable:
            cod_reason = reason
        elif not cod_rules.get("enabled", True):
            cod_reason = "Cash on delivery is not available right now."
        else:
            cod_reason = (
                pin.cod_blocked_reason
                or "Cash on delivery is not available for this pincode; prepaid only."
            )

    h_list = handling or []
    lead = _estimate_lead_days(
        department=department, handling=h_list, pin=pin, wh=wh, ist_now=ist_now
    )
    est_date = (ist_now.date() + timedelta(days=lead)).isoformat()
    cutoff_ms = _cutoff_remaining_ms(wh, ist_now)

    req_vehicle = (
        "van" if any(t in h_list for t in ("heavy", "two_person", "oversized")) else "bike"
    )
    slots = (
        await db.scalars(
            select(DeliverySlot)
            .where(
                DeliverySlot.active.is_(True),
                DeliverySlot.slot_type == "standard",
                DeliverySlot.vehicle_type == req_vehicle,
            )
            .order_by(DeliverySlot.from_time)
        )
    ).all()
    needs = _slot_handling_needs(h_list)
    slots_by_day: list[dict[str, Any]] = []
    if serviceable and wh is not None:
        day_dates = [
            ist_now.date() + timedelta(days=offset) for offset in range(max(1, min(days, 7)))
        ]
        holiday_rows = (
            await db.scalars(
                select(DeliveryHoliday).where(
                    DeliveryHoliday.holiday_date.in_(day_dates),
                    or_(
                        DeliveryHoliday.warehouse_code.is_(None),
                        DeliveryHoliday.warehouse_code == wh.code,
                    ),
                )
            )
        ).all()
        holidays_by_date = {h.holiday_date: h.reason for h in holiday_rows}
        bookings = (
            await db.scalars(
                select(SlotBooking).where(
                    SlotBooking.warehouse_code == wh.code,
                    SlotBooking.slot_date.in_(day_dates),
                )
            )
        ).all()
        booked_map = {(b.slot_date, b.slot_code): b.booked_count for b in bookings}

        for offset, d_obj in enumerate(day_dates):
            same_day = offset == 0
            holiday_reason = holidays_by_date.get(d_obj)
            day_slots: list[dict[str, Any]] = []
            for s in slots:
                ok_handling = all(n in (s.allowed_handling or []) for n in needs)
                booked = booked_map.get((d_obj, s.slot_code), 0)
                ok_capacity = (s.capacity_per_warehouse - booked) > 0
                ok_time = (not same_day) or (
                    s.same_day_allowed
                    and pin.same_day_fresh
                    and cutoff_ms > 0
                    and ist_now.hour < (s.from_time.hour - 1)
                )
                avail = (holiday_reason is None) and ok_handling and ok_capacity and ok_time
                slot_reason = (
                    None
                    if avail
                    else (
                        f"Holiday: {holiday_reason}"
                        if holiday_reason is not None
                        else (
                            "Not suitable for these items"
                            if not ok_handling
                            else ("Slot full" if not ok_capacity else "Not available today")
                        )
                    )
                )
                day_slots.append(
                    {
                        "slotCode": s.slot_code,
                        "label": s.label,
                        "from": s.from_time.strftime("%H:%M"),
                        "to": s.to_time.strftime("%H:%M"),
                        "available": avail,
                        "remainingCapacity": max(0, s.capacity_per_warehouse - booked),
                        "reason": slot_reason,
                    }
                )
            slots_by_day.append({"date": d_obj.isoformat(), "slots": day_slots})

    return {
        "pincode": pin.pincode,
        "area": pin.area,
        "serviceable": serviceable,
        "reason": reason,
        "distanceBand": pin.distance_band,
        "sameDayFresh": pin.same_day_fresh,
        "codEligible": cod_eligible,
        "codReason": cod_reason,
        "estimatedDeliveryDate": est_date if serviceable else None,
        "deliveryPromise": (
            {"type": "today", "date": est_date, "orderWithinMs": cutoff_ms}
            if serviceable and lead == 0
            else (
                {"type": "date", "date": est_date} if serviceable else {"type": "not_serviceable"}
            )
        ),
        "city": {
            "code": city.code,
            "name": city.name,
            "state": city.state,
            "stateCode": city.state_code,
        }
        if city
        else None,
        "warehouse": {
            "code": wh.code,
            "name": wh.name,
            "active": wh.active,
            "sameDayCutoff": wh.same_day_cutoff.strftime("%H:%M"),
        }
        if wh
        else None,
        "slotsByDay": slots_by_day,
    }


async def admin_update_warehouse(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    code: str,
    active: bool | None,
    same_day_cutoff: str | None,
    docks: int | None,
    total_aisles: int | None,
    reason: str,
) -> dict[str, Any]:
    wh = await db.scalar(select(Warehouse).where(Warehouse.code == code))
    if wh is None:
        raise AppError(code="NOT_FOUND", message="Warehouse not found", http_status=404)
    before = {
        "active": wh.active,
        "sameDayCutoff": wh.same_day_cutoff.strftime("%H:%M"),
        "docks": wh.docks,
    }
    if active is not None:
        wh.active = active
    if same_day_cutoff is not None:
        wh.same_day_cutoff = datetime.strptime(same_day_cutoff, "%H:%M").time()
    if docks is not None:
        wh.docks = docks
    if total_aisles is not None:
        wh.total_aisles = total_aisles

    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="locations.warehouse_updated",
            entity="warehouse",
            entity_code=wh.code,
            before_state=json.dumps(before),
            after_state=json.dumps(
                {
                    "active": wh.active,
                    "sameDayCutoff": wh.same_day_cutoff.strftime("%H:%M"),
                    "docks": wh.docks,
                }
            ),
            reason=reason,
        )
    )
    await db.commit()
    return {
        "code": wh.code,
        "active": wh.active,
        "sameDayCutoff": wh.same_day_cutoff.strftime("%H:%M"),
    }


async def admin_bulk_update_pincodes(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    updates: list[dict[str, Any]],
    reason: str,
) -> dict[str, Any]:
    updated: list[str] = []
    missing: list[str] = []
    for item in updates:
        pin_code = str(item["pincode"]).strip()
        row = await db.scalar(select(Pincode).where(Pincode.pincode == pin_code))
        if row is None:
            missing.append(pin_code)
            continue
        if "serviceable" in item and item["serviceable"] is not None:
            row.serviceable = bool(item["serviceable"])
        if "codEligible" in item and item["codEligible"] is not None:
            row.cod_eligible = bool(item["codEligible"])
        if "codBlockedReason" in item:
            row.cod_blocked_reason = item["codBlockedReason"]
        updated.append(pin_code)

    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="locations.pincodes_bulk_updated",
            entity="pincode",
            entity_code=",".join(updated[:5]) or "none",
            after_state=json.dumps({"updatedCount": len(updated), "missing": missing}),
            reason=reason,
        )
    )
    await db.commit()
    return {"updated": updated, "missing": missing}


async def reserve_slot_capacity(
    db: AsyncSession,
    *,
    warehouse_code: str,
    slot_date: date,
    slot_code: str,
    pin: Pincode,
    wh: Warehouse | None,
    handling: list[str],
    at: datetime | None = None,
) -> DeliverySlot:
    """Validate slot availability (holiday, handling, cutoff, capacity) and consume 1 unit."""
    ist_now = _ist_now(at)
    if slot_date < ist_now.date():
        raise AppError(
            code="SLOT_UNAVAILABLE",
            message="Selected delivery date is in the past",
            http_status=409,
        )

    slot = await db.scalar(
        select(DeliverySlot).where(
            DeliverySlot.slot_code == slot_code,
            DeliverySlot.active.is_(True),
        )
    )
    if slot is None:
        raise AppError(
            code="SLOT_UNAVAILABLE",
            message=f"Delivery slot '{slot_code}' is not available",
            http_status=409,
        )

    holiday = await db.scalar(
        select(DeliveryHoliday).where(
            DeliveryHoliday.holiday_date == slot_date,
            or_(
                DeliveryHoliday.warehouse_code.is_(None),
                DeliveryHoliday.warehouse_code == warehouse_code,
            ),
        )
    )
    if holiday is not None:
        raise AppError(
            code="SLOT_UNAVAILABLE",
            message=f"No deliveries on {slot_date.isoformat()} ({holiday.reason})",
            http_status=409,
        )

    needs = _slot_handling_needs(handling)
    if not all(n in (slot.allowed_handling or []) for n in needs):
        raise AppError(
            code="SLOT_UNAVAILABLE",
            message="Selected slot is not suitable for all items in your order",
            http_status=409,
        )

    if slot_date == ist_now.date():
        cutoff_ms = _cutoff_remaining_ms(wh, ist_now)
        if not (
            slot.same_day_allowed
            and pin.same_day_fresh
            and cutoff_ms > 0
            and ist_now.hour < (slot.from_time.hour - 1)
        ):
            raise AppError(
                code="SLOT_UNAVAILABLE",
                message="Same-day delivery slot is no longer available",
                http_status=409,
            )

    await db.execute(
        pg_insert(SlotBooking)
        .values(
            warehouse_code=warehouse_code,
            slot_date=slot_date,
            slot_code=slot_code,
            booked_count=0,
        )
        .on_conflict_do_nothing(index_elements=["warehouse_code", "slot_date", "slot_code"])
    )
    booking = await db.scalar(
        select(SlotBooking)
        .where(
            SlotBooking.warehouse_code == warehouse_code,
            SlotBooking.slot_date == slot_date,
            SlotBooking.slot_code == slot_code,
        )
        .with_for_update()
    )
    assert booking is not None
    if booking.booked_count >= slot.capacity_per_warehouse:
        raise AppError(
            code="SLOT_UNAVAILABLE",
            message="Selected delivery slot is full",
            http_status=409,
        )
    booking.booked_count += 1
    await db.flush()
    return slot


async def book_pickup_capacity(
    db: AsyncSession, *, warehouse_code: str, slot_date: date, slot: DeliverySlot
) -> None:
    """A return pickup uses one unit of the same rider slot capacity as a delivery."""
    await db.execute(
        pg_insert(SlotBooking)
        .values(
            warehouse_code=warehouse_code,
            slot_date=slot_date,
            slot_code=slot.slot_code,
            booked_count=0,
        )
        .on_conflict_do_nothing(index_elements=["warehouse_code", "slot_date", "slot_code"])
    )
    booking = await db.scalar(
        select(SlotBooking)
        .where(
            SlotBooking.warehouse_code == warehouse_code,
            SlotBooking.slot_date == slot_date,
            SlotBooking.slot_code == slot.slot_code,
        )
        .with_for_update()
    )
    assert booking is not None
    if booking.booked_count >= slot.capacity_per_warehouse:
        raise AppError(
            code="SLOT_UNAVAILABLE",
            message="That pickup time is full. Please choose another time.",
            http_status=409,
        )
    booking.booked_count += 1
    await db.flush()


async def release_slot_capacity(
    db: AsyncSession,
    *,
    warehouse_code: str,
    slot_date: date,
    slot_code: str,
) -> None:
    booking = await db.scalar(
        select(SlotBooking)
        .where(
            SlotBooking.warehouse_code == warehouse_code,
            SlotBooking.slot_date == slot_date,
            SlotBooking.slot_code == slot_code,
        )
        .with_for_update()
    )
    if booking is not None and booking.booked_count > 0:
        booking.booked_count -= 1
        await db.flush()


async def admin_upsert_slot(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    slot_code: str,
    label: str,
    from_time: str,
    to_time: str,
    same_day_allowed: bool,
    allowed_handling: list[str],
    capacity_per_warehouse: int,
    active: bool,
    reason: str,
) -> dict[str, Any]:
    ft = datetime.strptime(from_time, "%H:%M").time()
    tt = datetime.strptime(to_time, "%H:%M").time()
    await db.execute(
        pg_insert(DeliverySlot)
        .values(
            slot_code=slot_code,
            label=label,
            from_time=ft,
            to_time=tt,
            same_day_allowed=same_day_allowed,
            allowed_handling=allowed_handling,
            capacity_per_warehouse=capacity_per_warehouse,
            active=active,
        )
        .on_conflict_do_update(
            index_elements=["slot_code"],
            set_={
                "label": label,
                "from_time": ft,
                "to_time": tt,
                "same_day_allowed": same_day_allowed,
                "allowed_handling": allowed_handling,
                "capacity_per_warehouse": capacity_per_warehouse,
                "active": active,
            },
        )
    )
    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="locations.slot_upserted",
            entity="delivery_slot",
            entity_code=slot_code,
            after_state=json.dumps(
                {"label": label, "capacity": capacity_per_warehouse, "active": active}
            ),
            reason=reason,
        )
    )
    await db.commit()
    return {"slotCode": slot_code, "active": active, "capacityPerWarehouse": capacity_per_warehouse}


async def admin_add_holiday(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    holiday_date: date,
    warehouse_code: str | None,
    reason: str,
) -> dict[str, Any]:
    existing = await db.scalar(
        select(DeliveryHoliday).where(
            DeliveryHoliday.holiday_date == holiday_date,
            DeliveryHoliday.warehouse_code == warehouse_code,
        )
    )
    if existing is None:
        db.add(
            DeliveryHoliday(holiday_date=holiday_date, warehouse_code=warehouse_code, reason=reason)
        )
    else:
        existing.reason = reason

    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="locations.holiday_added",
            entity="delivery_holiday",
            entity_code=holiday_date.isoformat(),
            after_state=json.dumps({"warehouseCode": warehouse_code, "reason": reason}),
            reason=reason,
        )
    )
    await db.commit()
    return {"holidayDate": holiday_date.isoformat(), "warehouseCode": warehouse_code}


async def admin_remove_holiday(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    holiday_date: date,
    warehouse_code: str | None,
) -> dict[str, Any]:
    stmt = delete(DeliveryHoliday).where(DeliveryHoliday.holiday_date == holiday_date)
    if warehouse_code is None:
        stmt = stmt.where(DeliveryHoliday.warehouse_code.is_(None))
    else:
        stmt = stmt.where(DeliveryHoliday.warehouse_code == warehouse_code)
    res = await db.execute(stmt)
    if (res.rowcount or 0) == 0:  # type: ignore[attr-defined]
        raise AppError(code="NOT_FOUND", message="Holiday not found", http_status=404)

    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="locations.holiday_removed",
            entity="delivery_holiday",
            entity_code=holiday_date.isoformat(),
            reason="Removed delivery holiday",
        )
    )
    await db.commit()
    return {"deleted": True, "holidayDate": holiday_date.isoformat()}
