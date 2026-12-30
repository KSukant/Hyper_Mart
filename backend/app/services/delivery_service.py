from __future__ import annotations

import json
import secrets
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.masking import mask_address, mask_name
from app.core.security import encrypt_secret, hmac_sha256, hmac_verify, mask_phone
from app.models.catalogue import Sku
from app.models.cod import CodCollection
from app.models.delivery import (
    DeliveryAssignment,
    DeliveryAttempt,
    HandoverLedger,
    ProofOfDelivery,
)
from app.models.fulfilment import Package, PackageItem
from app.models.governance import AuditLog
from app.models.identity import Staff
from app.models.inventory import StockLevel, StockMovement
from app.models.orders import DeliveryCode, Order, OrderItem, OrderStatusHistory
from app.models.payments import Payment
from app.models.refunds import Refund
from app.services.inventory_service import complete_sale
from app.services.notification_service import enqueue_event, resolve_customer_notification_target
from app.services.refund_service import create_refund


def _hmac_key(settings: Settings) -> str:
    return settings.OTP_HMAC_SECRET or settings.SESSION_SECRET


def _enc_key(settings: Settings) -> str:
    if not settings.TOTP_ENCRYPTION_KEY:
        raise AppError(
            code="CONFIG_ERROR",
            message="Encryption key is not configured",
            http_status=500,
        )
    return settings.TOTP_ENCRYPTION_KEY


def _generate_delivery_code() -> str:
    return f"{secrets.randbelow(10000):04d}"


async def _add_audit(
    db: AsyncSession,
    *,
    source: str,
    actor_id: str,
    actor_role: str,
    action: str,
    entity: str,
    entity_code: str,
    before_state: dict[str, Any] | str | None = None,
    after_state: dict[str, Any] | str | None = None,
    reason: str | None = None,
) -> None:
    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=source,
            actor_id=actor_id,
            actor_role=actor_role,
            action=action,
            entity=entity,
            entity_code=entity_code,
            before_state=(
                json.dumps(before_state) if isinstance(before_state, dict) else before_state
            ),
            after_state=(json.dumps(after_state) if isinstance(after_state, dict) else after_state),
            reason=reason,
        )
    )


async def _add_notification(
    db: AsyncSession,
    *,
    source: str,
    target_role: str | None = None,
    target_user: str | None = None,
    customer_id: UUID | None = None,
    notif_type: str = "info",
    message: str,
    link: str | None = None,
    event_type: str = "delivery.update",
) -> None:
    from uuid import uuid4

    if customer_id is not None:
        resolved = await resolve_customer_notification_target(db, customer_id)
        if resolved is None:
            return
        rec_type = "customer"
        target_user = resolved
    elif target_role:
        rec_type = "role"
    elif target_user and target_user.startswith("cu-"):
        rec_type = "customer"
    else:
        rec_type = "staff"
    await enqueue_event(
        db,
        event_type=event_type,
        recipient_type=rec_type,
        recipient_id=target_user,
        target_role=target_role,
        link=link,
        data={"message": message},
        channels=("in_app",),
        dedupe_key=f"{event_type}:{uuid4().hex}",
        source=source,
        notif_type=notif_type,
    )


async def _upsert_delivery_code(db: AsyncSession, order_id: Any, settings: Settings) -> None:
    code = _generate_delivery_code()
    code_hash = hmac_sha256(code, _hmac_key(settings))
    code_enc = encrypt_secret(code, _enc_key(settings))
    existing = await db.scalar(select(DeliveryCode).where(DeliveryCode.order_id == order_id))
    if existing is None:
        db.add(
            DeliveryCode(
                order_id=order_id,
                code_hash=code_hash,
                code_enc=code_enc,
                attempts=0,
                locked_at=None,
                verified_at=None,
            )
        )
    else:
        existing.code_hash = code_hash
        existing.code_enc = code_enc
        existing.attempts = 0
        existing.locked_at = None
        existing.verified_at = None


