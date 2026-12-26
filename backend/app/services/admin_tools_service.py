from __future__ import annotations

import json
import re
from datetime import UTC, date, datetime, time, timedelta, timezone
from typing import Any

from redis.asyncio import Redis
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, invalidate_staff_permissions_cache
from app.auth.sessions import revoke_all_subject_sessions
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.masking import mask_email, mask_name
from app.core.security import hash_secret, mask_phone
from app.models.cod import CodCollection
from app.models.fulfilment import PackingTask, PickingTask, QcInspection
from app.models.governance import AuditLog
from app.models.identity import Customer, Role, Staff
from app.models.inventory import StockAdjustment, StockLevel
from app.models.orders import Order, OrderItem
from app.models.refunds import Refund
from app.models.support import SupportCase

_IST = timezone(timedelta(hours=5, minutes=30))
_PHONE_RE = re.compile(r"(\+?91)?([6-9]\d{9})")


def _mask_text(raw: str | None) -> str | None:
    if raw is None:
        return None
    return _PHONE_RE.sub(lambda m: mask_phone(m.group(0)), raw)


async def get_kpi_dashboard(db: AsyncSession) -> dict[str, Any]:
    now = datetime.now(UTC)
    today_ist = now.astimezone(_IST).date()
    today_start_utc = datetime.combine(today_ist, time.min, tzinfo=_IST).astimezone(UTC)

    orders = list((await db.execute(select(Order))).scalars().all())
    active_orders = [o for o in orders if o.status not in ("cancelled", "returned_to_warehouse")]
    delivered_orders = [o for o in orders if o.status == "delivered"]
    cancelled_orders = [o for o in orders if o.status == "cancelled"]

    active_payable = sum(o.final_payable_paise for o in active_orders)
    active_ids = [o.id for o in active_orders]
    released_refunds = 0
    if active_ids:
        released_refunds = int(
            (
                await db.scalar(
                    select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                        Refund.order_id.in_(active_ids),
                        Refund.status.in_(("successful", "processing")),
                    )
                )
            )
            or 0
        )
    net_revenue = active_payable - released_refunds
    avg_ov = round(net_revenue / len(active_orders)) if active_orders else 0

    orders_today = [
        o
        for o in orders
        if (o.created_at if o.created_at.tzinfo else o.created_at.replace(tzinfo=UTC))
        >= today_start_utc
    ]
    revenue_today = sum(
        o.final_payable_paise
        for o in orders_today
        if o.status not in ("cancelled", "returned_to_warehouse")
    )

    orders_by_status: dict[str, int] = {}
    for o in orders:
        orders_by_status[o.status] = orders_by_status.get(o.status, 0) + 1

    orders_by_domain: dict[str, int] = {}
    oi_rows = (await db.execute(select(OrderItem.order_id, OrderItem.department))).all()
    seen_per_order: dict[Any, set[str]] = {}
    for oid, dept in oi_rows:
        s = seen_per_order.setdefault(oid, set())
        if dept not in s:
            s.add(dept)
            orders_by_domain[dept] = orders_by_domain.get(dept, 0) + 1

    stock_rows = list((await db.execute(select(StockLevel))).scalars().all())
    low_stock = 0
    out_of_stock = 0
    for st in stock_rows:
        avail = max(0, st.on_hand - st.reserved - st.picked - st.packed - st.damaged)
        if avail == 0:
            out_of_stock += 1
        elif avail <= st.reorder_level:
            low_stock += 1

    pending_refunds = int(
        (
            await db.scalar(
                select(func.count(Refund.id)).where(
                    Refund.status.in_(("requested", "under_review", "approved"))
                )
            )
        )
        or 0
    )
    pending_adjustments = int(
        (
            await db.scalar(
                select(func.count(StockAdjustment.id)).where(StockAdjustment.status == "pending")
            )
        )
        or 0
    )

    pick_pending = int(
        (
            await db.scalar(
                select(func.count(PickingTask.id)).where(
                    PickingTask.status.in_(("unassigned", "assigned", "in_progress"))
                )
            )
        )
        or 0
    )
    pack_pending = int(
        (
            await db.scalar(
                select(func.count(PackingTask.id)).where(
                    PackingTask.status.in_(("pending", "unassigned", "assigned", "in_progress"))
                )
            )
        )
        or 0
    )
    qc_pending = int(
        (
            await db.scalar(
                select(func.count(QcInspection.id)).where(
                    QcInspection.status.in_(("pending", "assigned", "hold"))
                )
            )
        )
        or 0
    )

    support_sla_breaches = int(
        (
            await db.scalar(
                select(func.count(SupportCase.id)).where(
                    SupportCase.status.in_(("open", "in_progress", "routed")),
                    SupportCase.sla_due_at.is_not(None),
                    SupportCase.sla_due_at < now,
                )
            )
        )
        or 0
    )
    slot_missed = sum(
        1 for o in active_orders if o.status not in ("delivered",) and o.slot_date < today_ist
    )
    cod_cash_held = int(
        (
            await db.scalar(
                select(func.coalesce(func.sum(CodCollection.collected_paise), 0)).where(
                    CodCollection.status == "recorded"
                )
            )
        )
        or 0
    )

    return {
        "totalOrders": len(orders),
        "activeOrderCount": len(active_orders),
        "deliveredCount": len(delivered_orders),
        "cancelledCount": len(cancelled_orders),
        "activeOrderPayablePaise": active_payable,
        "netRevenuePaise": net_revenue,
        "averageOrderValuePaise": avg_ov,
        "ordersToday": len(orders_today),
        "revenueTodayPaise": revenue_today,
        "ordersByStatus": orders_by_status,
        "ordersByDomain": orders_by_domain,
        "pendingByStage": {
            "release": orders_by_status.get("confirmed", 0) + orders_by_status.get("on_hold", 0),
            "picking": pick_pending,
            "packing": pack_pending,
            "qc": qc_pending,
            "dispatch": orders_by_status.get("ready_for_dispatch", 0)
            + orders_by_status.get("assigned_to_partner", 0),
            "delivery": orders_by_status.get("handed_over", 0)
            + orders_by_status.get("out_for_delivery", 0),
        },
        "slaBreaches": {
            "slotMissed": slot_missed,
            "supportSla": support_sla_breaches,
        },
        "lowStockCount": low_stock,
        "outOfStockCount": out_of_stock,
        "pendingRefundsCount": pending_refunds,
        "pendingAdjustmentsCount": pending_adjustments,
        "codCashHeldPaise": cod_cash_held,
    }


