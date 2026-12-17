from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.masking import mask_name
from app.models.cod import CodCollection, CodDeposit, CodDepositOrder
from app.models.governance import AuditLog
from app.models.identity import Staff
from app.models.orders import Order
from app.services.notification_service import enqueue_event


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
            after_state=json.dumps(after_state) if isinstance(after_state, dict) else after_state,
            reason=reason,
        )
    )


async def _add_notification(
    db: AsyncSession,
    *,
    source: str,
    target_role: str | None = None,
    target_user: str | None = None,
    notif_type: str = "info",
    message: str,
    link: str | None = None,
    event_type: str = "cod.update",
) -> None:
    from uuid import uuid4

    rec_type = "role" if target_role else "staff"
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


async def get_partner_cash_in_hand(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    status_filter: str | None = None,
) -> dict[str, Any]:
    stmt = (
        select(CodCollection, Order)
        .join(Order, Order.id == CodCollection.order_id)
        .where(CodCollection.partner_id == actor.employee_id)
        .order_by(CodCollection.collected_at.desc())
    )
    if status_filter:
        stmt = stmt.where(CodCollection.status == status_filter)
    rows = (await db.execute(stmt)).all()
    cash_in_hand = 0
    items: list[dict[str, Any]] = []
    for col, order in rows:
        if col.status == "recorded":
            cash_in_hand += col.collected_paise
        items.append(
            {
                "orderCode": order.order_code,
                "expectedPaise": col.expected_paise,
                "collectedPaise": col.collected_paise,
                "differencePaise": col.difference_paise,
                "reason": col.reason,
                "status": col.status,
                "collectedAt": col.collected_at.isoformat(),
            }
        )
    return {
        "partnerCode": actor.employee_id,
        "cashInHandPaise": cash_in_hand,
        "items": items,
    }


async def create_cod_deposit(
    db: AsyncSession,
    *,
    order_codes: list[str],
    amount_paise: int,
    reference: str,
    actor: PermissionActor,
) -> dict[str, Any]:
    unique_codes = list(dict.fromkeys(order_codes))
    rows = (
        await db.execute(
            select(CodCollection, Order)
            .join(Order, Order.id == CodCollection.order_id)
            .where(
                Order.order_code.in_(unique_codes),
                CodCollection.partner_id == actor.employee_id,
            )
            .with_for_update()
        )
    ).all()
    if len(rows) != len(unique_codes):
        found = {o.order_code for _, o in rows}
        missing = [c for c in unique_codes if c not in found]
        raise AppError(
            code="NOT_FOUND",
            message=f"COD collection(s) not found for partner: {', '.join(missing)}",
            http_status=404,
        )

    total = 0
    for col, order in rows:
        if col.status != "recorded":
            raise AppError(
                code="INVALID_STATE",
                message=(
                    f"Order {order.order_code} COD collection is in status "
                    f"{col.status}, expected recorded"
                ),
                http_status=409,
            )
        total += col.collected_paise

    if total != amount_paise:
        raise AppError(
            code="AMOUNT_MISMATCH",
            message=(
                f"Deposit amount {amount_paise} paise does not equal selected total {total} paise"
            ),
            http_status=409,
        )

    dep_code = await next_business_code(db, "DEP")
    dep = CodDeposit(
        deposit_code=dep_code,
        source=rows[0][0].source,
        partner_id=actor.employee_id,
        amount_paise=amount_paise,
        reference=reference,
        status="submitted",
    )
    db.add(dep)
    await db.flush()

    for col, order in rows:
        col.status = "deposit_submitted"
        db.add(
            CodDepositOrder(
                source=col.source,
                deposit_id=dep.id,
                order_id=order.id,
            )
        )

    await _add_audit(
        db,
        source=dep.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="cod.deposit.submit",
        entity="cod_deposit",
        entity_code=dep_code,
        before_state=None,
        after_state={
            "depositCode": dep_code,
            "amountPaise": amount_paise,
            "orderCodes": unique_codes,
            "reference": reference,
        },
    )
    await _add_notification(
        db,
        source=dep.source,
        target_role="finance_executive",
        message=f"Partner {actor.employee_id} submitted COD deposit {dep_code}.",
        link=f"/finance/cod/{dep_code}",
    )
    await db.commit()
    return {
        "depositCode": dep_code,
        "partnerCode": actor.employee_id,
        "amountPaise": amount_paise,
        "reference": reference,
        "status": dep.status,
        "orderCodes": unique_codes,
    }


