from __future__ import annotations

import json
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.catalogue import Product, Sku
from app.models.fulfilment import (
    DispatchBay,
    Package,
    PackageChecklistResult,
    PackageItem,
    PackingChecklistTemplate,
    PackingTask,
    PickingLine,
    PickingTask,
    ZoneTravelTime,
)
from app.models.governance import AuditLog, Setting
from app.models.identity import Staff
from app.models.locations import DeliverySlot
from app.models.orders import Order, OrderItem
from app.models.shipments import OrderShipment
from app.services.invoice_pdf import render_simple_pdf_bytes
from app.services.notification_service import enqueue_event

_IST = ZoneInfo("Asia/Kolkata")

_DEFAULT_SETTINGS: dict[str, Any] = {
    "readiness.bufferMinutes": 15,
    "readiness.defaultTravelMinutes": 20,
    "readiness.lateAlertMinutesBefore": 15,
    "readiness.dueSoonMinutes": 30,
    "readiness.shifts": [
        {"name": "Morning", "from": "05:00", "to": "13:00"},
        {"name": "Evening", "from": "13:00", "to": "22:00"},
    ],
}


async def _get_readiness_settings(db: AsyncSession) -> dict[str, Any]:
    rows = (
        (await db.execute(select(Setting).where(Setting.key.in_(list(_DEFAULT_SETTINGS.keys())))))
        .scalars()
        .all()
    )
    out = dict(_DEFAULT_SETTINGS)
    for r in rows:
        if r.value_json is not None:
            out[r.key] = r.value_json
    return out


def _extract_pincode(address_json: dict[str, Any] | None) -> str | None:
    if not isinstance(address_json, dict):
        return None
    for k in ("pincode", "postalCode", "zip"):
        val = address_json.get(k)
        if val:
            return str(val).strip()
    return None


async def compute_ready_by_for_shipment(
    db: AsyncSession,
    *,
    order: Order,
    shipment: OrderShipment,
    slot: DeliverySlot | None = None,
) -> datetime:
    cfg = await _get_readiness_settings(db)
    buffer_min = int(cfg["readiness.bufferMinutes"])
    default_travel = int(cfg["readiness.defaultTravelMinutes"])

    if slot is None:
        slot = await db.scalar(
            select(DeliverySlot).where(DeliverySlot.slot_code == shipment.slot_code)
        )
    from_t = slot.from_time if slot is not None else time(9, 0)
    slot_start_ist = datetime.combine(shipment.slot_date, from_t, tzinfo=_IST)

    pincode = _extract_pincode(order.address_snapshot)
    travel_min = default_travel
    if pincode:
        zt = await db.get(ZoneTravelTime, pincode)
        if zt is not None:
            travel_min = (
                zt.van_travel_minutes if shipment.shipment_type == "van" else zt.travel_minutes
            )

    ready_ist = slot_start_ist - timedelta(minutes=travel_min + buffer_min)
    ready_utc = ready_ist.astimezone(UTC)
    shipment.ready_by_at = ready_utc
    return ready_utc


async def compute_ready_by_for_order(db: AsyncSession, order: Order) -> None:
    shipments = list(
        (await db.execute(select(OrderShipment).where(OrderShipment.order_id == order.id)))
        .scalars()
        .all()
    )
    for sh in shipments:
        await compute_ready_by_for_shipment(db, order=order, shipment=sh)


def _status_color(ready_by: datetime | None, packed_at: datetime | None, due_soon_min: int) -> str:
    if packed_at is not None:
        return "on_time"
    if ready_by is None:
        return "on_time"
    now = datetime.now(UTC)
    if now > ready_by:
        return "late"
    if ready_by - now <= timedelta(minutes=due_soon_min):
        return "due_soon"
    return "on_time"