async def list_dispatch_queue(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    status: str | None = None,
    slot_code: str | None = None,
    area: str | None = None,
    pincode: str | None = None,
    warehouse_code: str | None = None,
) -> dict[str, Any]:
    target_statuses = (
        [status]
        if status in ("ready_for_dispatch", "assigned_to_partner", "reattempt_scheduled")
        else ["ready_for_dispatch", "assigned_to_partner", "reattempt_scheduled"]
    )
    stmt = select(Order).where(Order.status.in_(target_statuses)).order_by(Order.created_at.asc())
    # Apply warehouse scope if caller does not hold 'all' scope on delivery.assign
    if actor.permissions.get("delivery.assign") != "all":
        if actor.warehouse_code:
            stmt = stmt.where(Order.warehouse_code == actor.warehouse_code)
    elif warehouse_code:
        stmt = stmt.where(Order.warehouse_code == warehouse_code)

    if slot_code:
        stmt = stmt.where(Order.slot_code == slot_code)

    orders = list((await db.execute(stmt)).scalars().all())
    out: list[dict[str, Any]] = []
    for o in orders:
        snap = dict(o.address_snapshot or {})
        o_area = str(snap.get("area", ""))
        o_pin = str(snap.get("pincode", ""))
        if area and area.lower() not in o_area.lower():
            continue
        if pincode and o_pin != pincode:
            continue
        pkgs = list(
            (
                await db.execute(
                    select(Package.package_code)
                    .where(Package.order_id == o.id)
                    .order_by(Package.sequence.asc())
                )
            )
            .scalars()
            .all()
        )
        asg = await db.scalar(
            select(DeliveryAssignment)
            .where(
                DeliveryAssignment.order_id == o.id,
                DeliveryAssignment.status.notin_(("rejected", "failed", "returned_to_warehouse")),
            )
            .order_by(DeliveryAssignment.assigned_at.desc())
            .limit(1)
        )
        asg_row = None
        if asg is not None:
            p_obj = await db.scalar(select(Staff).where(Staff.employee_id == asg.partner_id))
            if p_obj is not None:
                asg_row = {
                    "assignmentCode": asg.assignment_code,
                    "partnerCode": p_obj.employee_id,
                    "partnerName": mask_name(p_obj.name),
                    "status": asg.status,
                }
        out.append(
            {
                "orderCode": o.order_code,
                "status": o.status,
                "warehouseCode": o.warehouse_code,
                "slot": {"date": o.slot_date.isoformat(), "code": o.slot_code},
                "area": o_area,
                "pincode": o_pin,
                "addressSummary": mask_address(o_area, o_pin),
                "paymentMethod": o.payment_method,
                "finalPayablePaise": o.final_payable_paise,
                "packageCodes": pkgs,
                "assignment": asg_row,
            }
        )
    return {"items": out, "count": len(out)}


async def assign_delivery_partner(
    db: AsyncSession,
    *,
    order_code: str,
    partner_code: str,
    actor: PermissionActor,
) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code).with_for_update())
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)
    if order.status not in ("ready_for_dispatch", "assigned_to_partner", "reattempt_scheduled"):
        raise AppError(
            code="INVALID_STATE",
            message=f"Order cannot be assigned from status {order.status}",
            http_status=409,
        )

    partner = await db.scalar(
        select(Staff).where(
            Staff.employee_id == partner_code,
            Staff.role_code == "delivery_partner",
            Staff.active.is_(True),
        )
    )
    if partner is None:
        raise AppError(
            code="INVALID_PARTNER",
            message="Active delivery partner not found",
            http_status=400,
        )

    pkgs = list(
        (
            await db.execute(
                select(Package.package_code)
                .where(Package.order_id == order.id)
                .order_by(Package.sequence.asc())
            )
        )
        .scalars()
        .all()
    )
    if not pkgs:
        raise AppError(
            code="INVALID_STATE",
            message="Order has no sealed packages to assign",
            http_status=409,
        )

    # Mark any previous open assignment as rejected on reassignment
    prev_asgs = list(
        (
            await db.execute(
                select(DeliveryAssignment).where(
                    DeliveryAssignment.order_id == order.id,
                    DeliveryAssignment.status.in_(("assigned", "accepted", "reattempt_scheduled")),
                )
            )
        )
        .scalars()
        .all()
    )
    for prev in prev_asgs:
        prev.status = "rejected"

    asg_code = await next_business_code(db, "ASG")
    asg = DeliveryAssignment(
        assignment_code=asg_code,
        source=order.source,
        order_id=order.id,
        partner_id=partner.employee_id,
        package_codes=pkgs,
        status="assigned",
    )
    db.add(asg)

    prev_status = order.status
    order.status = "assigned_to_partner"
    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=prev_status,
            to_status="assigned_to_partner",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            note=f"Assigned to {partner.employee_id}",
        )
    )
    await _add_audit(
        db,
        source=order.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="delivery.assign",
        entity="order",
        entity_code=order.order_code,
        before_state={"status": prev_status},
        after_state={
            "status": "assigned_to_partner",
            "assignmentCode": asg_code,
            "partnerCode": partner.employee_id,
        },
    )
    await _add_notification(
        db,
        source=order.source,
        target_role="delivery_partner",
        target_user=partner.employee_id,
        message=f"Order {order.order_code} ({len(pkgs)} package(s)) assigned to you.",
        link=f"/delivery/{asg_code}",
    )
    await db.commit()
    return {
        "orderCode": order.order_code,
        "status": order.status,
        "assignmentCode": asg_code,
        "partnerCode": partner.employee_id,
        "packageCodes": pkgs,
    }


async def bulk_assign_delivery_partners(
    db: AsyncSession,
    *,
    assignments: list[dict[str, str]],
    actor: PermissionActor,
) -> dict[str, Any]:
    results: list[dict[str, Any]] = []
    for item in assignments:
        order_code = item["orderCode"]
        partner_code = item["partnerCode"]
        try:
            res = await assign_delivery_partner(
                db, order_code=order_code, partner_code=partner_code, actor=actor
            )
            results.append(
                {
                    "orderCode": order_code,
                    "ok": True,
                    "assignmentCode": res["assignmentCode"],
                    "partnerCode": res["partnerCode"],
                }
            )
        except AppError as exc:
            await db.rollback()
            results.append(
                {
                    "orderCode": order_code,
                    "ok": False,
                    "error": {"code": exc.code, "message": exc.message},
                }
            )
    return {"results": results}


