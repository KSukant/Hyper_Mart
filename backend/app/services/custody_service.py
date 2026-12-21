from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.audit import AuditLog
from app.models.catalogue import Product, Sku
from app.models.custody import CustodyCheckpoint, DamageCase, StockSerial
from app.models.identity import Customer
from app.models.orders import Order, OrderItem
from app.models.support import CaseMessage, SupportCase
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.realtime import publish_realtime_event

DAMAGE_WINDOW_HOURS = 24


async def record_checkpoint(
    db: AsyncSession,
    redis: Redis | None = None,
    *,
    order: Order,
    stage: str,
    actor_id: str,
    actor_role: str,
    photo_keys: list[str] | None = None,
    seal_code: str | None = None,
    serial_scanned: str | None = None,
    condition_ok: bool = True,
    notes: str | None = None,
    at: datetime | None = None,
) -> CustodyCheckpoint:
    now = at or datetime.now(UTC)
    cp = CustodyCheckpoint(
        order_id=order.id,
        stage=stage,
        actor_id=actor_id,
        actor_role=actor_role,
        photo_keys=list(photo_keys or []),
        seal_code=seal_code,
        serial_scanned=serial_scanned,
        condition_ok=condition_ok,
        notes=notes,
        created_at=now,
    )
    db.add(cp)
    await db.flush()
    if redis is not None:
        cust = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
        if cust is not None:
            await publish_realtime_event(
                redis,
                event="custody.updated",
                customer_code=cust.customer_code,
                order_code=order.order_code,
                extra={"stage": stage, "conditionOk": condition_ok},
            )
    return cp