async def verify_cod_deposit(
    db: AsyncSession,
    *,
    deposit_code: str,
    decision: str,
    mismatch_type: str | None,
    mismatch_note: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    dep = await db.scalar(
        select(CodDeposit).where(CodDeposit.deposit_code == deposit_code).with_for_update()
    )
    if dep is None:
        raise AppError(code="NOT_FOUND", message="COD deposit not found", http_status=404)

    target_status = "verified" if decision == "verify" else "mismatch"
    if dep.status == target_status:
        return {
            "depositCode": dep.deposit_code,
            "status": dep.status,
            "verifiedBy": dep.verified_by,
            "mismatchType": dep.mismatch_type,
            "mismatchNote": dep.mismatch_note,
            "idempotent": True,
        }
    if dep.status != "submitted":
        raise AppError(
            code="INVALID_STATE",
            message=f"Deposit cannot be verified from status {dep.status}",
            http_status=409,
        )

    if decision == "mismatch" and not mismatch_type:
        raise AppError(
            code="VALIDATION_ERROR",
            message="mismatchType is required when reporting a mismatch",
            http_status=422,
        )

    now = datetime.now(UTC)
    prev_status = dep.status
    dep.status = target_status
    dep.verified_by = actor.employee_id
    dep.verified_at = now
    if decision == "mismatch":
        dep.mismatch_type = mismatch_type
        dep.mismatch_note = mismatch_note

    order_ids = list(
        (
            await db.execute(
                select(CodDepositOrder.order_id).where(CodDepositOrder.deposit_id == dep.id)
            )
        )
        .scalars()
        .all()
    )
    cols = list(
        (
            await db.execute(
                select(CodCollection).where(CodCollection.order_id.in_(order_ids)).with_for_update()
            )
        )
        .scalars()
        .all()
    )
    for col in cols:
        col.status = target_status

    await _add_audit(
        db,
        source=dep.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="cod.deposit.verify",
        entity="cod_deposit",
        entity_code=dep.deposit_code,
        before_state={"status": prev_status},
        after_state={
            "status": dep.status,
            "mismatchType": dep.mismatch_type,
            "mismatchNote": dep.mismatch_note,
        },
        reason=mismatch_note,
    )
    await _add_notification(
        db,
        source=dep.source,
        target_role="delivery_partner",
        target_user=dep.partner_id,
        message=f"Your COD deposit {dep.deposit_code} was marked {target_status}.",
        link=f"/delivery/cod/{dep.deposit_code}",
    )
    await db.commit()
    return {
        "depositCode": dep.deposit_code,
        "status": dep.status,
        "verifiedBy": dep.verified_by,
        "mismatchType": dep.mismatch_type,
        "mismatchNote": dep.mismatch_note,
    }


async def settle_cod_deposit(
    db: AsyncSession,
    *,
    deposit_code: str,
    note: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    dep = await db.scalar(
        select(CodDeposit).where(CodDeposit.deposit_code == deposit_code).with_for_update()
    )
    if dep is None:
        raise AppError(code="NOT_FOUND", message="COD deposit not found", http_status=404)
    if dep.status == "settled":
        return {
            "depositCode": dep.deposit_code,
            "status": dep.status,
            "approvedBy": dep.approved_by,
            "idempotent": True,
        }
    if dep.status not in ("verified", "mismatch"):
        raise AppError(
            code="INVALID_STATE",
            message=f"Deposit must be verified or mismatch before settlement (got {dep.status})",
            http_status=409,
        )

    now = datetime.now(UTC)
    prev_status = dep.status
    dep.status = "settled"
    dep.approved_by = actor.employee_id
    dep.approved_at = now

    order_ids = list(
        (
            await db.execute(
                select(CodDepositOrder.order_id).where(CodDepositOrder.deposit_id == dep.id)
            )
        )
        .scalars()
        .all()
    )
    cols = list(
        (
            await db.execute(
                select(CodCollection).where(CodCollection.order_id.in_(order_ids)).with_for_update()
            )
        )
        .scalars()
        .all()
    )
    for col in cols:
        col.status = "settled"

    await _add_audit(
        db,
        source=dep.source,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="cod.settlement.approve",
        entity="cod_deposit",
        entity_code=dep.deposit_code,
        before_state={"status": prev_status},
        after_state={"status": "settled"},
        reason=note,
    )
    await _add_notification(
        db,
        source=dep.source,
        target_role="delivery_partner",
        target_user=dep.partner_id,
        message=f"Your COD deposit {dep.deposit_code} has been settled by Finance.",
        link=f"/delivery/cod/{dep.deposit_code}",
    )
    await db.commit()
    return {
        "depositCode": dep.deposit_code,
        "status": dep.status,
        "approvedBy": dep.approved_by,
    }


async def get_cod_summary(db: AsyncSession) -> dict[str, Any]:
    held_rows = (
        await db.execute(
            select(
                CodCollection.partner_id,
                func.count(CodCollection.id),
                func.coalesce(func.sum(CodCollection.collected_paise), 0),
            )
            .where(CodCollection.status == "recorded")
            .group_by(CodCollection.partner_id)
        )
    ).all()
    partner_ids = [r[0] for r in held_rows]
    staff_map: dict[str, str] = {}
    if partner_ids:
        staff_rows = (
            (await db.execute(select(Staff).where(Staff.employee_id.in_(partner_ids))))
            .scalars()
            .all()
        )
        staff_map = {s.employee_id: mask_name(s.name) for s in staff_rows}

    cash_held_by_partner = [
        {
            "partnerCode": pid,
            "partnerName": staff_map.get(pid, pid),
            "collectionCount": int(cnt),
            "cashInHandPaise": int(total),
        }
        for pid, cnt, total in held_rows
    ]

    dep_agg_rows = (
        await db.execute(
            select(
                CodDeposit.status,
                func.count(CodDeposit.id),
                func.coalesce(func.sum(CodDeposit.amount_paise), 0),
            ).group_by(CodDeposit.status)
        )
    ).all()
    by_status: dict[str, dict[str, int]] = {
        "submitted": {"count": 0, "totalPaise": 0},
        "verified": {"count": 0, "totalPaise": 0},
        "mismatch": {"count": 0, "totalPaise": 0},
        "settled": {"count": 0, "totalPaise": 0},
    }
    for st, cnt, total in dep_agg_rows:
        by_status[st] = {"count": int(cnt), "totalPaise": int(total)}

    deposits = list(
        (await db.execute(select(CodDeposit).order_by(CodDeposit.created_at.desc()).limit(50)))
        .scalars()
        .all()
    )
    return {
        "cashHeldByPartner": cash_held_by_partner,
        "depositsByStatus": by_status,
        "deposits": [
            {
                "depositCode": d.deposit_code,
                "partnerCode": d.partner_id,
                "amountPaise": d.amount_paise,
                "reference": d.reference,
                "status": d.status,
                "mismatchType": d.mismatch_type,
                "mismatchNote": d.mismatch_note,
                "verifiedBy": d.verified_by,
                "approvedBy": d.approved_by,
                "createdAt": d.created_at.isoformat(),
            }
            for d in deposits
        ],
    }