async def handover_order_packages(
    db: AsyncSession,
    *,
    order_code: str,
    scanned_package_codes: list[str],
    condition_note: str | None,
    actor: PermissionActor,
    settings: Settings | None = None,
) -> dict[str, Any]:
    cfg = settings or get_settings()
    order = await db.scalar(select(Order).where(Order.order_code == order_code).with_for_update())
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)
    if actor.scope == "own_warehouse" and actor.warehouse_code != order.warehouse_code:
        raise AppError(
            code="FORBIDDEN", message="Order belongs to another warehouse", http_status=403
        )
    if order.status != "assigned_to_partner":
        raise AppError(
            code="INVALID_STATE",
            message=f"Order cannot be handed over from status {order.status}",
            http_status=409,
        )

    asg = await db.scalar(
        select(DeliveryAssignment)
        .where(
            DeliveryAssignment.order_id == order.id,
            DeliveryAssignment.status.in_(("assigned", "accepted")),
        )
        .order_by(DeliveryAssignment.assigned_at.desc())
        .with_for_update()
        .limit(1)
    )
    if asg is None:
        raise AppError(
            code="INVALID_STATE",
            message="No active delivery assignment for order",
            http_status=409,
        )
    partner = await db.scalar(select(Staff).where(Staff.employee_id == asg.partner_id))
    if partner is None:
        raise AppError(code="NOT_FOUND", message="Assigned partner not found", http_status=404)

    expected_pkgs = set(
        (await db.execute(select(Package.package_code).where(Package.order_id == order.id)))
        .scalars()
        .all()
    )
    scanned_set = set(scanned_package_codes)
    foreign = sorted(scanned_set - expected_pkgs)
    if foreign:
        raise AppError(
            code="FOREIGN_PACKAGE",
            message=f"Package(s) do not belong to order: {', '.join(foreign)}",
            http_status=409,
        )
    missing = sorted(expected_pkgs - scanned_set)
    if missing:
        raise AppError(
            code="MISSING_PACKAGE",
            message=f"All packages must be scanned before handover; missing: {', '.join(missing)}",
            http_status=409,
        )

    now = datetime.now(UTC)
    for pkg_code in sorted(expected_pkgs):
        db.add(
            HandoverLedger(
                source=order.source,
                order_id=order.id,
                package_code=pkg_code,
                from_actor=actor.employee_id,
                to_actor=partner.employee_id,
                condition_note=condition_note,
                handed_at=now,
            )
        )

    await _upsert_delivery_code(db, order.id, cfg)

    prev_status = order.status
    order.status = "handed_over"
    if asg.status == "assigned":
        asg.status = "accepted"
        asg.accepted_at = now

    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=prev_status,
            to_status="handed_over",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            note=condition_note or f"Handed over to {partner.employee_id}",
        )
    )
    await _add_audit(
        db,
        source=order.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="dispatch.handover",
        entity="order",
        entity_code=order.order_code,
        before_state={"status": prev_status},
        after_state={
            "status": "handed_over",
            "assignmentCode": asg.assignment_code,
            "partnerCode": partner.employee_id,
            "packageCodes": sorted(expected_pkgs),
        },
        reason=condition_note,
    )
    await _add_notification(
        db,
        source=order.source,
        customer_id=order.customer_id,
        message=(
            f"Order {order.order_code} handed over to delivery partner. "
            "Your 4-digit delivery code is ready in Order Details."
        ),
        link=f"/orders/{order.order_code}",
    )
    await db.commit()
    return {
        "orderCode": order.order_code,
        "status": order.status,
        "assignmentCode": asg.assignment_code,
        "partnerCode": partner.employee_id,
        "packageCodes": sorted(expected_pkgs),
        "deliveryCodeGenerated": True,
    }


_ACTIVE_DELIVERY_STATUSES = ("assigned", "accepted", "out_for_delivery")


def _partner_delivery_view(asg: DeliveryAssignment, order: Order) -> dict[str, Any]:
    is_active = asg.status in _ACTIVE_DELIVERY_STATUSES
    snap = dict(order.address_snapshot or {})
    area = str(snap.get("area", ""))
    pincode = str(snap.get("pincode", ""))
    if is_active:
        customer_out: dict[str, Any] = {
            "name": order.customer_name,
            "phone": order.customer_phone,
            "masked": False,
        }
        address_out: dict[str, Any] = snap
    else:
        customer_out = {
            "name": mask_name(order.customer_name),
            "phone": mask_phone(order.customer_phone),
            "masked": True,
        }
        address_out = {
            "area": area,
            "pincode": pincode,
            "summary": mask_address(area, pincode),
            "masked": True,
        }
    return {
        "assignmentCode": asg.assignment_code,
        "assignmentStatus": asg.status,
        "orderCode": order.order_code,
        "orderStatus": order.status,
        "warehouseCode": order.warehouse_code,
        "slot": {"date": order.slot_date.isoformat(), "code": order.slot_code},
        "packageCodes": list(asg.package_codes or []),
        "paymentMethod": order.payment_method,
        "codDuePaise": order.final_payable_paise if order.payment_method == "cod" else 0,
        "customer": customer_out,
        "address": address_out,
        "assignedAt": asg.assigned_at.isoformat(),
        "startedAt": asg.started_at.isoformat() if asg.started_at else None,
        "completedAt": asg.completed_at.isoformat() if asg.completed_at else None,
    }


