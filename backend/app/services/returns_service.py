from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.catalogue import Product, ReturnPolicy, Sku
from app.models.delivery import DeliveryAssignment
from app.models.governance import AuditLog
from app.models.identity import Staff
from app.models.inventory import StockLevel, StockMovement
from app.models.orders import Order, OrderItem, OrderStatusHistory
from app.models.payments import Payment
from app.models.refunds import Refund
from app.models.returns import Return, ReturnInspection, ReturnItem
from app.models.support import CaseMessage, SupportCase
from app.services.inventory_service import restock_return
from app.services.notification_service import enqueue_event, resolve_customer_notification_target
from app.services.refund_service import create_refund


async def _add_audit(
    db: AsyncSession,
    *,
    source: str,
    actor_id: str,
    actor_role: str,
    action: str,
    entity: str,
    entity_code: str,
    before_state: dict[str, Any] | None = None,
    after_state: dict[str, Any] | None = None,
    reason: str | None = None,
) -> None:
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD"),
            source=source,
            actor_id=actor_id,
            actor_role=actor_role,
            action=action,
            entity=entity,
            entity_code=entity_code,
            before_state=json.dumps(before_state) if before_state is not None else None,
            after_state=json.dumps(after_state) if after_state is not None else None,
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
    message: str,
    link: str | None = None,
    event_type: str = "return.update",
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
    )


async def _get_delivered_at(db: AsyncSession, order: Order) -> datetime:
    hist = await db.scalar(
        select(OrderStatusHistory.at)
        .where(OrderStatusHistory.order_id == order.id, OrderStatusHistory.to_status == "delivered")
        .order_by(OrderStatusHistory.at.desc())
        .limit(1)
    )
    if hist is not None:
        return hist if hist.tzinfo else hist.replace(tzinfo=UTC)
    asg = await db.scalar(
        select(DeliveryAssignment.completed_at)
        .where(DeliveryAssignment.order_id == order.id, DeliveryAssignment.status == "delivered")
        .order_by(DeliveryAssignment.completed_at.desc())
        .limit(1)
    )
    if asg is not None:
        return asg if asg.tzinfo else asg.replace(tzinfo=UTC)
    return order.updated_at if order.updated_at.tzinfo else order.updated_at.replace(tzinfo=UTC)


async def get_order_return_eligibility(
    db: AsyncSession,
    *,
    order_code: str,
    customer_id: UUID,
    now: datetime | None = None,
) -> dict[str, Any]:
    ref_now = now or datetime.now(UTC)
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)
    if order.status != "delivered":
        return {
            "orderCode": order.order_code,
            "delivered": False,
            "items": [],
            "reason": f"Order is in status {order.status}; returns allowed only after delivery",
        }

    delivered_at = await _get_delivered_at(db, order)
    rows = (
        await db.execute(
            select(OrderItem, Sku, ReturnPolicy)
            .join(Sku, Sku.id == OrderItem.sku_id)
            .join(ReturnPolicy, ReturnPolicy.policy_code == OrderItem.return_policy_code)
            .where(OrderItem.order_id == order.id)
            .order_by(OrderItem.line_code.asc())
        )
    ).all()

    items_out: list[dict[str, Any]] = []
    for oi, sku, pol in rows:
        used_qty = int(
            (
                await db.scalar(
                    select(func.coalesce(func.sum(ReturnItem.qty), 0))
                    .join(Return, Return.id == ReturnItem.return_id)
                    .where(
                        ReturnItem.order_item_id == oi.id,
                        Return.status != "rejected",
                    )
                )
            )
            or 0
        )
        max_qty = (
            0 if oi.item_status == "cancelled" else max(0, oi.qty_ordered - oi.short_qty - used_qty)
        )
        window_end = delivered_at + timedelta(hours=pol.window_hours)
        complaint_only = pol.policy_type == "quality_complaint_only"
        non_returnable = pol.policy_type == "non_returnable"
        in_window = ref_now <= window_end

        if max_qty <= 0:
            eligible = False
            reason = "No returnable quantity remaining"
        elif complaint_only:
            eligible = False
            reason = (
                "Fresh/perishable items are complaint-only (submit quality complaint with photo)"
            )
        elif non_returnable:
            eligible = False
            reason = "Non-returnable item"
        elif not in_window:
            eligible = False
            reason = "Return window has expired"
        else:
            eligible = True
            reason = "Eligible for return"

        items_out.append(
            {
                "lineCode": oi.line_code,
                "skuCode": sku.sku_code,
                "name": oi.name,
                "department": oi.department,
                "policyCode": pol.policy_code,
                "policyType": pol.policy_type,
                "eligible": eligible,
                "complaintOnly": complaint_only,
                "returnableQty": max_qty,
                "windowEndsAt": window_end.isoformat(),
                "serialTracked": oi.serial_tracked,
                "reason": reason,
            }
        )

    return {
        "orderCode": order.order_code,
        "delivered": True,
        "deliveredAt": delivered_at.isoformat(),
        "items": items_out,
    }