async def get_fulfilment_board(
    db: AsyncSession,
    *,
    view: str = "pick",
    warehouse_code: str | None = None,
    vehicle: str | None = None,
    area: str | None = None,
    slot_code: str | None = None,
) -> dict[str, Any]:
    cfg = await _get_readiness_settings(db)
    due_soon_min = int(cfg["readiness.dueSoonMinutes"])
    now = datetime.now(UTC)

    items: list[dict[str, Any]] = []
    if view == "pack":
        conds: list[Any] = [
            PackingTask.status.in_(("pending", "assigned", "in_progress", "completed"))
        ]
        if warehouse_code:
            conds.append(PackingTask.warehouse_code == warehouse_code)
        pack_rows = (
            await db.execute(
                select(PackingTask, Order)
                .join(Order, Order.id == PackingTask.order_id)
                .where(*conds)
            )
        ).all()
        for pack_task, order in pack_rows:
            sh = await db.scalar(
                select(OrderShipment)
                .where(OrderShipment.order_id == order.id)
                .order_by(OrderShipment.created_at.asc())
            )
            ready_by = sh.ready_by_at if sh else None
            if ready_by is None and sh is not None:
                ready_by = await compute_ready_by_for_shipment(db, order=order, shipment=sh)
            sh_vehicle = sh.shipment_type if sh else "bike"
            pincode = _extract_pincode(order.address_snapshot) or ""
            sh_slot = sh.slot_code if sh else order.slot_code
            if vehicle and sh_vehicle != vehicle:
                continue
            if slot_code and sh_slot != slot_code:
                continue
            if (
                area
                and area.lower() not in pincode.lower()
                and area.lower() not in str((order.address_snapshot or {}).get("area", "")).lower()
            ):
                continue

            pkgs = list(
                (await db.execute(select(Package).where(Package.order_id == order.id)))
                .scalars()
                .all()
            )
            sealed_cnt = sum(1 for p in pkgs if p.sealed)
            progress = (
                int((sealed_cnt / len(pkgs)) * 100)
                if pkgs
                else (100 if pack_task.status == "completed" else 0)
            )
            packed_at = sh.packed_at if sh else None
            color = _status_color(ready_by, packed_at, due_soon_min)
            urgent = bool(ready_by and packed_at is None and ready_by < now + timedelta(minutes=10))
            items.append(
                {
                    "taskCode": pack_task.task_code,
                    "orderCode": order.order_code,
                    "status": pack_task.status,
                    "assignedTo": pack_task.assigned_to,
                    "readyByAt": ready_by.isoformat() if ready_by else None,
                    "packedAt": packed_at.isoformat() if packed_at else None,
                    "bayCode": sh.bay_code if sh else None,
                    "vehicle": sh_vehicle,
                    "pincode": pincode,
                    "slotCode": sh_slot,
                    "slotDate": order.slot_date.isoformat(),
                    "statusColor": color,
                    "urgent": urgent,
                    "progressPct": progress,
                    "packageCodes": [p.package_code for p in pkgs],
                }
            )
    else:
        conds = [PickingTask.status.in_(("unassigned", "assigned", "in_progress", "completed"))]
        if warehouse_code:
            conds.append(PickingTask.warehouse_code == warehouse_code)
        pick_rows = (
            await db.execute(
                select(PickingTask, Order)
                .join(Order, Order.id == PickingTask.order_id)
                .where(*conds)
            )
        ).all()
        for pick_task, order in pick_rows:
            sh = await db.scalar(
                select(OrderShipment)
                .where(OrderShipment.order_id == order.id)
                .order_by(OrderShipment.created_at.asc())
            )
            ready_by = sh.ready_by_at if sh else None
            if ready_by is None and sh is not None:
                ready_by = await compute_ready_by_for_shipment(db, order=order, shipment=sh)
            sh_vehicle = sh.shipment_type if sh else "bike"
            pincode = _extract_pincode(order.address_snapshot) or ""
            sh_slot = sh.slot_code if sh else order.slot_code
            if vehicle and sh_vehicle != vehicle:
                continue
            if slot_code and sh_slot != slot_code:
                continue
            if (
                area
                and area.lower() not in pincode.lower()
                and area.lower() not in str((order.address_snapshot or {}).get("area", "")).lower()
            ):
                continue

            lines = list(
                (
                    await db.execute(
                        select(PickingLine).where(PickingLine.picking_task_id == pick_task.id)
                    )
                )
                .scalars()
                .all()
            )
            total_req = sum(ln.required_qty for ln in lines)
            total_done = sum(ln.picked_qty + ln.short_qty for ln in lines)
            progress = int((total_done / total_req) * 100) if total_req > 0 else 0
            packed_at = sh.packed_at if sh else None
            color = _status_color(ready_by, packed_at, due_soon_min)
            urgent = bool(ready_by and packed_at is None and ready_by < now + timedelta(minutes=10))
            items.append(
                {
                    "taskCode": pick_task.task_code,
                    "orderCode": order.order_code,
                    "status": pick_task.status,
                    "assignedTo": pick_task.assigned_to,
                    "readyByAt": ready_by.isoformat() if ready_by else None,
                    "packedAt": packed_at.isoformat() if packed_at else None,
                    "bayCode": sh.bay_code if sh else None,
                    "vehicle": sh_vehicle,
                    "pincode": pincode,
                    "slotCode": sh_slot,
                    "slotDate": order.slot_date.isoformat(),
                    "statusColor": color,
                    "urgent": urgent,
                    "progressPct": progress,
                }
            )

    items.sort(key=lambda x: (x["readyByAt"] or "9999", x["slotDate"], x["slotCode"]))
    return {"view": view, "items": items, "dueSoonMinutes": due_soon_min}