async def submit_pack_custody_proof(
    db: AsyncSession,
    redis: Redis,
    *,
    order_code: str,
    actor_id: str,
    photo_keys: list[str],
    seal_code: str | None,
    serials_by_line: dict[str, str] | None = None,
    notes: str | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    order = await db.scalar(select(Order).where(Order.order_code == order_code).with_for_update())
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    items = list((await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all())
    sku_ids = [oi.sku_id for oi in items]
    skus = {s.id: s for s in (await db.scalars(select(Sku).where(Sku.id.in_(sku_ids)))).all()}
    prod_ids = [s.product_id for s in skus.values()]
    prods = {
        p.id: p for p in (await db.scalars(select(Product).where(Product.id.in_(prod_ids)))).all()
    }

    needs_photo = any(
        prods[skus[oi.sku_id].product_id].pack_photo_required
        for oi in items
        if oi.sku_id in skus and skus[oi.sku_id].product_id in prods
    )
    if needs_photo and len(photo_keys) < 2:
        raise AppError(
            "PROOF_PHOTOS_REQUIRED",
            "At least 2 packing photos (before seal and sealed) are required for this order.",
            http_status=422,
        )

    serials_map = serials_by_line or {}
    recorded_serials: list[str] = []
    for oi in items:
        serial_val = serials_map.get(oi.line_code)
        prod = prods.get(skus[oi.sku_id].product_id) if oi.sku_id in skus else None
        if prod and prod.requires_serial and not serial_val and not oi.serial_numbers:
            raise AppError(
                "SERIAL_REQUIRED",
                f"Serial/IMEI scan is required for {oi.name}.",
                http_status=422,
            )
        if serial_val:
            oi.serial_tracked = True
            oi.serial_numbers = [serial_val.strip()]
            recorded_serials.append(serial_val.strip())
            ss = await db.scalar(
                select(StockSerial).where(StockSerial.serial_number == serial_val.strip())
            )
            if ss is not None:
                ss.status = "packed"
                ss.order_code = order.order_code
            else:
                db.add(
                    StockSerial(
                        sku_id=oi.sku_id,
                        serial_number=serial_val.strip(),
                        status="packed",
                        order_code=order.order_code,
                    )
                )

    await record_checkpoint(
        db,
        redis,
        order=order,
        stage="pack_before_seal",
        actor_id=actor_id,
        actor_role="packer",
        photo_keys=photo_keys[:1],
        serial_scanned=recorded_serials[0] if recorded_serials else None,
        notes=notes,
        at=now,
    )
    await record_checkpoint(
        db,
        redis,
        order=order,
        stage="pack_sealed",
        actor_id=actor_id,
        actor_role="packer",
        photo_keys=photo_keys[1:] or photo_keys[:1],
        seal_code=seal_code,
        serial_scanned=recorded_serials[0] if recorded_serials else None,
        notes=notes,
        at=now,
    )
    await db.flush()
    return {
        "orderCode": order.order_code,
        "sealCode": seal_code,
        "serials": recorded_serials,
        "photoCount": len(photo_keys),
    }


async def record_rider_pickup_proof(
    db: AsyncSession,
    redis: Redis,
    *,
    order_code: str,
    actor_id: str,
    condition_ok: bool,
    photo_keys: list[str],
    notes: str | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    cp = await record_checkpoint(
        db,
        redis,
        order=order,
        stage="rider_pickup",
        actor_id=actor_id,
        actor_role="delivery_partner",
        photo_keys=photo_keys,
        condition_ok=condition_ok,
        notes=notes,
        at=at,
    )
    return {"checkpointId": str(cp.id), "stage": cp.stage, "conditionOk": cp.condition_ok}


async def record_open_box_decision(
    db: AsyncSession,
    redis: Redis,
    *,
    order_code: str,
    actor_id: str,
    accepted: bool,
    photo_keys: list[str],
    serial_scanned: str | None = None,
    notes: str | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    order = await db.scalar(select(Order).where(Order.order_code == order_code).with_for_update())
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    items = list((await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all())
    for oi in items:
        oi.open_box_status = "opened_ok" if accepted else "rejected_at_door"

    cp = await record_checkpoint(
        db,
        redis,
        order=order,
        stage="door_open_box",
        actor_id=actor_id,
        actor_role="delivery_partner",
        photo_keys=photo_keys,
        serial_scanned=serial_scanned,
        condition_ok=accepted,
        notes=notes,
        at=now,
    )

    damage_code: str | None = None
    if not accepted:
        damage_code = await next_business_code(db, "DMG", pad=5)
        first_oi = items[0] if items else None
        packed_serial = (
            first_oi.serial_numbers[0] if first_oi and first_oi.serial_numbers else None
        )
        dc = DamageCase(
            damage_code=damage_code,
            order_id=order.id,
            order_item_id=first_oi.id if first_oi else None,
            claimed_serial=serial_scanned,
            packed_serial=packed_serial,
            serial_mismatch=bool(
                serial_scanned and packed_serial and serial_scanned != packed_serial
            ),
            fault_stage="door_open_box",
            resolution="pending",
            photo_keys=photo_keys,
        )
        db.add(dc)
        await db.flush()

    await db.flush()
    return {
        "checkpointId": str(cp.id),
        "orderCode": order.order_code,
        "accepted": accepted,
        "damageCode": damage_code,
    }


async def submit_customer_damage_claim(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    order_code: str,
    order_item_id: UUID | None,
    reason: str,
    claimed_serial: str | None,
    photo_keys: list[str],
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status != "delivered":
        raise AppError(
            "INVALID_STATE", "Damage claims can only be raised for delivered orders", 409
        )
    if not photo_keys:
        raise AppError(
            "PHOTO_REQUIRED", "Please attach at least 1 photo of the damaged item.", 422
        )

    # Check 24-hour window from delivery checkpoint or order.updated_at
    del_cp = await db.scalar(
        select(CustodyCheckpoint)
        .where(
            CustodyCheckpoint.order_id == order.id,
            CustodyCheckpoint.stage.in_(("door_deliver", "door_open_box")),
        )
        .order_by(CustodyCheckpoint.created_at.desc())
    )
    delivered_at = del_cp.created_at if del_cp is not None else order.updated_at
    if (now - delivered_at) > timedelta(hours=DAMAGE_WINDOW_HOURS):
        raise AppError(
            "WINDOW_EXPIRED",
            "The 24-hour transit damage reporting window has closed for this order.",
            http_status=422,
        )

    oi: OrderItem | None = None
    if order_item_id is not None:
        oi = await db.scalar(
            select(OrderItem).where(OrderItem.id == order_item_id, OrderItem.order_id == order.id)
        )
    if oi is None:
        oi = await db.scalar(select(OrderItem).where(OrderItem.order_id == order.id))

    packed_serial = oi.serial_numbers[0] if oi and oi.serial_numbers else None
    mismatch = bool(
        claimed_serial
        and packed_serial
        and claimed_serial.strip().upper() != packed_serial.strip().upper()
    )

    case_code = await next_business_code(db, "CASE", pad=4)
    sc = SupportCase(
        case_code=case_code,
        source="real",
        customer_id=customer_id,
        order_id=order.id,
        category="transit_damage",
        priority="high",
        status="open",
    )
    db.add(sc)
    await db.flush()
    db.add(
        CaseMessage(
            source="real",
            case_id=sc.id,
            author_id=str(customer_id),
            author_role="customer",
            internal=False,
            body=reason.strip(),
            attachments=photo_keys,
        )
    )

    damage_code = await next_business_code(db, "DMG", pad=5)
    dc = DamageCase(
        damage_code=damage_code,
        order_id=order.id,
        order_item_id=oi.id if oi else None,
        support_case_code=case_code,
        claimed_serial=claimed_serial.strip() if claimed_serial else None,
        packed_serial=packed_serial,
        serial_mismatch=mismatch,
        fault_stage="unknown",
        resolution="pending",
        photo_keys=photo_keys,
    )
    db.add(dc)
    await record_checkpoint(
        db,
        redis,
        order=order,
        stage="customer_claim",
        actor_id=str(customer_id),
        actor_role="customer",
        photo_keys=photo_keys,
        serial_scanned=claimed_serial,
        condition_ok=False,
        notes=reason.strip(),
        at=now,
    )
    await enqueue_event(
        db,
        event_type="damage.claim_opened",
        recipient_type="role",
        target_role="support_lead",
        warehouse_code=order.warehouse_code,
        entity_code=damage_code,
        link="/portal/damage-cases",
        data={
            "damageCode": damage_code,
            "orderCode": order.order_code,
            "serialMismatch": mismatch,
        },
        channels=("in_app",),
        dedupe_key=f"damage.claim:{damage_code}",
        at=now,
    )
    await db.flush()
    return {
        "damageCode": damage_code,
        "supportCaseCode": case_code,
        "serialMismatch": mismatch,
        "packedSerial": packed_serial,
        "claimedSerial": claimed_serial,
        "status": "pending",
    }


async def get_order_custody_timeline(db: AsyncSession, *, order_code: str) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    cps = list(
        (
            await db.scalars(
                select(CustodyCheckpoint)
                .where(CustodyCheckpoint.order_id == order.id)
                .order_by(CustodyCheckpoint.created_at.asc())
            )
        ).all()
    )
    cases = list(
        (
            await db.scalars(
                select(DamageCase)
                .where(DamageCase.order_id == order.id)
                .order_by(DamageCase.created_at.desc())
            )
        ).all()
    )
    items = list((await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all())
    return {
        "orderCode": order.order_code,
        "checkpoints": [
            {
                "id": str(c.id),
                "stage": c.stage,
                "actorId": c.actor_id,
                "actorRole": c.actor_role,
                "photoKeys": c.photo_keys,
                "sealCode": c.seal_code,
                "serialScanned": c.serial_scanned,
                "conditionOk": c.condition_ok,
                "notes": c.notes,
                "createdAt": c.created_at.isoformat(),
            }
            for c in cps
        ],
        "damageCases": [
            {
                "damageCode": d.damage_code,
                "supportCaseCode": d.support_case_code,
                "claimedSerial": d.claimed_serial,
                "packedSerial": d.packed_serial,
                "serialMismatch": d.serial_mismatch,
                "faultStage": d.fault_stage,
                "resolution": d.resolution,
                "photoKeys": d.photo_keys,
                "createdAt": d.created_at.isoformat(),
            }
            for d in cases
        ],
        "items": [
            {
                "lineCode": oi.line_code,
                "name": oi.name,
                "serialNumbers": oi.serial_numbers,
                "openBoxStatus": oi.open_box_status,
            }
            for oi in items
        ],
    }


async def decide_damage_case(
    db: AsyncSession,
    *,
    damage_code: str,
    fault_stage: str,
    resolution: str,
    actor_id: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    if resolution not in ("replace_zero", "refund_full", "reject_mismatch"):
        raise AppError("VALIDATION_ERROR", "Invalid damage resolution", http_status=422)
    now = at or datetime.now(UTC)
    dc = await db.scalar(
        select(DamageCase).where(DamageCase.damage_code == damage_code).with_for_update()
    )
    if dc is None:
        raise AppError("NOT_FOUND", "Damage case not found", http_status=404)
    dc.fault_stage = fault_stage
    dc.resolution = resolution
    dc.decided_by = actor_id
    dc.decided_at = now

    order = await db.scalar(select(Order).where(Order.id == dc.order_id))
    if order is not None:
        if dc.packed_serial and resolution in ("replace_zero", "refund_full"):
            ss = await db.scalar(
                select(StockSerial).where(StockSerial.serial_number == dc.packed_serial)
            )
            if ss is not None:
                ss.status = "damaged"
        cust = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
        if cust is not None:
            await enqueue_event(
                db,
                event_type="damage.decided",
                recipient_type="customer",
                recipient_id=notification_target_for_customer(cust),
                entity_code=dc.damage_code,
                link=f"/orders/{order.order_code}",
                data={
                    "damageCode": dc.damage_code,
                    "resolution": resolution,
                    "faultStage": fault_stage,
                },
                channels=("in_app",),
                dedupe_key=f"damage.decided:{dc.damage_code}",
                at=now,
            )

    aud_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=aud_code,
            actor_id=actor_id,
            actor_role="support_lead",
            action="damage.decide",
            entity="damage_case",
            entity_code=dc.damage_code,
            after_state=f'{{"faultStage":"{fault_stage}","resolution":"{resolution}"}}',
        )
    )
    await db.flush()
    return {
        "damageCode": dc.damage_code,
        "faultStage": dc.fault_stage,
        "resolution": dc.resolution,
    }


async def list_damage_cases(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(DamageCase, Order)
            .join(Order, Order.id == DamageCase.order_id)
            .order_by(DamageCase.created_at.desc())
            .limit(100)
        )
    ).all()
    return [
        {
            "damageCode": d.damage_code,
            "orderCode": o.order_code,
            "supportCaseCode": d.support_case_code,
            "claimedSerial": d.claimed_serial,
            "packedSerial": d.packed_serial,
            "serialMismatch": d.serial_mismatch,
            "faultStage": d.fault_stage,
            "resolution": d.resolution,
            "photoKeys": d.photo_keys,
            "createdAt": d.created_at.isoformat(),
        }
        for d, o in rows
    ]


async def list_stock_serials(
    db: AsyncSession, *, sku_code: str | None = None
) -> list[dict[str, Any]]:
    stmt = (
        select(StockSerial, Sku)
        .join(Sku, Sku.id == StockSerial.sku_id)
        .order_by(StockSerial.created_at.desc())
        .limit(200)
    )
    if sku_code:
        stmt = stmt.where(Sku.sku_code == sku_code)
    rows = (await db.execute(stmt)).all()
    return [
        {
            "serialNumber": ss.serial_number,
            "skuCode": sk.sku_code,
            "status": ss.status,
            "orderCode": ss.order_code,
            "receivedAt": ss.received_at.isoformat(),
            "soldAt": ss.sold_at.isoformat() if ss.sold_at else None,
        }
        for ss, sk in rows
    ]


async def register_stock_serials(
    db: AsyncSession, *, sku_code: str, serials: list[str]
) -> dict[str, Any]:
    sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
    if sku is None:
        raise AppError("NOT_FOUND", f"SKU {sku_code} not found", http_status=404)
    added = 0
    for raw in serials:
        sn = raw.strip()
        if not sn:
            continue
        existing = await db.scalar(select(StockSerial).where(StockSerial.serial_number == sn))
        if existing is None:
            db.add(StockSerial(sku_id=sku.id, serial_number=sn, status="in_stock"))
            added += 1
    await db.flush()
    return {"skuCode": sku_code, "added": added}