async def create_return_request(
    db: AsyncSession,
    *,
    customer_id: UUID,
    customer_code: str,
    order_code: str,
    items: list[dict[str, Any]],
    reason: str,
    notes: str | None,
    evidence_object_key: str | None,
    now: datetime | None = None,
) -> dict[str, Any]:
    ref_now = now or datetime.now(UTC)
    if now is None:
        from app.core.config import get_settings

        day_start = ref_now - timedelta(days=1)
        recent_cnt = int(
            (
                await db.scalar(
                    select(func.count(Return.id)).where(
                        Return.customer_id == customer_id,
                        Return.created_at >= day_start,
                    )
                )
            )
            or 0
        )
        if recent_cnt >= get_settings().RETURN_REFUND_MAX_PER_DAY:
            raise AppError(
                code="RATE_LIMITED",
                message="Daily return request limit reached. Please contact support.",
                http_status=429,
            )
    order = await db.scalar(
        select(Order)
        .where(Order.order_code == order_code, Order.customer_id == customer_id)
        .with_for_update()
    )
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)
    if order.status != "delivered":
        raise AppError(
            code="INVALID_STATE",
            message=f"Returns are allowed only for delivered orders (got {order.status})",
            http_status=409,
        )

    delivered_at = await _get_delivered_at(db, order)
    line_codes = [str(i["lineCode"]) for i in items]
    oi_rows = (
        await db.execute(
            select(OrderItem, ReturnPolicy)
            .join(ReturnPolicy, ReturnPolicy.policy_code == OrderItem.return_policy_code)
            .where(OrderItem.order_id == order.id, OrderItem.line_code.in_(line_codes))
        )
    ).all()
    oi_map = {oi.line_code: (oi, pol) for oi, pol in oi_rows}
    if len(oi_map) != len(set(line_codes)):
        raise AppError(
            code="NOT_FOUND", message="One or more order lines not found", http_status=404
        )

    # Fresh produce -> create quality complaint support case instead of return
    has_complaint_only = any(
        oi_map[lc][1].policy_type == "quality_complaint_only" for lc in line_codes
    )
    if has_complaint_only:
        if not evidence_object_key:
            raise AppError(
                code="VALIDATION_ERROR",
                message="Photo evidence is required for fresh produce quality complaints",
                http_status=422,
            )
        case_code = await next_business_code(db, "CASE")
        case = SupportCase(
            case_code=case_code,
            source=order.source,
            customer_id=customer_id,
            order_id=order.id,
            category="quality_complaint",
            priority="high",
            status="open",
            sla_due_at=ref_now + timedelta(hours=4),
        )
        db.add(case)
        await db.flush()
        db.add(
            CaseMessage(
                source=order.source,
                case_id=case.id,
                author_id=customer_code,
                author_role="customer",
                internal=False,
                body=(
                    f"{reason}"
                    + (f" — {notes}" if notes else "")
                    + f" [photo:{evidence_object_key}]"
                ),
            )
        )
        await _add_audit(
            db,
            source=order.source,
            actor_id=customer_code,
            actor_role="customer",
            action="support.case.create",
            entity="support_case",
            entity_code=case_code,
            after_state={"category": "quality_complaint", "orderCode": order.order_code},
        )
        await db.commit()
        return {
            "kind": "support_case",
            "caseCode": case_code,
            "category": "quality_complaint",
            "status": "open",
        }

    for item in items:
        lc = str(item["lineCode"])
        qty = int(item["qty"])
        oi, pol = oi_map[lc]
        if pol.policy_type == "non_returnable":
            raise AppError(
                code="NOT_RETURNABLE",
                message=f"Item {oi.name} is non-returnable",
                http_status=409,
            )
        window_end = delivered_at + timedelta(hours=pol.window_hours)
        if ref_now > window_end:
            raise AppError(
                code="RETURN_WINDOW_EXPIRED",
                message=f"Return window expired for {oi.name}",
                http_status=409,
            )
        used_qty = int(
            (
                await db.scalar(
                    select(func.coalesce(func.sum(ReturnItem.qty), 0))
                    .join(Return, Return.id == ReturnItem.return_id)
                    .where(ReturnItem.order_item_id == oi.id, Return.status != "rejected")
                )
            )
            or 0
        )
        max_qty = (
            0 if oi.item_status == "cancelled" else max(0, oi.qty_ordered - oi.short_qty - used_qty)
        )
        if qty <= 0 or qty > max_qty:
            raise AppError(
                code="VALIDATION_ERROR",
                message=f"Invalid return qty {qty} for {oi.name} (max {max_qty})",
                http_status=422,
            )
        if oi.serial_tracked and not item.get("serialNumber"):
            raise AppError(
                code="VALIDATION_ERROR",
                message=f"Serial number is required to return {oi.name}",
                http_status=422,
            )

    ret_code = await next_business_code(db, "RET")
    full_reason = f"{reason}" + (f" | {notes}" if notes else "")
    ret = Return(
        return_code=ret_code,
        source=order.source,
        order_id=order.id,
        customer_id=customer_id,
        reason=full_reason,
        evidence_object_key=evidence_object_key,
        status="requested",
    )
    db.add(ret)
    await db.flush()

    for item in items:
        oi, _ = oi_map[str(item["lineCode"])]
        db.add(
            ReturnItem(
                source=order.source,
                return_id=ret.id,
                order_item_id=oi.id,
                qty=int(item["qty"]),
            )
        )

    await _add_audit(
        db,
        source=order.source,
        actor_id=customer_code,
        actor_role="customer",
        action="return.request",
        entity="return",
        entity_code=ret_code,
        after_state={"orderCode": order.order_code, "status": "requested"},
        reason=full_reason,
    )
    await _add_notification(
        db,
        source=order.source,
        target_role="support_agent",
        message=f"New return request {ret_code} for order {order.order_code}.",
        link=f"/support/returns/{ret_code}",
    )
    await db.commit()
    return {
        "kind": "return",
        "returnCode": ret_code,
        "orderCode": order.order_code,
        "status": ret.status,
    }