def _staff_view(s: Staff) -> dict[str, Any]:
    return {
        "employeeId": s.employee_id,
        "name": s.name,
        "roleCode": s.role_code,
        "portal": s.portal,
        "warehouseCode": s.warehouse_code,
        "active": s.active,
        "totpEnabled": s.totp_enabled,
        "mustChangeSecret": s.must_change_secret,
        "lockedUntil": s.locked_until.isoformat() if s.locked_until else None,
        "createdAt": s.created_at.isoformat(),
    }


async def list_staff(
    db: AsyncSession,
    *,
    q: str | None = None,
    role_code: str | None = None,
    portal: str | None = None,
    active: bool | None = None,
) -> dict[str, Any]:
    stmt = select(Staff).order_by(Staff.employee_id.asc())
    if q:
        pat = f"%{q.strip()}%"
        stmt = stmt.where(or_(Staff.employee_id.ilike(pat), Staff.name.ilike(pat)))
    if role_code:
        stmt = stmt.where(Staff.role_code == role_code)
    if portal:
        stmt = stmt.where(Staff.portal == portal)
    if active is not None:
        stmt = stmt.where(Staff.active.is_(active))
    rows = list((await db.execute(stmt)).scalars().all())
    return {"items": [_staff_view(s) for s in rows], "count": len(rows)}


