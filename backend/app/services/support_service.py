from __future__ import annotations

import json
import re
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.masking import mask_email, mask_name
from app.core.security import mask_phone
from app.models.governance import AuditLog
from app.models.identity import Customer, Staff
from app.models.orders import Order, OrderItem
from app.models.payments import Payment
from app.models.refunds import Refund
from app.models.returns import Return
from app.models.support import CannedReply, CaseMessage, SupportCase
from app.services.notification_service import enqueue_event, resolve_customer_notification_target
from app.services.refund_service import create_refund
from app.services.storage_service import media_url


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
    event_type: str = "support.update",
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


def _case_summary(case: SupportCase, order_code: str | None) -> dict[str, Any]:
    now = datetime.now(UTC)
    is_open = case.status not in ("resolved", "closed")
    sla_breached = bool(is_open and case.sla_due_at is not None and case.sla_due_at < now)
    return {
        "caseCode": case.case_code,
        "orderCode": order_code,
        "category": case.category,
        "priority": case.priority,
        "status": case.status,
        "assignedTo": case.assigned_to,
        "routedTo": case.routed_to,
        "linkedReturnCode": case.linked_return_code,
        "slaDueAt": case.sla_due_at.isoformat() if case.sla_due_at else None,
        "slaBreached": sla_breached,
        "createdAt": case.created_at.isoformat(),
        "updatedAt": case.updated_at.isoformat(),
    }


async def create_customer_case(
    db: AsyncSession,
    *,
    customer_id: UUID,
    customer_code: str,
    order_code: str | None,
    category: str,
    message: str,
    photo_object_key: str | None,
    preferred_resolution: str | None = None,
    contact_preference: str | None = None,
    item_codes: list[str] | None = None,
) -> dict[str, Any]:
    if category == "quality_complaint" and not photo_object_key:
        raise AppError(
            code="VALIDATION_ERROR",
            message="Photo evidence is required for quality complaints",
            http_status=422,
        )
    order: Order | None = None
    if order_code:
        order = await db.scalar(
            select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
        )
        if order is None:
            raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)

        existing = await db.scalar(
            select(SupportCase).where(
                SupportCase.customer_id == customer_id,
                SupportCase.order_id == order.id,
                SupportCase.status.in_(("open", "in_progress", "routed")),
            )
        )
        if existing is not None:
            summary = _case_summary(existing, order_code)
            summary["duplicate"] = True
            return summary

    now = datetime.now(UTC)
    priority = (
        "high" if category in ("quality_complaint", "payment_issue", "missing_item") else "normal"
    )
    sla_hours = 4 if priority == "high" else 24
    case_code = await next_business_code(db, "CASE")
    case = SupportCase(
        case_code=case_code,
        source=order.source if order else "real",
        customer_id=customer_id,
        order_id=order.id if order else None,
        category=category,
        priority=priority,
        status="open",
        sla_due_at=now + timedelta(hours=sla_hours),
    )
    db.add(case)
    await db.flush()

    body_text = message.strip()
    meta_parts: list[str] = []
    if preferred_resolution:
        meta_parts.append(f"resolution={preferred_resolution}")
    if contact_preference:
        meta_parts.append(f"contact={contact_preference}")
    if item_codes:
        meta_parts.append(f"items={', '.join(item_codes)}")
    if meta_parts:
        body_text = f"{body_text} [{' | '.join(meta_parts)}]"
    if photo_object_key:
        body_text = f"{body_text} [photo:{photo_object_key}]"
    db.add(
        CaseMessage(
            source=case.source,
            case_id=case.id,
            author_id=customer_code,
            author_role="customer",
            internal=False,
            body=body_text,
        )
    )
    await _add_audit(
        db,
        source=case.source,
        actor_id=customer_code,
        actor_role="customer",
        action="support.case.create",
        entity="support_case",
        entity_code=case_code,
        after_state={"category": category, "priority": priority, "orderCode": order_code},
    )
    await _add_notification(
        db,
        source=case.source,
        target_role="support_agent",
        message=f"New support case {case_code} ({category}).",
        link=f"/support/cases/{case_code}",
    )
    await db.commit()
    return _case_summary(case, order_code)


