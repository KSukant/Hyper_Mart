from __future__ import annotations

import secrets
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.masking import mask_address, mask_name
from app.core.security import encrypt_secret, hmac_sha256
from app.models.delivery import DeliveryAssignment, HandoverLedger
from app.models.fulfilment import Package
from app.models.governance import AuditLog, Notification
from app.models.identity import Staff
from app.models.orders import DeliveryCode, Order, OrderStatusHistory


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
            select(DeliveryAssignment, Staff)
            .join(Staff, Staff.id == DeliveryAssignment.partner_id)
            .where(
                DeliveryAssignment.order_id == o.id,
                DeliveryAssignment.status.notin_(("rejected", "failed", "returned_to_warehouse")),
            )
            .order_by(DeliveryAssignment.assigned_at.desc())
            .limit(1)
        )
        asg_row = None
        if asg is not None:
            a_obj = await db.scalar(
                select(DeliveryAssignment)
                .where(
                    DeliveryAssignment.order_id == o.id,
                    DeliveryAssignment.status.notin_(
                        ("rejected", "failed", "returned_to_warehouse")
                    ),
                )
                .order_by(DeliveryAssignment.assigned_at.desc())
                .limit(1)
            )
            p_obj = (
                await db.scalar(select(Staff).where(Staff.id == a_obj.partner_id))
                if a_obj
                else None
            )
            if a_obj is not None and p_obj is not None:
                asg_row = {
                    "assignmentCode": a_obj.assignment_code,
                    "partnerCode": p_obj.employee_id,
                    "partnerName": mask_name(p_obj.name),
                    "status": a_obj.status,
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
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code).with_for_update()
    )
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
        partner_id=partner.id,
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
    db.add(
        AuditLog(
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="delivery.assign",
            entity_type="order",
            entity_id=order.order_code,
            before_json={"status": prev_status},
            after_json={
                "status": "assigned_to_partner",
                "assignmentCode": asg_code,
                "partnerCode": partner.employee_id,
            },
        )
    )
    db.add(
        Notification(
            recipient_type="staff",
            recipient_id=partner.employee_id,
            channel="in_app",
            template_key="delivery.assigned",
            title=f"Delivery assigned: {order.order_code}",
            body=f"Order {order.order_code} ({len(pkgs)} package(s)) assigned to you.",
            payload={"orderCode": order.order_code, "assignmentCode": asg_code},
        )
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
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code).with_for_update()
    )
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
    partner = await db.scalar(select(Staff).where(Staff.id == asg.partner_id))
    if partner is None:
        raise AppError(code="NOT_FOUND", message="Assigned partner not found", http_status=404)

    expected_pkgs = set(
        (
            await db.execute(
                select(Package.package_code).where(Package.order_id == order.id)
            )
        )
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
    db.add(
        AuditLog(
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="dispatch.handover",
            entity_type="order",
            entity_id=order.order_code,
            before_json={"status": prev_status},
            after_json={
                "status": "handed_over",
                "assignmentCode": asg.assignment_code,
                "partnerCode": partner.employee_id,
                "packageCodes": sorted(expected_pkgs),
            },
        )
    )
    db.add(
        Notification(
            recipient_type="customer",
            recipient_id=str(order.customer_id),
            channel="in_app",
            template_key="order.handed_over",
            title=f"Order {order.order_code} handed to delivery partner",
            body=(
                "Your order has been handed over to our delivery partner. "
                "Your 4-digit delivery code is ready in Order Details."
            ),
            payload={"orderCode": order.order_code},
        )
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