async def create_staff_member(
    db: AsyncSession,
    *,
    employee_id: str,
    name: str,
    role_code: str,
    portal: str,
    warehouse_code: str | None,
    initial_secret: str | None,
    actor: PermissionActor,
    redis: Redis | None = None,
) -> dict[str, Any]:
    exists = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
    if exists is not None:
        raise AppError(code="CONFLICT", message="Employee ID already exists", http_status=409)
    role = await db.scalar(select(Role).where(Role.code == role_code))
    if role is None:
        raise AppError(code="NOT_FOUND", message="Role not found", http_status=404)

    is_tier3 = role.tier == 3
    staff = Staff(
        employee_id=employee_id,
        name=name.strip(),
        role_code=role_code,
        portal=portal,
        warehouse_code=warehouse_code,
        password_hash=hash_secret(initial_secret) if initial_secret and not is_tier3 else None,
        pin_hash=hash_secret(initial_secret) if initial_secret and is_tier3 else None,
        must_change_secret=True,
        active=True,
    )
    db.add(staff)
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD"),
            source="real",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="staff.create",
            entity="staff",
            entity_code=employee_id,
            after_state=json.dumps({"roleCode": role_code, "portal": portal}),
        )
    )
    await db.flush()
    view = _staff_view(staff)
    if initial_secret is None and redis is not None:
        # No typed password: the new member sets their own through a one-time activation link.
        from app.services.staff_admin_service import new_activation

        view = {**view, **await new_activation(redis, staff)}
    await db.commit()
    return view


async def update_staff_member(
    db: AsyncSession,
    redis: Redis,
    *,
    employee_id: str,
    role_code: str | None,
    warehouse_code: str | None,
    active: bool | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    staff = await db.scalar(select(Staff).where(Staff.employee_id == employee_id).with_for_update())
    if staff is None:
        raise AppError(code="NOT_FOUND", message="Staff member not found", http_status=404)

    before = {
        "roleCode": staff.role_code,
        "warehouseCode": staff.warehouse_code,
        "active": staff.active,
    }
    if role_code is not None and role_code != staff.role_code:
        if staff.employee_id == actor.employee_id:
            raise AppError(
                code="SELF_CHANGE_FORBIDDEN",
                message="You cannot change your own role. Ask another Super Admin.",
                http_status=409,
            )
        if staff.role_code == "super_admin":
            raise AppError(
                code="LOCKED_RULE",
                message="Cannot downgrade a Super Admin role via this endpoint",
                http_status=403,
            )
        role = await db.scalar(select(Role).where(Role.code == role_code))
        if role is None:
            raise AppError(code="NOT_FOUND", message="Role not found", http_status=404)
        staff.role_code = role_code
    if warehouse_code is not None:
        staff.warehouse_code = warehouse_code or None
    if active is not None and active != staff.active:
        if staff.employee_id == actor.employee_id and not active:
            raise AppError(
                code="LOCKED_RULE",
                message="Cannot deactivate your own active account",
                http_status=403,
            )
        staff.active = active

    await invalidate_staff_permissions_cache(redis, staff.id)
    if staff.role_code != before["roleCode"] or not staff.active:
        await revoke_all_subject_sessions(db, redis, "staff", staff.id)
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD"),
            source="real",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="staff.update",
            entity="staff",
            entity_code=staff.employee_id,
            before_state=json.dumps(before),
            after_state=json.dumps(
                {
                    "roleCode": staff.role_code,
                    "warehouseCode": staff.warehouse_code,
                    "active": staff.active,
                }
            ),
        )
    )
    await db.commit()
    return _staff_view(staff)