def derive_required_profiles(
    handling_tags_list: list[list[str]], *, has_high_value_electronics: bool = False
) -> list[str]:
    profiles: list[str] = []
    tags = {str(t).strip().lower() for sub in handling_tags_list for t in (sub or [])}
    if "fragile_liquid" in tags or "liquid" in tags:
        profiles.append("liquid")
    if "fragile" in tags or "glass" in tags:
        profiles.append("glass_fragile")
    if tags & {"flammable", "battery", "heat_sensitive"}:
        profiles.append("heat_sensitive")
    if "chilled" in tags:
        profiles.append("chilled")
    if "frozen" in tags:
        profiles.append("frozen")
    if has_high_value_electronics:
        profiles.append("electronics_high_value")
    if "chemical" in tags:
        profiles.append("chemical")
    profiles.append("default")
    return list(dict.fromkeys(profiles))


async def _resolve_package(db: AsyncSession, package_ref: str) -> Package:
    pkg: Package | None = None
    try:
        uid = UUID(package_ref)
        pkg = await db.get(Package, uid)
    except ValueError:
        pkg = await db.scalar(select(Package).where(Package.package_code == package_ref))
    if pkg is None:
        raise AppError("NOT_FOUND", f"Package {package_ref} not found", http_status=404)
    return pkg


async def _package_profiles_and_templates(
    db: AsyncSession, pkg: Package
) -> tuple[list[str], list[PackingChecklistTemplate]]:
    pkg_items = list(
        (await db.execute(select(PackageItem).where(PackageItem.package_id == pkg.id)))
        .scalars()
        .all()
    )
    handling_lists: list[list[str]] = []
    high_value_elec = False

    if pkg_items:
        oi_ids = [pi.order_item_id for pi in pkg_items]
        order_items = list(
            (await db.execute(select(OrderItem).where(OrderItem.id.in_(oi_ids)))).scalars().all()
        )
    else:
        order_items = list(
            (await db.execute(select(OrderItem).where(OrderItem.order_id == pkg.order_id)))
            .scalars()
            .all()
        )

    for oi in order_items:
        sku = await db.get(Sku, oi.sku_id)
        if sku is None:
            continue
        prod = await db.get(Product, sku.product_id)
        if prod is None:
            continue
        handling_lists.append(list(prod.handling or []))
        if prod.department == "electronics" and (oi.unit_price_paise >= 500_000):
            high_value_elec = True

    profiles = derive_required_profiles(handling_lists, has_high_value_electronics=high_value_elec)
    templates = list(
        (
            await db.execute(
                select(PackingChecklistTemplate).where(
                    PackingChecklistTemplate.profile.in_(profiles),
                    PackingChecklistTemplate.active.is_(True),
                )
            )
        )
        .scalars()
        .all()
    )
    tmpl_by_prof = {t.profile: t for t in templates}
    ordered_templates = [tmpl_by_prof[p] for p in profiles if p in tmpl_by_prof]
    return profiles, ordered_templates