async def _get_own_assignment(
    db: AsyncSession,
    *,
    assignment_code: str,
    actor: PermissionActor,
    for_update: bool = False,
) -> tuple[DeliveryAssignment, Order]:
    stmt = select(DeliveryAssignment).where(
        DeliveryAssignment.assignment_code == assignment_code,
        DeliveryAssignment.partner_id == actor.employee_id,
    )
    if for_update:
        stmt = stmt.with_for_update()
    asg = await db.scalar(stmt)
    if asg is None:
        raise AppError(code="NOT_FOUND", message="Delivery assignment not found", http_status=404)
    o_stmt = select(Order).where(Order.id == asg.order_id)
    if for_update:
        o_stmt = o_stmt.with_for_update()
    order = await db.scalar(o_stmt)
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)
    return asg, order


async def list_partner_deliveries(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    status: str | None = None,
) -> dict[str, Any]:
    stmt = (
        select(DeliveryAssignment, Order)
        .join(Order, Order.id == DeliveryAssignment.order_id)
        .where(DeliveryAssignment.partner_id == actor.employee_id)
        .order_by(DeliveryAssignment.assigned_at.desc())
    )
    if status:
        stmt = stmt.where(DeliveryAssignment.status == status)
    rows = (await db.execute(stmt)).all()
    items = [_partner_delivery_view(asg, order) for asg, order in rows]
    return {"items": items, "count": len(items)}


async def get_partner_delivery(
    db: AsyncSession,
    *,
    assignment_code: str,
    actor: PermissionActor,
) -> dict[str, Any]:
    asg, order = await _get_own_assignment(db, assignment_code=assignment_code, actor=actor)
    return _partner_delivery_view(asg, order)


async def accept_partner_delivery(
    db: AsyncSession,
    *,
    assignment_code: str,
    actor: PermissionActor,
) -> dict[str, Any]:
    asg, order = await _get_own_assignment(
        db, assignment_code=assignment_code, actor=actor, for_update=True
    )
    if asg.status == "accepted":
        return _partner_delivery_view(asg, order)
    if asg.status != "assigned":
        raise AppError(
            code="INVALID_STATE",
            message=f"Assignment cannot be accepted from status {asg.status}",
            http_status=409,
        )
    asg.status = "accepted"
    asg.accepted_at = datetime.now(UTC)
    from app.services.batch4_heavy_load_service import record_partner_earning_for_order

    await record_partner_earning_for_order(db, order=order, asg=asg)
    await db.commit()
    return _partner_delivery_view(asg, order)


async def start_partner_delivery(
    db: AsyncSession,
    *,
    assignment_code: str,
    actor: PermissionActor,
) -> dict[str, Any]:
    asg, order = await _get_own_assignment(
        db, assignment_code=assignment_code, actor=actor, for_update=True
    )
    if asg.status == "out_for_delivery" and order.status == "out_for_delivery":
        return _partner_delivery_view(asg, order)
    if order.status not in ("handed_over", "reattempt_scheduled"):
        raise AppError(
            code="INVALID_STATE",
            message=f"Delivery cannot start while order is in status {order.status}",
            http_status=409,
        )
    if asg.status not in ("assigned", "accepted", "reattempt_scheduled"):
        raise AppError(
            code="INVALID_STATE",
            message=f"Assignment cannot start from status {asg.status}",
            http_status=409,
        )
    now = datetime.now(UTC)
    prev_status = order.status
    asg.status = "out_for_delivery"
    asg.started_at = now
    order.status = "out_for_delivery"
    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=prev_status,
            to_status="out_for_delivery",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            note="Out for delivery",
        )
    )
    await _add_audit(
        db,
        source=order.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="delivery.start",
        entity="order",
        entity_code=order.order_code,
        before_state={"status": prev_status},
        after_state={"status": "out_for_delivery", "assignmentCode": asg.assignment_code},
    )
    await _add_notification(
        db,
        source=order.source,
        customer_id=order.customer_id,
        message=(
            f"Order {order.order_code} is out for delivery. "
            "Share your 4-digit delivery code at the door."
        ),
        link=f"/orders/{order.order_code}",
    )
    from app.services.batch4_heavy_load_service import record_partner_earning_for_order

    await record_partner_earning_for_order(db, order=order, asg=asg)
    await db.commit()
    return _partner_delivery_view(asg, order)


