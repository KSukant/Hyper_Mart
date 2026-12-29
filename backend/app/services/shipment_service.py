from __future__ import annotations

from datetime import time
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.governance import AuditLog
from app.models.identity import Staff
from app.models.locations import DeliverySlot
from app.models.orders import Order
from app.models.shipments import CourierRule, OrderShipment

VAN_TAGS = {"heavy", "two_person", "restricted_flammable"}
SEPARATE_BAG_TAGS = {"leak_prone", "restricted_flammable"}
HEAT_TAGS = {"heat_sensitive", "chilled", "frozen"}


EDITABLE_SHIPMENT_STATUSES = ("pending", "assigned")


def _needs_van(tags: set[str], rules: dict[str, CourierRule]) -> bool:
    return bool(tags & VAN_TAGS) or any(
        (r := rules.get(t)) is not None and not r.allow_bike for t in tags
    )


async def plan_shipments_for_items(
    db: AsyncSession,
    *,
    items_snapshot: list[dict[str, Any]],
    slot_code: str | None = None,
) -> dict[str, Any]:
    rules = {r.handling_tag: r for r in (await db.scalars(select(CourierRule))).all()}
    bike_tags: set[str] = set()
    van_tags: set[str] = set()
    has_bike = False
    has_van = False
    separate_bag = False
    has_heat = False

    for it in items_snapshot:
        tags = set(it.get("handling") or [])
        needs_van = _needs_van(tags, rules)
        if tags & SEPARATE_BAG_TAGS or any(
            (r := rules.get(t)) is not None and r.separate_bag_required for t in tags
        ):
            separate_bag = True
        if tags & HEAT_TAGS or any(
            (r := rules.get(t)) is not None and r.block_heat_hours for t in tags
        ):
            has_heat = True
        if needs_van:
            has_van = True
            van_tags.update(tags)
        else:
            has_bike = True
            bike_tags.update(tags)

    heat_blocked = False
    if has_heat and slot_code:
        slot = await db.scalar(select(DeliverySlot).where(DeliverySlot.slot_code == slot_code))
        if slot is not None and (slot.from_time >= time(12, 0) and slot.from_time < time(16, 0)):
            heat_blocked = True

    shipments: list[dict[str, Any]] = []
    if has_bike:
        shipments.append(
            {
                "shipmentType": "bike",
                "handlingTags": sorted(bike_tags),
                "separateBagRequired": separate_bag and not has_van,
            }
        )
    if has_van:
        shipments.append(
            {
                "shipmentType": "van",
                "handlingTags": sorted(van_tags),
                "separateBagRequired": separate_bag,
            }
        )

    return {
        "splitRequired": has_bike and has_van,
        "heatBlocked": heat_blocked,
        "separateBagRequired": separate_bag,
        "shipments": shipments,
    }


async def create_shipments_for_order(
    db: AsyncSession,
    *,
    order: Order,
    items_snapshot: list[dict[str, Any]],
) -> list[OrderShipment]:
    plan = await plan_shipments_for_items(
        db, items_snapshot=items_snapshot, slot_code=order.slot_code
    )
    created: list[OrderShipment] = []
    for idx, shp in enumerate(plan["shipments"], start=1):
        code = f"SHP-{order.order_code}-{idx}"
        s_code = order.slot_code
        if shp["shipmentType"] == "van":
            van_slot = await db.scalar(
                select(DeliverySlot)
                .where(DeliverySlot.vehicle_type == "van", DeliverySlot.active.is_(True))
                .limit(1)
            )
            if van_slot is not None:
                s_code = van_slot.slot_code
        row = OrderShipment(
            shipment_code=code,
            order_id=order.id,
            shipment_type=shp["shipmentType"],
            slot_date=order.slot_date,
            slot_code=s_code,
            status="pending",
            handling_tags=shp["handlingTags"],
            separate_bag_required=bool(shp["separateBagRequired"]),
        )
        db.add(row)
        created.append(row)
    await db.flush()
    from app.services.readiness_service import compute_ready_by_for_shipment

    for row in created:
        await compute_ready_by_for_shipment(db, order=order, shipment=row)
    await db.flush()
    return created


async def assert_shipments_editable(
    db: AsyncSession, *, order: Order, handling_lists: list[list[str]]
) -> None:
    """A split order is edited per shipment: refuse a change that touches a bike or van shipment
    that has already left the store (the other shipment stays editable)."""
    shipments = list(
        (await db.scalars(select(OrderShipment).where(OrderShipment.order_id == order.id))).all()
    )
    if not shipments:
        return
    rules = {r.handling_tag: r for r in (await db.scalars(select(CourierRule))).all()}
    touched = {"van" if _needs_van(set(tags), rules) else "bike" for tags in handling_lists}
    for shp in shipments:
        if shp.shipment_type in touched and shp.status not in EDITABLE_SHIPMENT_STATUSES:
            raise AppError(
                "SHIPMENT_LOCKED",
                f"The {shp.shipment_type} delivery of this order has already left. "
                "You can still change the other delivery.",
                http_status=423,
            )