def _extract_checked_keys(pkg: Package) -> set[str]:
    checked: set[str] = set()
    for entry in pkg.checklist_json or []:
        if isinstance(entry, dict) and entry.get("checked") and entry.get("key"):
            checked.add(str(entry["key"]))
        elif isinstance(entry, str):
            checked.add(entry)
    return checked


async def get_package_checklist(db: AsyncSession, package_ref: str) -> dict[str, Any]:
    pkg = await _resolve_package(db, package_ref)
    _, templates = await _package_profiles_and_templates(db, pkg)
    checked_keys = _extract_checked_keys(pkg)

    groups: list[dict[str, Any]] = []
    total_items = 0
    checked_count = 0
    for tmpl in templates:
        group_items: list[dict[str, Any]] = []
        for it in tmpl.items_json or []:
            key = str(it.get("key", ""))
            is_checked = key in checked_keys
            total_items += 1
            if is_checked:
                checked_count += 1
            group_items.append(
                {
                    "key": key,
                    "label": it.get("label", key),
                    "icon": it.get("icon", "check-square"),
                    "help": it.get("help", ""),
                    "checked": is_checked,
                }
            )
        groups.append(
            {
                "profile": tmpl.profile,
                "version": tmpl.version,
                "items": group_items,
            }
        )

    return {
        "packageId": str(pkg.id),
        "packageCode": pkg.package_code,
        "sealed": pkg.sealed,
        "groups": groups,
        "totalItems": total_items,
        "checkedCount": checked_count,
        "complete": total_items > 0 and checked_count == total_items,
    }


async def update_package_checklist(
    db: AsyncSession,
    *,
    package_ref: str,
    checked_keys: list[str],
) -> dict[str, Any]:
    pkg = await _resolve_package(db, package_ref)
    if pkg.sealed:
        raise AppError("INVALID_STATE", "Package is already sealed", http_status=409)
    unique_keys = list(dict.fromkeys(str(k).strip() for k in checked_keys if str(k).strip()))
    pkg.checklist_json = [{"key": k, "checked": True} for k in unique_keys]
    await db.flush()
    return await get_package_checklist(db, str(pkg.id))


async def _suggest_and_assign_bay(
    db: AsyncSession, *, order: Order, shipment: OrderShipment | None
) -> str:
    if shipment is not None and shipment.bay_code:
        return shipment.bay_code

    bays = list(
        (
            await db.execute(
                select(DispatchBay)
                .where(DispatchBay.active.is_(True))
                .order_by(DispatchBay.sort_order.asc(), DispatchBay.code.asc())
            )
        )
        .scalars()
        .all()
    )
    if not bays:
        return "B1"

    occupied = set(
        (
            await db.execute(
                select(OrderShipment.bay_code).where(
                    OrderShipment.bay_code.is_not(None),
                    OrderShipment.status.in_(("pending", "assigned")),
                )
            )
        )
        .scalars()
        .all()
    )
    vehicle = shipment.shipment_type if shipment else "bike"
    pincode = _extract_pincode(order.address_snapshot) or ""
    slot_code = shipment.slot_code if shipment else order.slot_code

    def _matches(bay: DispatchBay) -> bool:
        rules = bay.rules_json or {}
        if rules.get("vehicle") and rules["vehicle"] != vehicle:
            return False
        if rules.get("slotIds") and slot_code not in rules["slotIds"]:
            return False
        return not (rules.get("pincodes") and pincode not in rules["pincodes"])

    matching = [b for b in bays if _matches(b)]
    free_matching = [b for b in matching if b.code not in occupied]
    chosen = (
        free_matching[0]
        if free_matching
        else (matching[0] if matching else ([b for b in bays if b.code not in occupied] or bays)[0])
    )
    if shipment is not None:
        shipment.bay_code = chosen.code
    return chosen.code