async def complete_partner_delivery(
    db: AsyncSession,
    *,
    assignment_code: str,
    delivery_code: str,
    cod_collected_paise: int | None,
    cod_mode: str | None,
    photo_object_key: str | None,
    note: str | None,
    actor: PermissionActor,
    settings: Settings | None = None,
) -> dict[str, Any]:
    cfg = settings or get_settings()
    asg, order = await _get_own_assignment(
        db, assignment_code=assignment_code, actor=actor, for_update=True
    )
    # Idempotent on double-complete
    if order.status == "delivered" and asg.status == "delivered":
        return _partner_delivery_view(asg, order)
    if order.status != "out_for_delivery" or asg.status != "out_for_delivery":
        raise AppError(
            code="INVALID_STATE",
            message=f"Order cannot be completed from status {order.status}",
            http_status=409,
        )

    if order.slot_code == "s-sub-05":
        if not photo_object_key:
            raise AppError(
                code="DROP_PHOTO_REQUIRED",
                message="A drop photo is required for Morning Basket delivery",
                http_status=422,
            )
    else:
        dc = await db.scalar(
            select(DeliveryCode).where(DeliveryCode.order_id == order.id).with_for_update()
        )
        if dc is None:
            raise AppError(
                code="INVALID_STATE",
                message="Delivery code has not been generated for this order",
                http_status=409,
            )
        if dc.locked_at is not None:
            raise AppError(
                code="DELIVERY_LOCKED",
                message="Delivery code is locked after 5 wrong attempts; Operations must unlock",
                http_status=409,
            )

        if not hmac_verify(delivery_code, dc.code_hash, _hmac_key(cfg)):
            dc.attempts += 1
            now_err = datetime.now(UTC)
            if dc.attempts >= 5:
                dc.locked_at = now_err
                await db.commit()
                raise AppError(
                    code="DELIVERY_LOCKED",
                    message="Delivery code locked after 5 failed attempts; Operations must unlock",
                    http_status=409,
                )
            await db.commit()
            raise AppError(
                code="INVALID_DELIVERY_CODE",
                message=f"Invalid delivery code ({5 - dc.attempts} attempt(s) remaining)",
                http_status=409,
            )

    if order.payment_method == "cod":
        if cod_collected_paise is None or cod_collected_paise != order.final_payable_paise:
            raise AppError(
                code="INVALID_COD_AMOUNT",
                message=(
                    "COD collected amount must equal final payable "
                    f"{order.final_payable_paise} paise"
                ),
                http_status=409,
            )
        if cod_mode not in ("cash", "upi"):
            raise AppError(
                code="INVALID_COD_MODE",
                message="COD collection mode must be 'cash' or 'upi'",
                http_status=400,
            )

    now = datetime.now(UTC)
    if dc is not None:
        dc.verified_at = now

    # Complete sale for every packed item on the order
    packed_rows = (
        await db.execute(
            select(
                OrderItem.sku_id,
                OrderItem.sold_by_weight,
                OrderItem.estimated_weight_grams,
                func.coalesce(func.sum(PackageItem.qty), 0),
            )
            .join(PackageItem, PackageItem.order_item_id == OrderItem.id)
            .join(Package, Package.id == PackageItem.package_id)
            .where(OrderItem.order_id == order.id, Package.order_id == order.id)
            .group_by(
                OrderItem.id,
                OrderItem.sku_id,
                OrderItem.sold_by_weight,
                OrderItem.estimated_weight_grams,
            )
        )
    ).all()
    if packed_rows:
        for sku_id, by_weight, est_grams, packed_qty in packed_rows:
            qty_int = int(packed_qty)
            if qty_int > 0:
                sale_qty = est_grams if (by_weight and est_grams) else qty_int
                await complete_sale(
                    db,
                    order_code=order.order_code,
                    warehouse_code=order.warehouse_code,
                    sku_id=sku_id,
                    qty=sale_qty,
                    actor_id=actor.employee_id,
                )

    db.add(
        ProofOfDelivery(
            source=order.source,
            assignment_id=asg.id,
            partner_id=actor.employee_id,
            photo_object_key=photo_object_key,
            note=note,
            delivered_at=now,
        )
    )

    if order.payment_method == "cod":
        existing_cod = await db.scalar(
            select(CodCollection).where(CodCollection.order_id == order.id)
        )
        if existing_cod is None:
            db.add(
                CodCollection(
                    source=order.source,
                    order_id=order.id,
                    partner_id=actor.employee_id,
                    expected_paise=order.final_payable_paise,
                    collected_paise=int(cod_collected_paise or 0),
                    difference_paise=0,
                    reason=f"mode:{cod_mode}",
                    status="recorded",
                )
            )
        order.payment_status = "successful"
        cod_payments = list(
            (
                await db.execute(
                    select(Payment).where(
                        Payment.order_id == order.id,
                        Payment.method == "cod",
                        Payment.status.in_(("initiated", "pending")),
                    )
                )
            )
            .scalars()
            .all()
        )
        for p in cod_payments:
            p.status = "successful"

    prev_status = order.status
    asg.status = "delivered"
    asg.completed_at = now
    order.status = "delivered"
    from app.services.warranty_service import auto_create_warranties_for_order

    await auto_create_warranties_for_order(db, order=order, at=now)
    from app.services.installation_service import (
        create_installation_requests_for_delivered_order,
    )

    await create_installation_requests_for_delivered_order(db, order=order, at=now)
    from app.services.beauty_real_service import issue_sample_credits_for_delivered_order

    await issue_sample_credits_for_delivered_order(db, order=order, at=now)
    if order.slot_code == "s-sub-05":
        from app.services.subscription_service import on_subscription_order_delivered

        await on_subscription_order_delivered(db, order=order, at=now)
    elif order.payment_method == "cod":
        from app.services.cod_protection_service import record_trust_event

        await record_trust_event(
            db,
            customer_id=order.customer_id,
            event_type="cod_delivered",
            delta=0,
            reason=f"Successful COD delivery for {order.order_code}",
            order_code=order.order_code,
            actor_id=actor.employee_id,
            at=now,
        )

    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=prev_status,
            to_status="delivered",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            note=note or "Delivered with 4-digit code verification",
        )
    )
    await _add_audit(
        db,
        source=order.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="delivery.complete",
        entity="order",
        entity_code=order.order_code,
        before_state={"status": prev_status},
        after_state={
            "status": "delivered",
            "assignmentCode": asg.assignment_code,
            "paymentMethod": order.payment_method,
        },
        reason=note,
    )
    await _add_notification(
        db,
        source=order.source,
        customer_id=order.customer_id,
        message=f"Order {order.order_code} delivered. Thank you for shopping with HyperMart!",
        link=f"/orders/{order.order_code}",
    )
    await _add_notification(
        db,
        source=order.source,
        customer_id=order.customer_id,
        notif_type="feedback_prompt",
        message=f"Tell us in 10 seconds how your items from {order.order_code} were.",
        link=f"/feedback?order={order.order_code}",
    )
    from app.services.batch4_heavy_load_service import record_partner_earning_for_order

    await record_partner_earning_for_order(db, order=order, asg=asg)
    await db.commit()
    return _partner_delivery_view(asg, order)


