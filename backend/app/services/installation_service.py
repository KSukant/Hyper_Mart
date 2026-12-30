from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.catalogue import Product
from app.models.governance import AuditLog
from app.models.installations import (
    FitCheckResult,
    FitCheckTemplate,
    InstallationEvent,
    InstallationRequest,
    InstallationTerm,
)
from app.models.orders import Order, OrderItem
from app.services.notification_service import enqueue_event

_APPLIANCE_CATEGORIES = frozenset(
    {"elec-tv", "elec-appliances", "elec-refrigerators", "elec-ac", "elec-washing"}
)


async def get_fit_check_template(db: AsyncSession, category_code: str) -> dict[str, Any]:
    tmpl = await db.scalar(
        select(FitCheckTemplate).where(
            FitCheckTemplate.category_code == category_code,
            FitCheckTemplate.active.is_(True),
        )
    )
    if tmpl is None:
        tmpl = await db.scalar(
            select(FitCheckTemplate).where(
                FitCheckTemplate.category_code == "default",
                FitCheckTemplate.active.is_(True),
            )
        )
    if tmpl is None:
        return {"categoryCode": category_code, "version": 1, "questions": []}
    return {
        "categoryCode": tmpl.category_code,
        "version": tmpl.version,
        "questions": tmpl.questions_json,
    }


async def submit_fit_check(
    db: AsyncSession,
    *,
    product_ref: str,
    answers: dict[str, Any],
    customer_id: UUID | None = None,
    session_id: UUID | None = None,
    order_id: UUID | None = None,
) -> dict[str, Any]:
    prod: Product | None = None
    try:
        prod = await db.get(Product, UUID(product_ref))
    except ValueError:
        prod = await db.scalar(
            select(Product).where(
                (Product.slug == product_ref) | (Product.product_code == product_ref)
            )
        )
    if prod is None:
        raise AppError("NOT_FOUND", f"Product {product_ref} not found", http_status=404)

    cat_code = prod.category_code if hasattr(prod, "category_code") else "default"
    tmpl = await get_fit_check_template(db, str(cat_code or "default"))

    warnings: list[str] = []
    outcome = "pass"
    for q in tmpl["questions"]:
        key = str(q.get("key", ""))
        if q.get("type") == "number" and q.get("min") is not None:
            raw_val = answers.get(key)
            if raw_val is not None:
                try:
                    num = float(raw_val)
                    min_val = float(q["min"])
                    if num < min_val:
                        outcome = "fail"
                        warnings.append(
                            f"{q.get('label', key)}: {int(num)}mm is below minimum {int(min_val)}mm"
                        )
                    elif num < min_val + 40 and outcome != "fail":
                        outcome = "tight"
                        warnings.append(
                            f"{q.get('label', key)}: {int(num)}mm is a tight fit "
                            "(within 40mm of min)"
                        )
                except (TypeError, ValueError):
                    pass

    rec = FitCheckResult(
        customer_id=customer_id,
        session_id=session_id,
        order_id=order_id,
        product_id=prod.id,
        template_category=tmpl["categoryCode"],
        template_version=int(tmpl["version"]),
        answers_json=answers,
        outcome=outcome,
        warnings_json=warnings,
    )
    db.add(rec)
    await db.flush()
    return {
        "id": str(rec.id),
        "productCode": prod.product_code,
        "templateCategory": rec.template_category,
        "templateVersion": rec.template_version,
        "outcome": outcome,
        "warnings": warnings,
        "createdAt": rec.created_at.isoformat(),
    }


async def get_installation_terms(db: AsyncSession, category_code: str) -> dict[str, Any]:
    term = await db.scalar(
        select(InstallationTerm).where(
            InstallationTerm.category_code == category_code,
            InstallationTerm.active.is_(True),
        )
    )
    if term is None:
        term = await db.scalar(
            select(InstallationTerm).where(
                InstallationTerm.category_code == "default",
                InstallationTerm.active.is_(True),
            )
        )
    if term is None:
        return {
            "categoryCode": category_code,
            "brandName": "Brand Authorised",
            "includedText": "Standard brand-authorised installation included free.",
            "extraChargesText": "Extra accessories billed by brand technician.",
            "slaHours": 48,
            "version": 1,
        }
    return {
        "categoryCode": term.category_code,
        "brandName": term.brand_name or "Brand Authorised",
        "includedText": term.included_text,
        "extraChargesText": term.extra_charges_text,
        "slaHours": term.sla_hours,
        "version": term.version,
    }