async def complete_package_with_checklist(
    db: AsyncSession,
    *,
    package_ref: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    pkg = await _resolve_package(db, package_ref)
    _, templates = await _package_profiles_and_templates(db, pkg)
    checked_keys = _extract_checked_keys(pkg)

    missing: list[str] = []
    for tmpl in templates:
        for it in tmpl.items_json or []:
            key = str(it.get("key", ""))
            if key and key not in checked_keys:
                missing.append(key)

    if missing:
        raise AppError(
            "CHECKLIST_INCOMPLETE",
            f"{len(missing)} checklist item(s) still unchecked",
            http_status=422,
            details={"missingKeys": missing},
        )

    from app.services.genuine_proof_service import assert_package_seals_applied
    from app.services.heat_delivery_service import assert_heat_pouch_if_needed

    await assert_package_seals_applied(db, pkg.id, require_printed=False)
    await assert_heat_pouch_if_needed(db, pkg.order_id)

    now = datetime.now(UTC)
    if not pkg.sealed:
        for tmpl in templates:
            tmpl_keys = [
                str(it.get("key", ""))
                for it in (tmpl.items_json or [])
                if str(it.get("key", "")) in checked_keys
            ]
            db.add(
                PackageChecklistResult(
                    package_id=pkg.id,
                    template_profile=tmpl.profile,
                    template_version=tmpl.version,
                    checked_items=tmpl_keys,
                    packer_id=actor_id,
                    completed_at=now,
                )
            )
        pkg.sealed = True
        pkg.sealed_at = now

    order = await db.get(Order, pkg.order_id)
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    sh = await db.scalar(
        select(OrderShipment)
        .where(OrderShipment.order_id == order.id)
        .order_by(OrderShipment.created_at.asc())
    )
    bay_code = await _suggest_and_assign_bay(db, order=order, shipment=sh)
    if sh is not None and sh.packed_at is None:
        sh.packed_at = now

    if sh is not None and sh.partner_id:
        await enqueue_event(
            db,
            event_type="order.ready_at_bay",
            recipient_type="staff",
            recipient_id=sh.partner_id,
            entity_code=order.order_code,
            data={
                "orderCode": order.order_code,
                "bayCode": bay_code,
                "message": f"{order.order_code} ready at {bay_code}",
            },
            dedupe_key=f"ready_bay:{sh.shipment_code}:{bay_code}",
        )

    await db.flush()
    return {
        "packageId": str(pkg.id),
        "packageCode": pkg.package_code,
        "sealed": pkg.sealed,
        "bayCode": bay_code,
        "packedAt": now.isoformat(),
    }


async def generate_my_pick_list_pdf(db: AsyncSession, *, staff_id: str) -> bytes:
    staff = await db.scalar(select(Staff).where(Staff.employee_id == staff_id))
    picker_name = staff.name if staff is not None else staff_id

    tasks = list(
        (
            await db.execute(
                select(PickingTask, Order)
                .join(Order, Order.id == PickingTask.order_id)
                .where(
                    PickingTask.assigned_to == staff_id,
                    PickingTask.status.in_(("assigned", "in_progress")),
                )
                .order_by(
                    Order.slot_date.asc(), Order.slot_code.asc(), PickingTask.created_at.asc()
                )
            )
        ).all()
    )

    rows_for_pdf: list[tuple[str, str]] = []
    for task, order in tasks:
        sh = await db.scalar(
            select(OrderShipment)
            .where(OrderShipment.order_id == order.id)
            .order_by(OrderShipment.created_at.asc())
        )
        ready_str = (
            sh.ready_by_at.astimezone(_IST).strftime("%I:%M %p")
            if sh and sh.ready_by_at
            else order.slot_code
        )
        lines = list(
            (
                await db.execute(
                    select(PickingLine, OrderItem)
                    .join(OrderItem, OrderItem.id == PickingLine.order_item_id)
                    .where(PickingLine.picking_task_id == task.id)
                    .order_by(PickingLine.bin_code.asc())
                )
            ).all()
        )
        for line, oi in lines:
            w_grams = oi.actual_weight_grams or oi.estimated_weight_grams
            qty_str = f"{w_grams}g" if w_grams else f"x{line.required_qty}"
            txt = (
                f"[{line.bin_code}] {oi.name[:28]} | {qty_str} | "
                f"{order.order_code} ({task.task_code}) | Ready {ready_str}"
            )
            rows_for_pdf.append((line.bin_code, txt))

    rows_for_pdf.sort(key=lambda x: x[0])
    now_ist = datetime.now(_IST).strftime("%d %b %Y, %I:%M %p IST")
    body = [
        f"Picker: {picker_name} ({staff_id})   Printed: {now_ist}",
        "Backup copy - the screen list is the source of truth",
        "-" * 80,
    ]
    if not rows_for_pdf:
        body.append("No open assigned pick tasks.")
    else:
        body.extend(r[1] for r in rows_for_pdf)
    return render_simple_pdf_bytes("HyperMart Pick List", body)


async def list_bays(db: AsyncSession) -> list[dict[str, Any]]:
    bays = list(
        (
            await db.execute(
                select(DispatchBay).order_by(DispatchBay.sort_order.asc(), DispatchBay.code.asc())
            )
        )
        .scalars()
        .all()
    )
    shipments = list(
        (
            await db.execute(
                select(OrderShipment, Order)
                .join(Order, Order.id == OrderShipment.order_id)
                .where(
                    OrderShipment.bay_code.is_not(None),
                    OrderShipment.status.in_(("pending", "assigned")),
                )
            )
        ).all()
    )
    by_bay: dict[str, list[dict[str, Any]]] = {}
    for sh, order in shipments:
        if not sh.bay_code:
            continue
        by_bay.setdefault(sh.bay_code, []).append(
            {
                "orderCode": order.order_code,
                "shipmentCode": sh.shipment_code,
                "vehicle": sh.shipment_type,
                "packedAt": sh.packed_at.isoformat() if sh.packed_at else None,
            }
        )
    return [
        {
            "code": b.code,
            "label": b.label,
            "active": b.active,
            "rules": b.rules_json,
            "shipments": by_bay.get(b.code, []),
        }
        for b in bays
    ]


async def override_package_bay(
    db: AsyncSession,
    *,
    package_ref: str,
    bay_code: str,
    reason: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    pkg = await _resolve_package(db, package_ref)
    bay = await db.get(DispatchBay, bay_code.strip().upper())
    if bay is None or not bay.active:
        raise AppError("NOT_FOUND", f"Dispatch bay {bay_code} not found", http_status=404)
    sh = await db.scalar(
        select(OrderShipment)
        .where(OrderShipment.order_id == pkg.order_id)
        .order_by(OrderShipment.created_at.asc())
    )
    if sh is None:
        raise AppError("NOT_FOUND", "Shipment not found for package", http_status=404)
    prev = sh.bay_code
    sh.bay_code = bay.code
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="dispatch_bay.override",
            entity="order_shipment",
            entity_code=sh.shipment_code,
            before_state=json.dumps({"bayCode": prev}),
            after_state=json.dumps({"bayCode": bay.code}),
            reason=reason,
        )
    )
    await db.flush()
    return {"shipmentCode": sh.shipment_code, "bayCode": bay.code}