async def list_customer_cases(db: AsyncSession, *, customer_id: UUID) -> dict[str, Any]:
    rows = (
        await db.execute(
            select(SupportCase, Order.order_code)
            .outerjoin(Order, Order.id == SupportCase.order_id)
            .where(SupportCase.customer_id == customer_id)
            .order_by(SupportCase.created_at.desc())
        )
    ).all()
    items = [_case_summary(c, oc) for c, oc in rows]
    return {"items": items, "count": len(items)}


async def get_customer_case_detail(
    db: AsyncSession, *, case_code: str, customer_id: UUID
) -> dict[str, Any]:
    row = (
        await db.execute(
            select(SupportCase, Order.order_code)
            .outerjoin(Order, Order.id == SupportCase.order_id)
            .where(SupportCase.case_code == case_code, SupportCase.customer_id == customer_id)
        )
    ).first()
    if row is None:
        raise AppError(code="NOT_FOUND", message="Support case not found", http_status=404)
    case, oc = row
    msgs = list(
        (
            await db.execute(
                select(CaseMessage)
                .where(CaseMessage.case_id == case.id, CaseMessage.internal.is_(False))
                .order_by(CaseMessage.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    data = _case_summary(case, oc)
    data["messages"] = [
        {
            "authorRole": m.author_role,
            "body": m.body,
            "at": m.created_at.isoformat(),
        }
        for m in msgs
    ]
    return data


async def customer_reply_case(
    db: AsyncSession,
    *,
    case_code: str,
    customer_id: UUID,
    customer_code: str,
    body: str,
) -> dict[str, Any]:
    case = await db.scalar(
        select(SupportCase)
        .where(SupportCase.case_code == case_code, SupportCase.customer_id == customer_id)
        .with_for_update()
    )
    if case is None:
        raise AppError(code="NOT_FOUND", message="Support case not found", http_status=404)
    if case.status in ("resolved", "closed"):
        case.status = "open"
    elif case.status == "pending_customer":
        case.status = "in_progress"
    db.add(
        CaseMessage(
            source=case.source,
            case_id=case.id,
            author_id=customer_code,
            author_role="customer",
            internal=False,
            body=body.strip(),
        )
    )
    await db.commit()
    return await get_customer_case_detail(db, case_code=case_code, customer_id=customer_id)


async def customer_resolve_case(
    db: AsyncSession,
    *,
    case_code: str,
    customer_id: UUID,
    customer_code: str,
) -> dict[str, Any]:
    case = await db.scalar(
        select(SupportCase)
        .where(SupportCase.case_code == case_code, SupportCase.customer_id == customer_id)
        .with_for_update()
    )
    if case is None:
        raise AppError(code="NOT_FOUND", message="Support case not found", http_status=404)
    case.status = "resolved"
    await _add_audit(
        db,
        source=case.source,
        actor_id=customer_code,
        actor_role="customer",
        action="support.case.resolve",
        entity="support_case",
        entity_code=case_code,
        after_state={"status": "resolved"},
    )
    await db.commit()
    return await get_customer_case_detail(db, case_code=case_code, customer_id=customer_id)


async def list_staff_cases(
    db: AsyncSession,
    *,
    status_filter: str | None = None,
    category_filter: str | None = None,
    priority_filter: str | None = None,
    assigned_to: str | None = None,
    assigned_to_me: bool = False,
    unassigned: bool = False,
    actor_employee_id: str | None = None,
    sla_breached: bool | None = None,
    q: str | None = None,
    sort_by: str = "created_desc",
    page: int = 1,
    limit: int = 50,
) -> dict[str, Any]:
    stmt = (
        select(SupportCase, Order.order_code, Customer)
        .outerjoin(Order, Order.id == SupportCase.order_id)
        .join(Customer, Customer.id == SupportCase.customer_id)
    )
    if status_filter:
        stmt = stmt.where(SupportCase.status == status_filter)
    if category_filter:
        stmt = stmt.where(SupportCase.category == category_filter)
    if priority_filter:
        stmt = stmt.where(SupportCase.priority == priority_filter)
    if assigned_to_me and actor_employee_id:
        stmt = stmt.where(SupportCase.assigned_to == actor_employee_id)
    elif unassigned:
        stmt = stmt.where(SupportCase.assigned_to.is_(None))
    elif assigned_to:
        stmt = stmt.where(SupportCase.assigned_to == assigned_to)
    if sla_breached is True:
        now = datetime.now(UTC)
        stmt = stmt.where(
            SupportCase.status.notin_(("resolved", "closed")),
            SupportCase.sla_due_at.is_not(None),
            SupportCase.sla_due_at < now,
        )
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                SupportCase.case_code.ilike(pattern),
                Order.order_code.ilike(pattern),
                Customer.customer_code.ilike(pattern),
                Customer.full_name.ilike(pattern),
                Customer.phone_e164.ilike(pattern),
            )
        )

    if sort_by == "sla_asc":
        stmt = stmt.order_by(
            SupportCase.sla_due_at.asc().nulls_last(), SupportCase.created_at.desc()
        )
    elif sort_by == "priority_desc":
        stmt = stmt.order_by(SupportCase.priority.asc(), SupportCase.created_at.desc())
    else:
        stmt = stmt.order_by(SupportCase.created_at.desc())

    total_stmt = select(func.count()).select_from(stmt.subquery())
    total = int((await db.execute(total_stmt)).scalar() or 0)
    safe_page = max(1, page)
    safe_limit = min(max(1, limit), 100)
    rows = (await db.execute(stmt.offset((safe_page - 1) * safe_limit).limit(safe_limit))).all()
    items = []
    for c, oc, cust in rows:
        item = _case_summary(c, oc)
        item["customer"] = {
            "customerCode": cust.customer_code,
            "name": mask_name(cust.full_name),
            "phone": mask_phone(cust.phone_e164),
            "email": mask_email(cust.email),
            "masked": True,
        }
        items.append(item)
    return {"items": items, "count": total, "page": safe_page, "limit": safe_limit}


async def get_case_counts(db: AsyncSession, *, actor_employee_id: str) -> dict[str, int]:
    now = datetime.now(UTC)
    cases = list((await db.execute(select(SupportCase))).scalars().all())
    open_count = sum(1 for c in cases if c.status == "open")
    in_progress_count = sum(1 for c in cases if c.status in ("in_progress", "pending_customer"))
    routed_count = sum(1 for c in cases if c.status == "routed")
    resolved_count = sum(1 for c in cases if c.status in ("resolved", "closed"))
    assigned_to_me = sum(
        1
        for c in cases
        if c.assigned_to == actor_employee_id and c.status not in ("resolved", "closed")
    )
    unassigned = sum(
        1 for c in cases if c.assigned_to is None and c.status not in ("resolved", "closed")
    )
    sla_breached = sum(
        1
        for c in cases
        if c.status not in ("resolved", "closed")
        and c.sla_due_at is not None
        and c.sla_due_at < now
    )
    return {
        "total": len(cases),
        "open": open_count,
        "inProgress": in_progress_count,
        "routed": routed_count,
        "resolved": resolved_count,
        "assignedToMe": assigned_to_me,
        "unassigned": unassigned,
        "slaBreached": sla_breached,
    }


async def get_staff_case_detail(db: AsyncSession, *, case_code: str) -> dict[str, Any]:
    row = (
        await db.execute(
            select(SupportCase, Order, Customer)
            .outerjoin(Order, Order.id == SupportCase.order_id)
            .join(Customer, Customer.id == SupportCase.customer_id)
            .where(SupportCase.case_code == case_code)
        )
    ).first()
    if row is None:
        raise AppError(code="NOT_FOUND", message="Support case not found", http_status=404)
    case, order, cust = row
    msgs = list(
        (
            await db.execute(
                select(CaseMessage)
                .where(CaseMessage.case_id == case.id)
                .order_by(CaseMessage.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    data = _case_summary(case, order.order_code if order else None)
    photo_key: str | None = None
    for m in msgs:
        match = re.search(r"\[photo:([^\]]+)\]", m.body)
        if match:
            photo_key = match.group(1).strip()
            break
    data["photoObjectKey"] = photo_key
    data["photoUrl"] = (
        media_url(photo_key, f"/api/v1/uploads/staff/{photo_key}")
        if photo_key and photo_key.startswith("support/")
        else None
    )
    data["customer"] = {
        "id": str(cust.id),
        "customerCode": cust.customer_code,
        "name": mask_name(cust.full_name),
        "phone": mask_phone(cust.phone_e164),
        "email": mask_email(cust.email),
        "masked": True,
    }
    if order is not None:
        order_items = list(
            (
                await db.execute(
                    select(OrderItem)
                    .where(OrderItem.order_id == order.id)
                    .order_by(OrderItem.line_code.asc())
                )
            )
            .scalars()
            .all()
        )
        data["linkedOrder"] = {
            "orderCode": order.order_code,
            "status": order.status,
            "paymentMethod": order.payment_method,
            "paymentStatus": order.payment_status,
            "payablePaise": order.final_payable_paise or order.payable_paise,
            "slotDate": order.slot_date.isoformat(),
            "slotCode": order.slot_code,
            "createdAt": order.created_at.isoformat(),
            "items": [
                {
                    "lineCode": it.line_code,
                    "name": it.name,
                    "department": it.department,
                    "qtyOrdered": it.qty_ordered,
                    "lineTotalPaise": it.line_total_paise,
                    "itemStatus": it.item_status,
                }
                for it in order_items
            ],
        }
    else:
        data["linkedOrder"] = None
    data["messages"] = [
        {
            "authorId": m.author_id,
            "authorRole": m.author_role,
            "internal": m.internal,
            "body": m.body,
            "at": m.created_at.isoformat(),
        }
        for m in msgs
    ]
    return data


async def assign_staff_case(
    db: AsyncSession,
    *,
    case_code: str,
    employee_id: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    case = await db.scalar(
        select(SupportCase).where(SupportCase.case_code == case_code).with_for_update()
    )
    if case is None:
        raise AppError(code="NOT_FOUND", message="Support case not found", http_status=404)
    target_emp = employee_id or actor.employee_id
    staff = await db.scalar(
        select(Staff).where(Staff.employee_id == target_emp, Staff.active.is_(True))
    )
    if staff is None:
        raise AppError(code="NOT_FOUND", message="Active staff member not found", http_status=404)
    prev_status = case.status
    case.assigned_to = staff.employee_id
    if case.status == "open":
        case.status = "in_progress"
    await _add_audit(
        db,
        source=case.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="support.case.assign",
        entity="support_case",
        entity_code=case.case_code,
        before_state={"status": prev_status},
        after_state={"status": case.status, "assignedTo": staff.employee_id},
    )
    await db.commit()
    return await get_staff_case_detail(db, case_code=case_code)


async def staff_reply_case(
    db: AsyncSession,
    *,
    case_code: str,
    body: str,
    internal: bool,
    actor: PermissionActor,
) -> dict[str, Any]:
    case = await db.scalar(
        select(SupportCase).where(SupportCase.case_code == case_code).with_for_update()
    )
    if case is None:
        raise AppError(code="NOT_FOUND", message="Support case not found", http_status=404)
    if not internal and case.status == "open":
        case.status = "in_progress"
    db.add(
        CaseMessage(
            source=case.source,
            case_id=case.id,
            author_id=actor.employee_id,
            author_role=actor.role_code,
            internal=internal,
            body=body.strip(),
        )
    )
    if not internal:
        await _add_notification(
            db,
            source=case.source,
            customer_id=case.customer_id,
            message=f"Support replied on case {case.case_code}.",
            link=f"/support/cases/{case.case_code}",
        )
    await db.commit()
    return await get_staff_case_detail(db, case_code=case_code)


async def update_case_status(
    db: AsyncSession,
    *,
    case_code: str,
    new_status: str,
    note: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    case = await db.scalar(
        select(SupportCase).where(SupportCase.case_code == case_code).with_for_update()
    )
    if case is None:
        raise AppError(code="NOT_FOUND", message="Support case not found", http_status=404)
    if case.status == new_status:
        return await get_staff_case_detail(db, case_code=case_code)
    if (
        case.status == "closed"
        and new_status == "open"
        and "case.escalate" not in actor.permissions
    ):
        raise AppError(
            code="FORBIDDEN",
            message="Only Support Lead can reopen a closed case",
            http_status=403,
        )
    prev = case.status
    case.status = new_status
    if note:
        db.add(
            CaseMessage(
                source=case.source,
                case_id=case.id,
                author_id=actor.employee_id,
                author_role=actor.role_code,
                internal=True,
                body=f"Status {prev} -> {new_status}: {note}",
            )
        )
    await _add_audit(
        db,
        source=case.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="support.case.status",
        entity="support_case",
        entity_code=case.case_code,
        before_state={"status": prev},
        after_state={"status": new_status},
        reason=note,
    )
    await db.commit()
    return await get_staff_case_detail(db, case_code=case_code)


async def escalate_case(
    db: AsyncSession,
    *,
    case_code: str,
    reason: str,
    target_employee_id: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    case = await db.scalar(
        select(SupportCase).where(SupportCase.case_code == case_code).with_for_update()
    )
    if case is None:
        raise AppError(code="NOT_FOUND", message="Support case not found", http_status=404)
    lead = None
    if target_employee_id:
        lead = await db.scalar(
            select(Staff).where(Staff.employee_id == target_employee_id, Staff.active.is_(True))
        )
    else:
        lead = await db.scalar(
            select(Staff).where(Staff.role_code == "support_lead", Staff.active.is_(True)).limit(1)
        )
    prev = case.status
    case.status = "routed"
    case.priority = "urgent"
    case.routed_to = lead.employee_id if lead else "support_lead"
    db.add(
        CaseMessage(
            source=case.source,
            case_id=case.id,
            author_id=actor.employee_id,
            author_role=actor.role_code,
            internal=True,
            body=f"Escalated to {case.routed_to}: {reason}",
        )
    )
    await _add_audit(
        db,
        source=case.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="support.case.escalate",
        entity="support_case",
        entity_code=case.case_code,
        before_state={"status": prev},
        after_state={"status": "routed", "routedTo": case.routed_to, "priority": "urgent"},
        reason=reason,
    )
    await _add_notification(
        db,
        source=case.source,
        target_role="support_lead",
        target_user=lead.employee_id if lead else None,
        message=f"Case {case.case_code} escalated: {reason}",
        link=f"/support/cases/{case.case_code}",
    )
    await db.commit()
    return await get_staff_case_detail(db, case_code=case_code)


async def request_refund_from_case(
    db: AsyncSession,
    *,
    case_code: str,
    amount_paise: int,
    reason: str,
    actor: PermissionActor,
    source: str | None = None,
) -> dict[str, Any]:
    case = await db.scalar(
        select(SupportCase).where(SupportCase.case_code == case_code).with_for_update()
    )
    if case is None:
        raise AppError(code="NOT_FOUND", message="Support case not found", http_status=404)
    if case.order_id is None:
        raise AppError(
            code="INVALID_STATE",
            message="Case is not linked to an order",
            http_status=409,
        )
    order = await db.scalar(select(Order).where(Order.id == case.order_id).with_for_update())
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)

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
    paid_cap = order.final_payable_paise or order.payable_paise
    if prior_refunded + amount_paise > paid_cap:
        raise AppError(
            code="REFUND_EXCEEDS_PAID",
            message="Requested refund exceeds remaining paid order amount",
            http_status=409,
        )

    payment = await db.scalar(
        select(Payment)
        .where(Payment.order_id == order.id, Payment.status == "successful")
        .order_by(Payment.created_at.desc())
        .limit(1)
    )
    refund_source = source or ("complaint" if case.category == "quality_complaint" else "goodwill")
    ref = await create_refund(
        db,
        order=order,
        payment=payment,
        amount_paise=amount_paise,
        reason=f"[{case.case_code}] {reason}",
        refund_source=refund_source,
        initiated_by=actor.employee_id,
        auto_release=False,
    )
    db.add(
        CaseMessage(
            source=case.source,
            case_id=case.id,
            author_id=actor.employee_id,
            author_role=actor.role_code,
            internal=True,
            body=f"Requested Finance refund {ref.refund_code} ({amount_paise} paise): {reason}",
        )
    )
    await _add_audit(
        db,
        source=case.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="support.case.request_refund",
        entity="support_case",
        entity_code=case.case_code,
        after_state={"refundCode": ref.refund_code, "amountPaise": amount_paise},
        reason=reason,
    )
    await db.commit()
    return {
        "caseCode": case.case_code,
        "refundCode": ref.refund_code,
        "refundStatus": ref.status,
        "amountPaise": ref.amount_paise,
    }


async def request_replacement_from_case(
    db: AsyncSession,
    *,
    case_code: str,
    line_code: str,
    qty: int,
    reason: str,
    actor: PermissionActor,
) -> dict[str, Any]:
    case = await db.scalar(
        select(SupportCase).where(SupportCase.case_code == case_code).with_for_update()
    )
    if case is None:
        raise AppError(code="NOT_FOUND", message="Support case not found", http_status=404)
    db.add(
        CaseMessage(
            source=case.source,
            case_id=case.id,
            author_id=actor.employee_id,
            author_role=actor.role_code,
            internal=True,
            body=f"Replacement requested for line {line_code} (qty {qty}): {reason}",
        )
    )
    await _add_audit(
        db,
        source=case.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="support.case.request_replacement",
        entity="support_case",
        entity_code=case.case_code,
        after_state={"lineCode": line_code, "qty": qty},
        reason=reason,
    )
    await _add_notification(
        db,
        source=case.source,
        target_role="operations_manager",
        message=f"Replacement requested for {case.case_code} ({line_code} x{qty}).",
        link=f"/support/cases/{case.case_code}",
    )
    await db.commit()
    return {"caseCode": case.case_code, "lineCode": line_code, "qty": qty, "logged": True}


async def link_return_to_case(
    db: AsyncSession,
    *,
    case_code: str,
    return_code: str,
    actor: PermissionActor,
) -> dict[str, Any]:
    case = await db.scalar(
        select(SupportCase).where(SupportCase.case_code == case_code).with_for_update()
    )
    if case is None:
        raise AppError(code="NOT_FOUND", message="Support case not found", http_status=404)
    ret = await db.scalar(select(Return).where(Return.return_code == return_code))
    if ret is None:
        raise AppError(code="NOT_FOUND", message="Return request not found", http_status=404)
    before = {"linkedReturnCode": case.linked_return_code}
    case.linked_return_code = ret.return_code
    db.add(
        CaseMessage(
            source=case.source,
            case_id=case.id,
            author_id=actor.employee_id,
            author_role=actor.role_code,
            internal=True,
            body=f"Linked return request {ret.return_code} (status: {ret.status}).",
        )
    )
    await _add_audit(
        db,
        source=case.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="support.case.link_return",
        entity="support_case",
        entity_code=case.case_code,
        before_state=before,
        after_state={"linkedReturnCode": ret.return_code},
    )
    await db.commit()
    return await get_staff_case_detail(db, case_code=case_code)


async def search_support_customers_and_orders(
    db: AsyncSession,
    *,
    q: str,
) -> dict[str, Any]:
    query_str = q.strip()
    if len(query_str) < 2:
        return {"customers": [], "orders": []}
    pattern = f"%{query_str}%"
    custs = list(
        (
            await db.execute(
                select(Customer)
                .where(
                    or_(
                        Customer.customer_code.ilike(pattern),
                        Customer.full_name.ilike(pattern),
                        Customer.phone_e164.ilike(pattern),
                        Customer.email.ilike(pattern),
                    )
                )
                .order_by(Customer.created_at.desc())
                .limit(20)
            )
        )
        .scalars()
        .all()
    )
    order_rows = (
        await db.execute(
            select(Order, Customer)
            .join(Customer, Customer.id == Order.customer_id)
            .where(
                or_(
                    Order.order_code.ilike(pattern),
                    Customer.customer_code.ilike(pattern),
                    Customer.phone_e164.ilike(pattern),
                )
            )
            .order_by(Order.created_at.desc())
            .limit(20)
        )
    ).all()
    return {
        "customers": [
            {
                "id": str(c.id),
                "customerCode": c.customer_code,
                "name": mask_name(c.full_name),
                "phone": mask_phone(c.phone_e164),
                "email": mask_email(c.email),
                "masked": True,
            }
            for c in custs
        ],
        "orders": [
            {
                "orderCode": o.order_code,
                "status": o.status,
                "paymentMethod": o.payment_method,
                "paymentStatus": o.payment_status,
                "payablePaise": o.final_payable_paise or o.payable_paise,
                "createdAt": o.created_at.isoformat(),
                "customerCode": c.customer_code,
                "customerName": mask_name(c.full_name),
            }
            for o, c in order_rows
        ],
    }


async def list_canned_replies(db: AsyncSession) -> list[dict[str, Any]]:
    rows = list(
        (
            await db.execute(
                select(CannedReply)
                .where(CannedReply.active.is_(True))
                .order_by(CannedReply.category.asc(), CannedReply.title.asc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(r.id),
            "title": r.title,
            "category": r.category,
            "body": r.body,
            "createdBy": r.created_by,
        }
        for r in rows
    ]


async def create_canned_reply(
    db: AsyncSession,
    *,
    title: str,
    category: str,
    body: str,
    actor: PermissionActor,
) -> dict[str, Any]:
    row = CannedReply(
        title=title.strip(),
        category=category.strip() or "general",
        body=body.strip(),
        created_by=actor.employee_id,
        active=True,
    )
    db.add(row)
    await _add_audit(
        db,
        source="real",
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="support.canned_reply.create",
        entity="canned_reply",
        entity_code=title.strip(),
        after_state={"category": category.strip() or "general"},
    )
    await db.commit()
    await db.refresh(row)
    return {
        "id": str(row.id),
        "title": row.title,
        "category": row.category,
        "body": row.body,
        "createdBy": row.created_by,
    }


async def delete_canned_reply(
    db: AsyncSession,
    *,
    reply_id: UUID,
    actor: PermissionActor,
) -> dict[str, Any]:
    row = await db.scalar(select(CannedReply).where(CannedReply.id == reply_id))
    if row is None:
        raise AppError(code="NOT_FOUND", message="Canned reply not found", http_status=404)
    row.active = False
    await _add_audit(
        db,
        source="real",
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="support.canned_reply.delete",
        entity="canned_reply",
        entity_code=row.title,
    )
    await db.commit()
    return {"id": str(row.id), "deleted": True}