async def unlock_delivery_code(
    db: AsyncSession,
    *,
    assignment_code: str,
    reason: str,
    actor: PermissionActor,
    settings: Settings | None = None,
) -> dict[str, Any]:
    cfg = settings or get_settings()
    asg = await db.scalar(
        select(DeliveryAssignment)
        .where(DeliveryAssignment.assignment_code == assignment_code)
        .with_for_update()
    )
    if asg is None:
        raise AppError(code="NOT_FOUND", message="Delivery assignment not found", http_status=404)
    order = await db.scalar(select(Order).where(Order.id == asg.order_id).with_for_update())
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)
    dc = await db.scalar(
        select(DeliveryCode).where(DeliveryCode.order_id == order.id).with_for_update()
    )
    if dc is None:
        raise AppError(code="NOT_FOUND", message="Delivery code not found", http_status=404)

    await _upsert_delivery_code(db, order.id, cfg)

    await _add_audit(
        db,
        source=order.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="delivery.unlock_code",
        entity="order",
        entity_code=order.order_code,
        before_state={"locked": True},
        after_state={"locked": False, "assignmentCode": asg.assignment_code},
        reason=reason,
    )
    await _add_notification(
        db,
        source=order.source,
        customer_id=order.customer_id,
        message=f"New 4-digit delivery code generated for {order.order_code}.",
        link=f"/orders/{order.order_code}",
    )
    await db.commit()
    return {
        "assignmentCode": asg.assignment_code,
        "orderCode": order.order_code,
        "unlocked": True,
        "newCodeGenerated": True,
    }


async def fail_partner_delivery(
    db: AsyncSession,
    *,
    assignment_code: str,
    reason: str,
    note: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    asg, order = await _get_own_assignment(
        db, assignment_code=assignment_code, actor=actor, for_update=True
    )
    if asg.status == "failed" and order.status == "delivery_failed":
        return _partner_delivery_view(asg, order)
    if order.status != "out_for_delivery" or asg.status != "out_for_delivery":
        raise AppError(
            code="INVALID_STATE",
            message=f"Cannot mark delivery failed from status {order.status}",
            http_status=409,
        )
    now = datetime.now(UTC)
    full_reason = f"{reason}: {note}" if note else reason
    from app.services.cod_protection_service import RIDER_FAIL_REASON_MAP, record_trust_event

    reason_code = RIDER_FAIL_REASON_MAP.get(reason, "other")
    db.add(
        DeliveryAttempt(
            source=order.source,
            assignment_id=asg.id,
            outcome="failed",
            reason=full_reason,
            reason_code=reason_code,
            attempted_at=now,
        )
    )
    if order.payment_method == "cod":
        await record_trust_event(
            db,
            customer_id=order.customer_id,
            event_type=reason_code,
            delta=0,
            reason=f"Failed COD delivery ({reason_code}) on {order.order_code}",
            order_code=order.order_code,
            actor_id=actor.employee_id,
            at=now,
        )
    prev_status = order.status
    asg.status = "failed"
    asg.completed_at = now
    order.status = "delivery_failed"
    if order.slot_code == "s-sub-05":
        from app.db.session import get_redis
        from app.services.subscription_service import on_subscription_order_failed

        await on_subscription_order_failed(db, get_redis(), order=order, reason=reason, at=now)
    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=prev_status,
            to_status="delivery_failed",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            note=full_reason,
        )
    )
    await _add_audit(
        db,
        source=order.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="delivery.fail",
        entity="order",
        entity_code=order.order_code,
        before_state={"status": prev_status},
        after_state={
            "status": "delivery_failed",
            "assignmentCode": asg.assignment_code,
            "reason": full_reason,
        },
        reason=full_reason,
    )
    await _add_notification(
        db,
        source=order.source,
        customer_id=order.customer_id,
        message=f"Delivery attempt failed for {order.order_code} ({reason}).",
        link=f"/orders/{order.order_code}",
    )
    from app.services.batch4_heavy_load_service import record_partner_earning_for_order

    await record_partner_earning_for_order(db, order=order, asg=asg)
    await db.commit()
    return _partner_delivery_view(asg, order)