async def get_late_packs_report(db: AsyncSession, *, date_str: str | None = None) -> dict[str, Any]:
    target_date = date.fromisoformat(date_str) if date_str else datetime.now(_IST).date()
    cfg = await _get_readiness_settings(db)
    shifts = list(cfg.get("readiness.shifts") or [])

    rows = (
        await db.execute(
            select(OrderShipment, Order)
            .join(Order, Order.id == OrderShipment.order_id)
            .where(OrderShipment.slot_date == target_date)
        )
    ).all()

    shift_stats: list[dict[str, Any]] = []
    for s in shifts:
        shift_stats.append(
            {
                "name": s["name"],
                "from": s["from"],
                "to": s["to"],
                "total": 0,
                "lateCount": 0,
                "latePct": 0.0,
                "avgMinutesLate": 0.0,
                "_lateMinutesSum": 0.0,
            }
        )

    packer_counts: dict[str, int] = {}
    now = datetime.now(UTC)

    for sh, order in rows:
        ready = sh.ready_by_at
        if ready is None:
            continue
        ready_ist = ready.astimezone(_IST)
        hm = ready_ist.strftime("%H:%M")
        target_shift = shift_stats[0] if shift_stats else None
        for s in shift_stats:
            if s["from"] <= hm < s["to"]:
                target_shift = s
                break
        if target_shift is not None:
            target_shift["total"] += 1
            ref_time = sh.packed_at or now
            if ref_time > ready:
                target_shift["lateCount"] += 1
                mins_late = (ref_time - ready).total_seconds() / 60.0
                target_shift["_lateMinutesSum"] += mins_late

        pt = await db.scalar(select(PackingTask).where(PackingTask.order_id == order.id))
        if pt and pt.completed_by:
            packer_counts[pt.completed_by] = packer_counts.get(pt.completed_by, 0) + 1

    for s in shift_stats:
        tot = s["total"]
        lc = s["lateCount"]
        s["latePct"] = round((lc / tot) * 100, 1) if tot > 0 else 0.0
        s["avgMinutesLate"] = round(s["_lateMinutesSum"] / lc, 1) if lc > 0 else 0.0
        s.pop("_lateMinutesSum", None)

    return {
        "date": target_date.isoformat(),
        "shifts": shift_stats,
        "packerCounts": [
            {"packerId": k, "packedCount": v}
            for k, v in sorted(packer_counts.items(), key=lambda kv: -kv[1])
        ],
    }