def _return_summary(ret: Return, order_code: str) -> dict[str, Any]:
    return {
        "returnCode": ret.return_code,
        "orderCode": order_code,
        "status": ret.status,
        "reason": ret.reason,
        "pickupPartnerId": ret.pickup_partner_id,
        "decidedBy": ret.decided_by,
        "decidedAt": ret.decided_at.isoformat() if ret.decided_at else None,
        "createdAt": ret.created_at.isoformat(),
    }


async def list_customer_returns(db: AsyncSession, *, customer_id: UUID) -> dict[str, Any]:
    rows = (
        await db.execute(
            select(Return, Order.order_code)
            .join(Order, Order.id == Return.order_id)
            .where(Return.customer_id == customer_id)
            .order_by(Return.created_at.desc())
        )
    ).all()
    items = [_return_summary(r, oc) for r, oc in rows]
    return {"items": items, "count": len(items)}


async def get_return_detail(
    db: AsyncSession,
    *,
    return_code: str,
    customer_id: UUID | None = None,
) -> dict[str, Any]:
    stmt = (
        select(Return, Order.order_code)
        .join(Order, Order.id == Return.order_id)
        .where(Return.return_code == return_code)
    )
    if customer_id is not None:
        stmt = stmt.where(Return.customer_id == customer_id)
    row = (await db.execute(stmt)).first()
    if row is None:
        raise AppError(code="NOT_FOUND", message="Return not found", http_status=404)
    ret, oc = row
    ri_rows = (
        await db.execute(
            select(ReturnItem, OrderItem, Sku)
            .join(OrderItem, OrderItem.id == ReturnItem.order_item_id)
            .join(Sku, Sku.id == OrderItem.sku_id)
            .where(ReturnItem.return_id == ret.id)
        )
    ).all()
    insp = await db.scalar(select(ReturnInspection).where(ReturnInspection.return_id == ret.id))
    data = _return_summary(ret, oc)
    data["items"] = [
        {
            "lineCode": oi.line_code,
            "skuCode": sku.sku_code,
            "name": oi.name,
            "qty": ri.qty,
        }
        for ri, oi, sku in ri_rows
    ]
    data["inspection"] = (
        {
            "inspectorId": insp.inspector_id,
            "restockEligible": insp.restock_eligible,
            "note": insp.note,
            "inspectedAt": insp.inspected_at.isoformat(),
        }
        if insp is not None
        else None
    )
    return data