async def disposition_failed_delivery(
    db: AsyncSession,
    *,
    order_code: str,
    action: str,
    note: str | None,
    partner_code: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code).with_for_update())
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)
    if order.status != "delivery_failed":
        raise AppError(
            code="INVALID_STATE",
            message=f"Disposition requires status delivery_failed (got {order.status})",
            http_status=409,
        )

    prev_status = order.status
    if action == "reattempt":
        if partner_code:
            partner = await db.scalar(
                select(Staff).where(
                    Staff.employee_id == partner_code,
                    Staff.role_code == "delivery_partner",
                    Staff.active.is_(True),
                )
            )
            if partner is None:
                raise AppError(
                    code="INVALID_PARTNER",
                    message="Active delivery partner not found",
                    http_status=400,
                )
            assigned_partner_id = partner.employee_id
        else:
            last_asg = await db.scalar(
                select(DeliveryAssignment)
                .where(DeliveryAssignment.order_id == order.id)
                .order_by(DeliveryAssignment.assigned_at.desc())
                .limit(1)
            )
            if last_asg is None:
                raise AppError(
                    code="INVALID_STATE",
                    message="No previous assignment found for reattempt",
                    http_status=409,
                )
            assigned_partner_id = last_asg.partner_id

        pkgs = list(
            (
                await db.execute(
                    select(Package.package_code)
                    .where(Package.order_id == order.id)
                    .order_by(Package.sequence.asc())
                )
            )
            .scalars()
            .all()
        )
        new_asg_code = await next_business_code(db, "ASG")
        db.add(
            DeliveryAssignment(
                assignment_code=new_asg_code,
                source=order.source,
                order_id=order.id,
                partner_id=assigned_partner_id,
                package_codes=pkgs,
                status="reattempt_scheduled",
            )
        )
        order.status = "reattempt_scheduled"
        db.add(
            OrderStatusHistory(
                order_id=order.id,
                from_status=prev_status,
                to_status="reattempt_scheduled",
                actor_id=actor.employee_id,
                actor_role=actor.role_code,
                note=note or f"Reattempt scheduled ({new_asg_code})",
            )
        )
        await _add_audit(
            db,
            source=order.source,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="delivery.reattempt",
            entity="order",
            entity_code=order.order_code,
            before_state={"status": prev_status},
            after_state={
                "status": "reattempt_scheduled",
                "assignmentCode": new_asg_code,
                "partnerCode": assigned_partner_id,
            },
            reason=note,
        )
        await _add_notification(
            db,
            source=order.source,
            customer_id=order.customer_id,
            message=f"Reattempt scheduled for {order.order_code}.",
            link=f"/orders/{order.order_code}",
        )
        await db.commit()
        return {
            "orderCode": order.order_code,
            "status": order.status,
            "assignmentCode": new_asg_code,
            "partnerCode": assigned_partner_id,
        }

    if action == "rto":
        order.status = "returned_to_warehouse"
        db.add(
            OrderStatusHistory(
                order_id=order.id,
                from_status=prev_status,
                to_status="returned_to_warehouse",
                actor_id=actor.employee_id,
                actor_role=actor.role_code,
                note=note or "Marked return to warehouse (RTO)",
            )
        )
        await _add_audit(
            db,
            source=order.source,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="delivery.rto",
            entity="order",
            entity_code=order.order_code,
            before_state={"status": prev_status},
            after_state={"status": "returned_to_warehouse"},
            reason=note,
        )
        await _add_notification(
            db,
            source=order.source,
            customer_id=order.customer_id,
            message=f"Order {order.order_code} is returning to our warehouse.",
            link=f"/orders/{order.order_code}",
        )
        await db.commit()
        return {"orderCode": order.order_code, "status": order.status}

    raise AppError(
        code="VALIDATION_ERROR",
        message="Disposition action must be 'reattempt' or 'rto'",
        http_status=422,
    )