async def list_packing_checklists(db: AsyncSession) -> list[dict[str, Any]]:
    rows = list(
        (
            await db.execute(
                select(PackingChecklistTemplate).order_by(PackingChecklistTemplate.profile.asc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(r.id),
            "profile": r.profile,
            "items": r.items_json,
            "version": r.version,
            "active": r.active,
            "updatedBy": r.updated_by,
        }
        for r in rows
    ]


async def update_packing_checklist(
    db: AsyncSession,
    *,
    profile: str,
    items: list[dict[str, Any]],
    active: bool,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    tmpl = await db.scalar(
        select(PackingChecklistTemplate).where(PackingChecklistTemplate.profile == profile)
    )
    if tmpl is None:
        tmpl = PackingChecklistTemplate(
            profile=profile, items_json=items, version=1, active=active, updated_by=actor_id
        )
        db.add(tmpl)
    else:
        tmpl.items_json = items
        tmpl.version += 1
        tmpl.active = active
        tmpl.updated_by = actor_id
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="packing_checklist.update",
            entity="packing_checklist_template",
            entity_code=profile,
            after_state=json.dumps(
                {"version": tmpl.version, "itemCount": len(items), "active": active}
            ),
            reason="Admin updated packing checklist template",
        )
    )
    await db.flush()
    return {
        "id": str(tmpl.id),
        "profile": tmpl.profile,
        "items": tmpl.items_json,
        "version": tmpl.version,
        "active": tmpl.active,
    }


async def list_dispatch_bays_admin(db: AsyncSession) -> list[dict[str, Any]]:
    rows = list(
        (
            await db.execute(
                select(DispatchBay).order_by(DispatchBay.sort_order.asc(), DispatchBay.code.asc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "code": b.code,
            "label": b.label,
            "rules": b.rules_json,
            "active": b.active,
            "sortOrder": b.sort_order,
        }
        for b in rows
    ]


async def upsert_dispatch_bays_admin(
    db: AsyncSession,
    *,
    bays: list[dict[str, Any]],
    actor_id: str,
    actor_role: str,
) -> list[dict[str, Any]]:
    for idx, b in enumerate(bays):
        code = str(b["code"]).strip().upper()
        existing = await db.get(DispatchBay, code)
        if existing is None:
            existing = DispatchBay(
                code=code,
                label=str(b.get("label", code)),
                rules_json=dict(b.get("rules") or {}),
                active=bool(b.get("active", True)),
                sort_order=int(b.get("sortOrder", idx)),
                updated_by=actor_id,
            )
            db.add(existing)
        else:
            existing.label = str(b.get("label", existing.label))
            existing.rules_json = dict(b.get("rules") or {})
            existing.active = bool(b.get("active", True))
            existing.sort_order = int(b.get("sortOrder", idx))
            existing.updated_by = actor_id
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="dispatch_bays.update",
            entity="dispatch_bay",
            entity_code="bulk",
            after_state=json.dumps({"count": len(bays)}),
            reason="Admin updated dispatch bays",
        )
    )
    await db.flush()
    return await list_dispatch_bays_admin(db)


async def list_zone_travel_times(db: AsyncSession) -> list[dict[str, Any]]:
    rows = list(
        (await db.execute(select(ZoneTravelTime).order_by(ZoneTravelTime.pincode.asc())))
        .scalars()
        .all()
    )
    return [
        {
            "pincode": z.pincode,
            "travelMinutes": z.travel_minutes,
            "vanTravelMinutes": z.van_travel_minutes,
        }
        for z in rows
    ]


async def upsert_zone_travel_times(
    db: AsyncSession,
    *,
    zones: list[dict[str, Any]],
    actor_id: str,
    actor_role: str,
) -> list[dict[str, Any]]:
    for z in zones:
        pin = str(z["pincode"]).strip()
        existing = await db.get(ZoneTravelTime, pin)
        if existing is None:
            existing = ZoneTravelTime(
                pincode=pin,
                travel_minutes=int(z.get("travelMinutes", 20)),
                van_travel_minutes=int(z.get("vanTravelMinutes", 30)),
                updated_by=actor_id,
            )
            db.add(existing)
        else:
            existing.travel_minutes = int(z.get("travelMinutes", existing.travel_minutes))
            existing.van_travel_minutes = int(
                z.get("vanTravelMinutes", existing.van_travel_minutes)
            )
            existing.updated_by = actor_id
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="zone_travel_times.update",
            entity="zone_travel_time",
            entity_code="bulk",
            after_state=json.dumps({"count": len(zones)}),
            reason="Admin updated zone travel times",
        )
    )
    await db.flush()
    return await list_zone_travel_times(db)