def _needs_installation(prod: Product) -> bool:
    attrs = prod.attrs_json or {}
    inst = attrs.get("installation") or {}
    if inst.get("required"):
        return True
    cat = getattr(prod, "category_code", None) or attrs.get("categoryId") or ""
    return prod.department == "electronics" and str(cat) in _APPLIANCE_CATEGORIES


async def create_installation_requests_for_delivered_order(
    db: AsyncSession,
    *,
    order: Order,
    preferred_date: date | None = None,
    preferred_window: str | None = None,
    at: datetime | None = None,
) -> list[InstallationRequest]:
    now = at or datetime.now(UTC)
    items = list(
        (await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))).scalars().all()
    )
    created: list[InstallationRequest] = []
    for oi in items:
        existing = await db.scalar(
            select(InstallationRequest).where(InstallationRequest.order_item_id == oi.id)
        )
        if existing is not None:
            continue
        # Resolve product via sku_id
        from app.models.catalogue import Sku

        sku = await db.get(Sku, oi.sku_id)
        if sku is None:
            continue
        prod = await db.get(Product, sku.product_id)
        if prod is None or not _needs_installation(prod):
            continue
        cat_code = str((prod.attrs_json or {}).get("categoryId") or "default")
        terms = await get_installation_terms(db, cat_code)
        sla_due = now + timedelta(hours=int(terms["slaHours"]))

        req = InstallationRequest(
            request_code=await next_business_code(db, "inst"),
            order_id=order.id,
            order_item_id=oi.id,
            customer_id=order.customer_id,
            product_id=prod.id,
            brand_name=str(
                (prod.attrs_json or {}).get("brand") or terms.get("brandName") or "Brand Authorised"
            ),
            preferred_date=preferred_date,
            preferred_window=preferred_window,
            status="awaiting_brand",
            sla_due_at=sla_due,
        )
        db.add(req)
        await db.flush()
        db.add(
            InstallationEvent(
                installation_request_id=req.id,
                event_type="created_on_delivery",
                actor_id="system",
                actor_role="system",
                payload_json={"orderCode": order.order_code, "slaDueAt": sla_due.isoformat()},
            )
        )
        await enqueue_event(
            db,
            event_type="installation.created",
            recipient_type="customer",
            recipient_id=str(order.customer_id),
            entity_code=req.request_code,
            data={"requestCode": req.request_code, "orderCode": order.order_code},
            dedupe_key=f"inst_created:{req.request_code}",
        )
        created.append(req)
    await db.flush()
    return created


def _serialize_inst(
    req: InstallationRequest, prod: Product | None, order: Order | None
) -> dict[str, Any]:
    return {
        "id": str(req.id),
        "requestCode": req.request_code,
        "orderCode": order.order_code if order else "",
        "productName": prod.name if prod else "",
        "brandName": req.brand_name,
        "preferredDate": req.preferred_date.isoformat() if req.preferred_date else None,
        "preferredWindow": req.preferred_window,
        "status": req.status,
        "brandTicketNo": req.brand_ticket_no,
        "technicianName": req.technician_name,
        "technicianPhone": req.technician_phone,
        "scheduledAt": req.scheduled_at.isoformat() if req.scheduled_at else None,
        "completedAt": req.completed_at.isoformat() if req.completed_at else None,
        "slaDueAt": req.sla_due_at.isoformat() if req.sla_due_at else None,
        "slaBreached": req.sla_breached_at is not None,
        "customerRating": req.customer_rating,
        "customerFeedback": req.customer_feedback,
        "createdAt": req.created_at.isoformat(),
    }


async def list_my_installations(db: AsyncSession, customer_id: UUID) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(InstallationRequest, Product, Order)
            .join(Product, Product.id == InstallationRequest.product_id)
            .join(Order, Order.id == InstallationRequest.order_id)
            .where(InstallationRequest.customer_id == customer_id)
            .order_by(InstallationRequest.created_at.desc())
        )
    ).all()
    return [_serialize_inst(r, p, o) for r, p, o in rows]