async def receive_rto_order(
    db: AsyncSession,
    *,
    order_code: str,
    scanned_package_codes: list[str],
    damaged_items: list[dict[str, Any]],
    note: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code).with_for_update())
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)
    if actor.scope == "own_warehouse" and actor.warehouse_code != order.warehouse_code:
        raise AppError(
            code="FORBIDDEN", message="Order belongs to another warehouse", http_status=403
        )
    if (
        order.status == "cancelled"
        and order.cancellation_json
        and order.cancellation_json.get("rtoReceived") is True
    ):
        return {
            "orderCode": order.order_code,
            "status": order.status,
            "rtoReceived": True,
            "idempotent": True,
        }
    if order.status != "returned_to_warehouse":
        raise AppError(
            code="INVALID_STATE",
            message=f"RTO receive requires status returned_to_warehouse (got {order.status})",
            http_status=409,
        )

    expected_pkgs = set(
        (await db.execute(select(Package.package_code).where(Package.order_id == order.id)))
        .scalars()
        .all()
    )
    scanned_set = set(scanned_package_codes)
    foreign = sorted(scanned_set - expected_pkgs)
    if foreign:
        raise AppError(
            code="FOREIGN_PACKAGE",
            message=f"Package(s) do not belong to order: {', '.join(foreign)}",
            http_status=409,
        )
    missing = sorted(expected_pkgs - scanned_set)
    if missing:
        raise AppError(
            code="MISSING_PACKAGE",
            message=f"All packages must be scanned for RTO receive; missing: {', '.join(missing)}",
            http_status=409,
        )

    last_asg = await db.scalar(
        select(DeliveryAssignment)
        .where(DeliveryAssignment.order_id == order.id)
        .order_by(DeliveryAssignment.assigned_at.desc())
        .limit(1)
    )
    from_actor = last_asg.partner_id if last_asg is not None else "delivery_partner"
    now = datetime.now(UTC)
    for pkg_code in sorted(expected_pkgs):
        db.add(
            HandoverLedger(
                source=order.source,
                order_id=order.id,
                package_code=pkg_code,
                from_actor=from_actor,
                to_actor=actor.employee_id,
                condition_note=note or "RTO received at warehouse",
                handed_at=now,
            )
        )

    damaged_map: dict[str, int] = {}
    for d in damaged_items:
        code = str(d["skuCode"])
        damaged_map[code] = damaged_map.get(code, 0) + int(d["qty"])

    packed_rows = (
        await db.execute(
            select(OrderItem.sku_id, Sku.sku_code, func.coalesce(func.sum(PackageItem.qty), 0))
            .join(Sku, Sku.id == OrderItem.sku_id)
            .join(PackageItem, PackageItem.order_item_id == OrderItem.id)
            .join(Package, Package.id == PackageItem.package_id)
            .where(OrderItem.order_id == order.id, Package.order_id == order.id)
            .group_by(OrderItem.sku_id, Sku.sku_code)
        )
    ).all()

    restocked_total = 0
    damaged_total = 0
    for sku_id, sku_code, packed_qty_raw in packed_rows:
        packed_qty = int(packed_qty_raw)
        if packed_qty <= 0:
            continue
        dmg_qty = damaged_map.get(sku_code, 0)
        if dmg_qty < 0 or dmg_qty > packed_qty:
            raise AppError(
                code="VALIDATION_ERROR",
                message=f"Damaged qty for {sku_code} must be between 0 and {packed_qty}",
                http_status=422,
            )
        good_qty = packed_qty - dmg_qty
        st = await db.scalar(
            select(StockLevel)
            .where(StockLevel.sku_id == sku_id, StockLevel.warehouse_code == order.warehouse_code)
            .with_for_update()
        )
        if st is None or st.packed < packed_qty:
            raise AppError(
                code="INVALID_STATE",
                message=f"Insufficient packed stock for RTO on {sku_code}",
                http_status=409,
            )
        st.packed -= packed_qty
        st.damaged += dmg_qty
        st.version += 1
        if good_qty > 0:
            restocked_total += good_qty
            mv_code = await next_business_code(db, "MOV")
            db.add(
                StockMovement(
                    movement_code=mv_code,
                    warehouse_code=order.warehouse_code,
                    sku_id=sku_id,
                    qty=good_qty,
                    from_state="packed",
                    to_state="available",
                    reason="returned",
                    reference_code=order.order_code,
                    actor_id=actor.employee_id,
                )
            )
        if dmg_qty > 0:
            damaged_total += dmg_qty
            mv_code = await next_business_code(db, "MOV")
            db.add(
                StockMovement(
                    movement_code=mv_code,
                    warehouse_code=order.warehouse_code,
                    sku_id=sku_id,
                    qty=dmg_qty,
                    from_state="packed",
                    to_state="damaged",
                    reason="damaged",
                    reference_code=order.order_code,
                    actor_id=actor.employee_id,
                )
            )

    refund_code: str | None = None
    if order.payment_method != "cod" and order.payment_status == "successful":
        payment = await db.scalar(
            select(Payment)
            .where(Payment.order_id == order.id, Payment.status == "successful")
            .order_by(Payment.created_at.desc())
            .limit(1)
        )
        if payment is not None:
            prior_refunded = int(
                (
                    await db.scalar(
                        select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                            Refund.payment_id == payment.id,
                            Refund.status != "rejected",
                        )
                    )
                )
                or 0
            )
            remaining = payment.amount_paise - prior_refunded
            if remaining > 0:
                ref = await create_refund(
                    db,
                    order=order,
                    payment=payment,
                    amount_paise=remaining,
                    reason=note or "RTO received at warehouse",
                    refund_source="return",
                    initiated_by=actor.employee_id,
                    auto_release=False,
                    at=now,
                )
                refund_code = ref.refund_code

    prev_status = order.status
    order.status = "cancelled"
    order.cancellation_json = {
        "by": actor.employee_id,
        "role": actor.role_code,
        "reason": note or "RTO received at warehouse",
        "rtoReceived": True,
        "at": now.isoformat(),
    }
    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=prev_status,
            to_status="cancelled",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            note=note or "RTO received & closed",
        )
    )
    await _add_audit(
        db,
        source=order.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="delivery.rto_receive",
        entity="order",
        entity_code=order.order_code,
        before_state={"status": prev_status},
        after_state={
            "status": "cancelled",
            "restockedQty": restocked_total,
            "damagedQty": damaged_total,
            "refundCode": refund_code,
        },
        reason=note,
    )
    await _add_notification(
        db,
        source=order.source,
        customer_id=order.customer_id,
        message=(
            f"Order {order.order_code} returned and closed."
            + (f" Refund {refund_code} requested." if refund_code else "")
        ),
        link=f"/orders/{order.order_code}",
    )
    await db.commit()
    return {
        "orderCode": order.order_code,
        "status": order.status,
        "rtoReceived": True,
        "restockedQty": restocked_total,
        "damagedQty": damaged_total,
        "refundCode": refund_code,
    }