async def late_pack_alerts_in_session(db: AsyncSession) -> int:
    cfg = await _get_readiness_settings(db)
    alert_before = int(cfg["readiness.lateAlertMinutesBefore"])
    now = datetime.now(UTC)
    threshold = now + timedelta(minutes=alert_before)

    shipments = list(
        (
            await db.execute(
                select(OrderShipment, Order)
                .join(Order, Order.id == OrderShipment.order_id)
                .where(
                    OrderShipment.packed_at.is_(None),
                    OrderShipment.late_alert_sent_at.is_(None),
                    OrderShipment.ready_by_at.is_not(None),
                    OrderShipment.ready_by_at <= threshold,
                    Order.status.in_(("confirmed", "picking", "packing")),
                )
            )
        ).all()
    )
    if not shipments:
        return 0

    managers = list(
        (
            await db.execute(
                select(Staff).where(Staff.role_code == "warehouse_manager", Staff.active.is_(True))
            )
        )
        .scalars()
        .all()
    )
    sent = 0
    for sh, order in shipments:
        ready_ist = sh.ready_by_at.astimezone(_IST).strftime("%I:%M %p")  # type: ignore[union-attr]
        msg = f"{order.order_code} due {ready_ist} is not packed yet"
        for mgr in managers:
            await enqueue_event(
                db,
                event_type="warehouse.late_pack_alert",
                recipient_type="staff",
                recipient_id=mgr.employee_id,
                target_role="warehouse_manager",
                entity_code=order.order_code,
                data={"orderCode": order.order_code, "readyBy": ready_ist, "message": msg},
                dedupe_key=f"late_pack:{sh.shipment_code}",
            )
        sh.late_alert_sent_at = now
        sent += 1
    await db.flush()
    return sent


async def compute_ready_by_backfill_in_session(db: AsyncSession) -> int:
    rows = (
        await db.execute(
            select(OrderShipment, Order)
            .join(Order, Order.id == OrderShipment.order_id)
            .where(
                OrderShipment.ready_by_at.is_(None),
                Order.status.in_(("placed", "confirmed", "picking", "packing")),
            )
        )
    ).all()
    count = 0
    for sh, order in rows:
        await compute_ready_by_for_shipment(db, order=order, shipment=sh)
        count += 1
    await db.flush()
    return count