async def cancel_customer_return(
    db: AsyncSession,
    *,
    return_code: str,
    customer_id: UUID,
    customer_code: str,
) -> dict[str, Any]:
    ret = await db.scalar(
        select(Return)
        .where(Return.return_code == return_code, Return.customer_id == customer_id)
        .with_for_update()
    )
    if ret is None:
        raise AppError(code="NOT_FOUND", message="Return not found", http_status=404)
    if ret.status not in ("requested", "approved"):
        raise AppError(
            code="INVALID_STATE",
            message=f"Return cannot be cancelled from status {ret.status}",
            http_status=409,
        )
    prev = ret.status
    ret.status = "rejected"
    ret.decided_by = customer_code
    ret.decided_at = datetime.now(UTC)
    ret.reason = f"{ret.reason} [Cancelled by customer]"
    await _add_audit(
        db,
        source=ret.source,
        actor_id=customer_code,
        actor_role="customer",
        action="return.cancel",
        entity="return",
        entity_code=ret.return_code,
        before_state={"status": prev},
        after_state={"status": "rejected"},
    )
    await db.commit()
    return {"returnCode": ret.return_code, "status": ret.status}


async def list_staff_returns(
    db: AsyncSession, *, status_filter: str | None = None
) -> dict[str, Any]:
    stmt = (
        select(Return, Order.order_code)
        .join(Order, Order.id == Return.order_id)
        .order_by(Return.created_at.desc())
    )
    if status_filter:
        stmt = stmt.where(Return.status == status_filter)
    rows = (await db.execute(stmt)).all()
    items = [_return_summary(r, oc) for r, oc in rows]
    return {"items": items, "count": len(items)}