async def sync_shipments_after_edit(
    db: AsyncSession, *, order: Order, items_snapshot: list[dict[str, Any]]
) -> None:
    """Re-plan an order's shipments from its current lines: update tags, add a shipment for a
    newly needed type and drop one that is no longer needed (only while it has not left)."""
    existing = list(
        (await db.scalars(select(OrderShipment).where(OrderShipment.order_id == order.id))).all()
    )
    if not existing:
        return  # order predates shipments
    plan = await plan_shipments_for_items(
        db, items_snapshot=items_snapshot, slot_code=order.slot_code
    )
    wanted = {s["shipmentType"]: s for s in plan["shipments"]}
    by_type = {s.shipment_type: s for s in existing}
    for shp_type, row in by_type.items():
        want = wanted.get(shp_type)
        if want is None:
            if row.status in EDITABLE_SHIPMENT_STATUSES:
                await db.delete(row)
            continue
        row.handling_tags = want["handlingTags"]
        row.separate_bag_required = bool(want["separateBagRequired"])
    missing = [t for t in wanted if t not in by_type]
    if missing:
        n = len(existing)
        for shp_type in missing:
            n += 1
            want = wanted[shp_type]
            s_code = order.slot_code
            if shp_type == "van":
                van_slot = await db.scalar(
                    select(DeliverySlot)
                    .where(DeliverySlot.vehicle_type == "van", DeliverySlot.active.is_(True))
                    .limit(1)
                )
                if van_slot is not None:
                    s_code = van_slot.slot_code
            db.add(
                OrderShipment(
                    shipment_code=f"SHP-{order.order_code}-{n}",
                    order_id=order.id,
                    shipment_type=shp_type,
                    slot_date=order.slot_date,
                    slot_code=s_code,
                    status="pending",
                    handling_tags=want["handlingTags"],
                    separate_bag_required=bool(want["separateBagRequired"]),
                )
            )
    await db.flush()


async def assign_shipment_partner(
    db: AsyncSession,
    *,
    shipment_code: str,
    partner_id: str,
    actor_id: str,
) -> dict[str, Any]:
    shp = await db.scalar(
        select(OrderShipment).where(OrderShipment.shipment_code == shipment_code).with_for_update()
    )
    if shp is None:
        raise AppError("NOT_FOUND", "Shipment not found", http_status=404)
    partner = await db.scalar(
        select(Staff).where(Staff.employee_id == partner_id, Staff.role_code == "delivery_partner")
    )
    if partner is None or not partner.active:
        raise AppError("NOT_FOUND", "Delivery partner not found or inactive", http_status=404)
    if shp.shipment_type == "van" and partner.vehicle_type != "van":
        raise AppError(
            "VEHICLE_MISMATCH",
            (
                f"Shipment {shipment_code} requires a van partner; "
                f"{partner_id} drives a {partner.vehicle_type}."
            ),
            http_status=422,
        )
    shp.partner_id = partner_id
    shp.status = "assigned"
    aud_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=aud_code,
            actor_id=actor_id,
            actor_role="operations_manager",
            action="shipment.assign",
            entity="order_shipment",
            entity_code=shp.shipment_code,
            after_state=f'{{"partnerId":"{partner_id}","vehicle":"{partner.vehicle_type}"}}',
        )
    )
    await db.flush()
    return {
        "shipmentCode": shp.shipment_code,
        "shipmentType": shp.shipment_type,
        "partnerId": shp.partner_id,
        "status": shp.status,
    }


async def get_order_shipments(db: AsyncSession, *, order_code: str) -> list[dict[str, Any]]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    rows = list(
        (
            await db.scalars(
                select(OrderShipment)
                .where(OrderShipment.order_id == order.id)
                .order_by(OrderShipment.created_at.asc())
            )
        ).all()
    )
    return [
        {
            "shipmentCode": r.shipment_code,
            "shipmentType": r.shipment_type,
            "slotDate": r.slot_date.isoformat(),
            "slotCode": r.slot_code,
            "partnerId": r.partner_id,
            "status": r.status,
            "handlingTags": r.handling_tags,
            "separateBagRequired": r.separate_bag_required,
        }
        for r in rows
    ]


async def admin_list_courier_rules(db: AsyncSession) -> list[dict[str, Any]]:
    rows = list((await db.scalars(select(CourierRule).order_by(CourierRule.rule_code))).all())
    return [
        {
            "ruleCode": r.rule_code,
            "handlingTag": r.handling_tag,
            "allowAir": r.allow_air,
            "allowBike": r.allow_bike,
            "allowVan": r.allow_van,
            "blockHeatHours": r.block_heat_hours,
            "separateBagRequired": r.separate_bag_required,
            "notes": r.notes,
        }
        for r in rows
    ]


async def admin_upsert_courier_rule(db: AsyncSession, *, data: dict[str, Any]) -> dict[str, Any]:
    existing = await db.scalar(
        select(CourierRule).where(CourierRule.handling_tag == data["handlingTag"])
    )
    if existing is None:
        code = str(data.get("ruleCode") or await next_business_code(db, "CR", pad=4))
        existing = CourierRule(
            rule_code=code,
            handling_tag=data["handlingTag"],
            allow_air=bool(data.get("allowAir", True)),
            allow_bike=bool(data.get("allowBike", True)),
            allow_van=bool(data.get("allowVan", True)),
            block_heat_hours=bool(data.get("blockHeatHours", False)),
            separate_bag_required=bool(data.get("separateBagRequired", False)),
            notes=data.get("notes"),
        )
        db.add(existing)
    else:
        existing.allow_air = bool(data.get("allowAir", existing.allow_air))
        existing.allow_bike = bool(data.get("allowBike", existing.allow_bike))
        existing.allow_van = bool(data.get("allowVan", existing.allow_van))
        existing.block_heat_hours = bool(data.get("blockHeatHours", existing.block_heat_hours))
        existing.separate_bag_required = bool(
            data.get("separateBagRequired", existing.separate_bag_required)
        )
        if "notes" in data:
            existing.notes = data["notes"]
    await db.flush()
    return {"ruleCode": existing.rule_code, "handlingTag": existing.handling_tag}