async def list_audit_logs(
    db: AsyncSession,
    *,
    actor_id: str | None = None,
    action: str | None = None,
    entity: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = 100,
) -> dict[str, Any]:
    stmt = select(AuditLog).order_by(AuditLog.at.desc()).limit(min(max(limit, 1), 200))
    if actor_id:
        stmt = stmt.where(AuditLog.actor_id == actor_id)
    if action:
        stmt = stmt.where(AuditLog.action.ilike(f"%{action}%"))
    if entity:
        stmt = stmt.where(AuditLog.entity == entity)
    if date_from is not None:
        start_utc = datetime.combine(date_from, time.min, tzinfo=_IST).astimezone(UTC)
        stmt = stmt.where(AuditLog.at >= start_utc)
    if date_to is not None:
        end_utc = datetime.combine(date_to, time.max, tzinfo=_IST).astimezone(UTC)
        stmt = stmt.where(AuditLog.at <= end_utc)

    rows = list((await db.execute(stmt)).scalars().all())
    return {
        "items": [
            {
                "auditCode": a.audit_code,
                "actorId": a.actor_id,
                "actorRole": a.actor_role,
                "action": a.action,
                "entity": a.entity,
                "entityCode": a.entity_code,
                "beforeState": _mask_text(a.before_state),
                "afterState": _mask_text(a.after_state),
                "reason": _mask_text(a.reason),
                "at": a.at.isoformat(),
            }
            for a in rows
        ],
        "count": len(rows),
    }


async def list_customers_masked(db: AsyncSession, *, q: str | None = None) -> dict[str, Any]:
    stmt = select(Customer).order_by(Customer.customer_code.asc())
    if q:
        pat = f"%{q.strip()}%"
        stmt = stmt.where(or_(Customer.customer_code.ilike(pat), Customer.full_name.ilike(pat)))
    custs = list((await db.execute(stmt)).scalars().all())

    ord_agg = (
        await db.execute(
            select(
                Order.customer_id,
                func.count(Order.id),
                func.coalesce(func.sum(Order.final_payable_paise), 0),
            ).group_by(Order.customer_id)
        )
    ).all()
    ord_map = {cid: (int(cnt), int(tot)) for cid, cnt, tot in ord_agg}

    case_agg = (
        await db.execute(
            select(SupportCase.customer_id, func.count(SupportCase.id))
            .where(SupportCase.status.in_(("open", "in_progress", "routed")))
            .group_by(SupportCase.customer_id)
        )
    ).all()
    case_map = {cid: int(cnt) for cid, cnt in case_agg}

    items = []
    for c in custs:
        ocnt, spend = ord_map.get(c.id, (0, 0))
        items.append(
            {
                "id": str(c.id),
                "customerCode": c.customer_code,
                "name": mask_name(c.full_name),
                "phone": mask_phone(c.phone_e164),
                "email": mask_email(c.email),
                "masked": True,
                "isMember": c.is_member,
                "orderCount": ocnt,
                "totalSpendPaise": spend,
                "openCasesCount": case_map.get(c.id, 0),
            }
        )
    return {"items": items, "count": len(items)}


async def get_customer_detail_masked(db: AsyncSession, *, customer_code: str) -> dict[str, Any]:
    c = await db.scalar(select(Customer).where(Customer.customer_code == customer_code))
    if c is None:
        raise AppError(code="NOT_FOUND", message="Customer not found", http_status=404)
    ocnt, spend = (
        await db.execute(
            select(
                func.count(Order.id), func.coalesce(func.sum(Order.final_payable_paise), 0)
            ).where(Order.customer_id == c.id)
        )
    ).one()
    open_cases = int(
        (
            await db.scalar(
                select(func.count(SupportCase.id)).where(
                    SupportCase.customer_id == c.id,
                    SupportCase.status.in_(("open", "in_progress", "routed")),
                )
            )
        )
        or 0
    )
    return {
        "id": str(c.id),
        "customerCode": c.customer_code,
        "name": mask_name(c.full_name),
        "phone": mask_phone(c.phone_e164),
        "email": mask_email(c.email),
        "masked": True,
        "isMember": c.is_member,
        "blocked": c.blocked,
        "orderCount": int(ocnt or 0),
        "totalSpendPaise": int(spend or 0),
        "openCasesCount": open_cases,
    }