async def decide_return_request(
    db: AsyncSession,
    *,
    return_code: str,
    decision: str,
    reason: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    ret = await db.scalar(select(Return).where(Return.return_code == return_code).with_for_update())
    if ret is None:
        raise AppError(code="NOT_FOUND", message="Return not found", http_status=404)
    target = "approved" if decision == "approve" else "rejected"
    if ret.status == target:
        return {"returnCode": ret.return_code, "status": ret.status, "idempotent": True}
    if ret.status != "requested":
        raise AppError(
            code="INVALID_STATE",
            message=f"Return cannot be decided from status {ret.status}",
            http_status=409,
        )
    if decision == "reject" and not reason:
        raise AppError(
            code="VALIDATION_ERROR",
            message="Rejection reason is required",
            http_status=422,
        )
    now = datetime.now(UTC)
    prev = ret.status
    ret.status = target
    ret.decided_by = actor.employee_id
    ret.decided_at = now
    if reason:
        ret.reason = f"{ret.reason} | {reason}"
    await _add_audit(
        db,
        source=ret.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action=f"return.{decision}",
        entity="return",
        entity_code=ret.return_code,
        before_state={"status": prev},
        after_state={"status": target},
        reason=reason,
    )
    await _add_notification(
        db,
        source=ret.source,
        customer_id=ret.customer_id,
        message=f"Your return request {ret.return_code} was {target}.",
        link=f"/returns/{ret.return_code}",
    )
    await db.commit()
    return {"returnCode": ret.return_code, "status": ret.status}


async def assign_return_pickup(
    db: AsyncSession,
    *,
    return_code: str,
    partner_code: str,
    actor: PermissionActor,
) -> dict[str, Any]:
    ret = await db.scalar(select(Return).where(Return.return_code == return_code).with_for_update())
    if ret is None:
        raise AppError(code="NOT_FOUND", message="Return not found", http_status=404)
    if ret.status not in ("approved", "pickup_assigned", "pickup_scheduled"):
        raise AppError(
            code="INVALID_STATE",
            message=f"Pickup can only be assigned for approved returns (got {ret.status})",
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
            code="INVALID_PARTNER", message="Active delivery partner not found", http_status=400
        )
    prev = ret.status
    ret.pickup_partner_id = partner.employee_id
    if ret.flow != "v2":
        ret.status = "pickup_assigned"
    await _add_audit(
        db,
        source=ret.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="return.assign_pickup",
        entity="return",
        entity_code=ret.return_code,
        before_state={"status": prev},
        after_state={"status": "pickup_assigned", "partnerCode": partner.employee_id},
    )
    await _add_notification(
        db,
        source=ret.source,
        target_role="delivery_partner",
        target_user=partner.employee_id,
        message=f"Reverse pickup {ret.return_code} assigned to you.",
        link=f"/delivery/returns/{ret.return_code}",
    )
    await db.commit()
    return {
        "returnCode": ret.return_code,
        "status": ret.status,
        "partnerCode": partner.employee_id,
    }


async def list_partner_return_pickups(
    db: AsyncSession, *, actor: PermissionActor
) -> dict[str, Any]:
    rows = (
        await db.execute(
            select(Return, Order.order_code)
            .join(Order, Order.id == Return.order_id)
            .where(Return.pickup_partner_id == actor.employee_id)
            .order_by(Return.created_at.desc())
        )
    ).all()
    items = [_return_summary(r, oc) for r, oc in rows]
    return {"items": items, "count": len(items)}


async def record_return_pickup(
    db: AsyncSession,
    *,
    return_code: str,
    outcome: str,
    note: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    ret = await db.scalar(
        select(Return)
        .where(Return.return_code == return_code, Return.pickup_partner_id == actor.employee_id)
        .with_for_update()
    )
    if ret is None:
        raise AppError(code="NOT_FOUND", message="Return pickup not found", http_status=404)
    if outcome == "collected" and ret.status == "collected":
        return {"returnCode": ret.return_code, "status": ret.status, "idempotent": True}
    if ret.status != "pickup_assigned":
        raise AppError(
            code="INVALID_STATE",
            message=f"Pickup cannot be recorded from status {ret.status}",
            http_status=409,
        )
    if outcome == "collected":
        ret.status = "collected"
        await _add_audit(
            db,
            source=ret.source,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="return.pickup_collected",
            entity="return",
            entity_code=ret.return_code,
            before_state={"status": "pickup_assigned"},
            after_state={"status": "collected"},
            reason=note,
        )
        await db.commit()
        return {"returnCode": ret.return_code, "status": ret.status}

    await _add_audit(
        db,
        source=ret.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="return.pickup_failed",
        entity="return",
        entity_code=ret.return_code,
        before_state={"status": "pickup_assigned"},
        after_state={"status": "pickup_assigned"},
        reason=note or "Pickup failed",
    )
    await _add_notification(
        db,
        source=ret.source,
        target_role="support_agent",
        message=f"Return pickup {ret.return_code} failed: {note or 'Customer unavailable'}.",
        link=f"/support/returns/{ret.return_code}",
    )
    await db.commit()
    return {"returnCode": ret.return_code, "status": ret.status, "pickupFailed": True}


async def handover_return_to_warehouse(
    db: AsyncSession,
    *,
    return_code: str,
    actor: PermissionActor,
) -> dict[str, Any]:
    stmt = select(Return).where(Return.return_code == return_code).with_for_update()
    if actor.role_code == "delivery_partner":
        stmt = stmt.where(Return.pickup_partner_id == actor.employee_id)
    ret = await db.scalar(stmt)
    if ret is None:
        raise AppError(code="NOT_FOUND", message="Return not found", http_status=404)
    if ret.status == "handed_to_warehouse":
        return {"returnCode": ret.return_code, "status": ret.status, "idempotent": True}
    if ret.status != "collected":
        raise AppError(
            code="INVALID_STATE",
            message=f"Return must be collected before warehouse handover (got {ret.status})",
            http_status=409,
        )
    ret.status = "handed_to_warehouse"
    await _add_audit(
        db,
        source=ret.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="return.handover_warehouse",
        entity="return",
        entity_code=ret.return_code,
        before_state={"status": "collected"},
        after_state={"status": "handed_to_warehouse"},
    )
    await db.commit()
    return {"returnCode": ret.return_code, "status": ret.status}


async def inspect_return(
    db: AsyncSession,
    *,
    return_code: str,
    inspected_items: list[dict[str, Any]],
    note: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    ret = await db.scalar(select(Return).where(Return.return_code == return_code).with_for_update())
    if ret is None:
        raise AppError(code="NOT_FOUND", message="Return not found", http_status=404)
    order = await db.scalar(select(Order).where(Order.id == ret.order_id).with_for_update())
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)
    if actor.scope == "own_warehouse" and actor.warehouse_code != order.warehouse_code:
        raise AppError(
            code="FORBIDDEN", message="Order belongs to another warehouse", http_status=403
        )
    if ret.status in ("inspected_accepted", "inspected_damaged"):
        return {"returnCode": ret.return_code, "status": ret.status, "idempotent": True}
    if ret.status not in ("collected", "handed_to_warehouse"):
        raise AppError(
            code="INVALID_STATE",
            message=f"Return cannot be inspected from status {ret.status}",
            http_status=409,
        )

    ri_rows = (
        await db.execute(
            select(ReturnItem, OrderItem, Product, ReturnPolicy)
            .join(OrderItem, OrderItem.id == ReturnItem.order_item_id)
            .join(Sku, Sku.id == OrderItem.sku_id)
            .join(Product, Product.id == Sku.product_id)
            .join(ReturnPolicy, ReturnPolicy.policy_code == OrderItem.return_policy_code)
            .where(ReturnItem.return_id == ret.id)
        )
    ).all()
    insp_map = {str(i["lineCode"]): i for i in inspected_items}

    refund_amount_paise = 0
    restock_any = False
    damaged_any = False
    rejected_reasons: list[str] = []

    for ri, oi, prod, pol in ri_rows:
        entry = insp_map.get(oi.line_code)
        if entry is None:
            raise AppError(
                code="VALIDATION_ERROR",
                message=f"Missing inspection decision for line {oi.line_code}",
                http_status=422,
            )
        cond = str(entry["condition"])
        if cond == "rejected":
            rejected_reasons.append(str(entry.get("note") or f"{oi.name} rejected"))
            continue
        if pol.policy_code == "rp-beauty-sealed" and not bool(entry.get("sealed", True)):
            rejected_reasons.append(f"{oi.name}: beauty item seal opened")
            continue
        if prod.department == "fashion" and not bool(entry.get("tagsIntact", True)):
            rejected_reasons.append(f"{oi.name}: fashion tags missing or item used")
            continue
        if oi.serial_tracked and oi.serial_numbers:
            serial = str(entry.get("serialNumber") or "")
            if serial not in oi.serial_numbers:
                rejected_reasons.append(f"{oi.name}: serial number mismatch")
                continue

        if cond == "good":
            restock_any = True
            await restock_return(
                db,
                return_code=ret.return_code,
                warehouse_code=order.warehouse_code,
                sku_id=oi.sku_id,
                qty=ri.qty,
                actor_id=actor.employee_id,
            )
        elif cond == "damaged":
            damaged_any = True
            st = await db.scalar(
                select(StockLevel)
                .where(
                    StockLevel.sku_id == oi.sku_id,
                    StockLevel.warehouse_code == order.warehouse_code,
                )
                .with_for_update()
            )
            if st is None:
                raise AppError(code="NOT_FOUND", message="Stock level not found", http_status=404)
            st.on_hand += ri.qty
            st.damaged += ri.qty
            st.version += 1
            db.add(
                StockMovement(
                    movement_code=await next_business_code(db, "MOV"),
                    warehouse_code=order.warehouse_code,
                    sku_id=oi.sku_id,
                    qty=ri.qty,
                    from_state="sold",
                    to_state="damaged",
                    reason="damaged",
                    reference_code=ret.return_code,
                    actor_id=actor.employee_id,
                )
            )
        else:
            raise AppError(
                code="VALIDATION_ERROR",
                message=f"Invalid inspection condition {cond}",
                http_status=422,
            )

        # Effective paid unit price (proportional if weight-adjusted/discounted)
        effective_unit = oi.line_total_paise // oi.qty_ordered
        refund_amount_paise += effective_unit * ri.qty

    now = datetime.now(UTC)
    db.add(
        ReturnInspection(
            source=ret.source,
            return_id=ret.id,
            inspector_id=actor.employee_id,
            restock_eligible=restock_any,
            note=note or ("; ".join(rejected_reasons) if rejected_reasons else None),
            inspected_at=now,
        )
    )

    refund_code: str | None = None
    if refund_amount_paise > 0:
        payment = await db.scalar(
            select(Payment)
            .where(Payment.order_id == order.id, Payment.status == "successful")
            .order_by(Payment.created_at.desc())
            .limit(1)
        )
        prior_refunded = int(
            (
                await db.scalar(
                    select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                        Refund.order_id == order.id,
                        Refund.status != "rejected",
                    )
                )
            )
            or 0
        )
        cap = max(0, order.final_payable_paise - prior_refunded)
        final_refund_paise = min(refund_amount_paise, cap)
        if final_refund_paise > 0:
            ref = await create_refund(
                db,
                order=order,
                payment=payment,
                amount_paise=final_refund_paise,
                reason=f"Return {ret.return_code} accepted",
                refund_source="return",
                initiated_by=actor.employee_id,
                auto_release=False,
                at=now,
            )
            ref.return_id = ret.id
            refund_code = ref.refund_code
        ret.status = "inspected_accepted" if restock_any else "inspected_damaged"
    else:
        ret.status = "rejected"
        if rejected_reasons:
            ret.reason = f"{ret.reason} | Rejected at inspection: {'; '.join(rejected_reasons)}"

    await _add_audit(
        db,
        source=ret.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="return.inspect",
        entity="return",
        entity_code=ret.return_code,
        after_state={
            "status": ret.status,
            "restockEligible": restock_any,
            "damaged": damaged_any,
            "refundCode": refund_code,
            "rejectedReasons": rejected_reasons,
        },
        reason=note,
    )
    await _add_notification(
        db,
        source=ret.source,
        customer_id=ret.customer_id,
        message=(
            f"Return {ret.return_code} inspection complete ({ret.status})."
            + (f" Refund {refund_code} requested." if refund_code else "")
        ),
        link=f"/returns/{ret.return_code}",
    )
    await db.commit()
    return {
        "returnCode": ret.return_code,
        "status": ret.status,
        "restockEligible": restock_any,
        "refundCode": refund_code,
        "rejectedReasons": rejected_reasons,
    }