async def get_my_installation(
    db: AsyncSession, *, customer_id: UUID, request_code: str
) -> dict[str, Any]:
    row = (
        await db.execute(
            select(InstallationRequest, Product, Order)
            .join(Product, Product.id == InstallationRequest.product_id)
            .join(Order, Order.id == InstallationRequest.order_id)
            .where(
                InstallationRequest.request_code == request_code,
                InstallationRequest.customer_id == customer_id,
            )
        )
    ).first()
    if row is None:
        raise AppError("NOT_FOUND", f"Installation {request_code} not found", http_status=404)
    r, p, o = row
    events = list(
        (
            await db.execute(
                select(InstallationEvent)
                .where(InstallationEvent.installation_request_id == r.id)
                .order_by(InstallationEvent.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    out = _serialize_inst(r, p, o)
    out["events"] = [
        {
            "eventType": e.event_type,
            "actorRole": e.actor_role,
            "payload": e.payload_json,
            "createdAt": e.created_at.isoformat(),
        }
        for e in events
    ]
    return out


async def rate_installation(
    db: AsyncSession,
    *,
    customer_id: UUID,
    request_code: str,
    rating: int,
    feedback: str,
) -> dict[str, Any]:
    req = await db.scalar(
        select(InstallationRequest).where(
            InstallationRequest.request_code == request_code,
            InstallationRequest.customer_id == customer_id,
        )
    )
    if req is None:
        raise AppError("NOT_FOUND", f"Installation {request_code} not found", http_status=404)
    req.customer_rating = rating
    req.customer_feedback = feedback
    db.add(
        InstallationEvent(
            installation_request_id=req.id,
            event_type="customer_rated",
            actor_id=str(customer_id),
            actor_role="customer",
            payload_json={"rating": rating, "feedback": feedback},
        )
    )
    await db.flush()
    prod = await db.get(Product, req.product_id)
    order = await db.get(Order, req.order_id)
    return _serialize_inst(req, prod, order)


async def list_staff_installations(
    db: AsyncSession, *, status_filter: str | None = None
) -> list[dict[str, Any]]:
    conds: list[Any] = []
    if status_filter:
        conds.append(InstallationRequest.status == status_filter)
    rows = (
        await db.execute(
            select(InstallationRequest, Product, Order)
            .join(Product, Product.id == InstallationRequest.product_id)
            .join(Order, Order.id == InstallationRequest.order_id)
            .where(*conds)
            .order_by(InstallationRequest.created_at.desc())
        )
    ).all()
    return [_serialize_inst(r, p, o) for r, p, o in rows]


async def register_brand_ticket(
    db: AsyncSession,
    *,
    request_code: str,
    brand_ticket_no: str,
    technician_name: str | None,
    technician_phone: str | None,
    scheduled_at: datetime | None,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    req = await db.scalar(
        select(InstallationRequest).where(InstallationRequest.request_code == request_code)
    )
    if req is None:
        raise AppError("NOT_FOUND", f"Installation {request_code} not found", http_status=404)
    req.brand_ticket_no = brand_ticket_no.strip()
    if technician_name:
        req.technician_name = technician_name.strip()
    if technician_phone:
        req.technician_phone = technician_phone.strip()
    if scheduled_at:
        req.scheduled_at = scheduled_at
    req.status = "scheduled"
    db.add(
        InstallationEvent(
            installation_request_id=req.id,
            event_type="brand_ticket_registered",
            actor_id=actor_id,
            actor_role=actor_role,
            payload_json={
                "brandTicketNo": req.brand_ticket_no,
                "technicianName": req.technician_name,
                "scheduledAt": req.scheduled_at.isoformat() if req.scheduled_at else None,
            },
        )
    )
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="installation.register_brand",
            entity="installation_request",
            entity_code=req.request_code,
            after_state=json.dumps({"brandTicketNo": req.brand_ticket_no, "status": req.status}),
            reason="Registered brand installation ticket",
        )
    )
    await db.flush()
    prod = await db.get(Product, req.product_id)
    order = await db.get(Order, req.order_id)
    return _serialize_inst(req, prod, order)


async def update_installation_status(
    db: AsyncSession,
    *,
    request_code: str,
    status: str,
    note: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    req = await db.scalar(
        select(InstallationRequest).where(InstallationRequest.request_code == request_code)
    )
    if req is None:
        raise AppError("NOT_FOUND", f"Installation {request_code} not found", http_status=404)
    prev = req.status
    req.status = status
    if status == "completed":
        req.completed_at = datetime.now(UTC)
    db.add(
        InstallationEvent(
            installation_request_id=req.id,
            event_type=f"status_{status}",
            actor_id=actor_id,
            actor_role=actor_role,
            payload_json={"from": prev, "to": status, "note": note},
        )
    )
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="installation.status_change",
            entity="installation_request",
            entity_code=req.request_code,
            before_state=json.dumps({"status": prev}),
            after_state=json.dumps({"status": status}),
            reason=note or f"Installation moved to {status}",
        )
    )
    await db.flush()
    prod = await db.get(Product, req.product_id)
    order = await db.get(Order, req.order_id)
    return _serialize_inst(req, prod, order)


async def list_fit_check_templates_admin(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        (await db.execute(select(FitCheckTemplate).order_by(FitCheckTemplate.category_code.asc())))
        .scalars()
        .all()
    )
    return [
        {
            "id": str(r.id),
            "categoryCode": r.category_code,
            "questions": r.questions_json,
            "version": r.version,
            "active": r.active,
        }
        for r in rows
    ]


async def upsert_fit_check_template_admin(
    db: AsyncSession,
    *,
    category_code: str,
    questions: list[dict[str, Any]],
    active: bool,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    tmpl = await db.scalar(
        select(FitCheckTemplate).where(FitCheckTemplate.category_code == category_code)
    )
    if tmpl is None:
        tmpl = FitCheckTemplate(
            category_code=category_code,
            questions_json=questions,
            version=1,
            active=active,
            updated_by=actor_id,
        )
        db.add(tmpl)
    else:
        tmpl.questions_json = questions
        tmpl.version += 1
        tmpl.active = active
        tmpl.updated_by = actor_id
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="fit_check_template.update",
            entity="fit_check_template",
            entity_code=category_code,
            after_state=json.dumps({"version": tmpl.version, "active": active}),
            reason="Admin updated fit check template",
        )
    )
    await db.flush()
    return {
        "id": str(tmpl.id),
        "categoryCode": tmpl.category_code,
        "questions": tmpl.questions_json,
        "version": tmpl.version,
        "active": tmpl.active,
    }


async def list_installation_terms_admin(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        (await db.execute(select(InstallationTerm).order_by(InstallationTerm.category_code.asc())))
        .scalars()
        .all()
    )
    return [
        {
            "id": str(r.id),
            "categoryCode": r.category_code,
            "brandName": r.brand_name,
            "includedText": r.included_text,
            "extraChargesText": r.extra_charges_text,
            "slaHours": r.sla_hours,
            "version": r.version,
            "active": r.active,
        }
        for r in rows
    ]


async def upsert_installation_terms_admin(
    db: AsyncSession,
    *,
    category_code: str,
    brand_name: str | None,
    included_text: str,
    extra_charges_text: str,
    sla_hours: int,
    active: bool,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    term = await db.scalar(
        select(InstallationTerm).where(InstallationTerm.category_code == category_code)
    )
    if term is None:
        term = InstallationTerm(
            category_code=category_code,
            brand_name=brand_name,
            included_text=included_text,
            extra_charges_text=extra_charges_text,
            sla_hours=sla_hours,
            version=1,
            active=active,
            updated_by=actor_id,
        )
        db.add(term)
    else:
        term.brand_name = brand_name
        term.included_text = included_text
        term.extra_charges_text = extra_charges_text
        term.sla_hours = sla_hours
        term.version += 1
        term.active = active
        term.updated_by = actor_id
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="installation_terms.update",
            entity="installation_terms",
            entity_code=category_code,
            after_state=json.dumps({"version": term.version, "slaHours": sla_hours}),
            reason="Admin updated installation terms",
        )
    )
    await db.flush()
    return {
        "id": str(term.id),
        "categoryCode": term.category_code,
        "brandName": term.brand_name,
        "includedText": term.included_text,
        "extraChargesText": term.extra_charges_text,
        "slaHours": term.sla_hours,
        "version": term.version,
        "active": term.active,
    }


async def installation_sla_alerts_in_session(db: AsyncSession) -> int:
    now = datetime.now(UTC)
    breached = list(
        (
            await db.execute(
                select(InstallationRequest).where(
                    InstallationRequest.status.in_(("awaiting_brand", "scheduled")),
                    InstallationRequest.sla_due_at.is_not(None),
                    InstallationRequest.sla_due_at < now,
                    InstallationRequest.sla_breached_at.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )
    for req in breached:
        req.sla_breached_at = now
        await enqueue_event(
            db,
            event_type="installation.sla_breach",
            recipient_type="staff",
            target_role="support_lead",
            entity_code=req.request_code,
            data={"requestCode": req.request_code, "brandName": req.brand_name},
            dedupe_key=f"inst_sla:{req.request_code}",
        )
    await db.flush()
    return len(breached)
