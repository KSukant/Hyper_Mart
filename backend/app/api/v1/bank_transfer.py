"""Round 3A Part 1: Bank transfer & Finance statement matching API routes."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from pydantic import BaseModel, ConfigDict
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_permission
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.models.bank_transfer import (
    BankStatementImport,
    BankStatementLine,
    BankTransferExpectation,
    PaymentMatch,
)
from app.models.orders import Order
from app.schemas.common import ok_response
from app.services import bank_transfer_service as svc

router = APIRouter(tags=["bank-transfer"])


class SubmitUtrBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    utr: str


class ConfirmLineBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expectationId: UUID | None = None


class ManualMatchBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    orderCode: str
    reason: str


class ReasonBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str | None = None


# ── Customer routes ───────────────────────────────────────────────────────────


@router.get("/me/orders/{order_code}/bank-transfer")
async def get_my_bank_transfer(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await svc.get_customer_bank_transfer(
        db, redis, customer_id=actor.customer.id, order_code=order_code
    )
    return ok_response(data)


@router.post("/me/orders/{order_code}/bank-transfer/utr")
async def post_my_bank_transfer_utr(
    order_code: str,
    body: SubmitUtrBody,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await svc.submit_customer_utr(
        db,
        customer_id=actor.customer.id,
        order_code=order_code,
        utr=body.utr,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


# ── Finance / Admin routes ────────────────────────────────────────────────────


@router.post("/finance/bank-statements", status_code=201)
async def upload_bank_statement(
    actor: Annotated[PermissionActor, require_permission("bank.import")],
    file: UploadFile = File(...),
    profile: str = Form("default"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    content = await file.read()
    if not content:
        raise AppError("EMPTY_FILE", "Uploaded CSV is empty", http_status=422)
    data = await svc.import_bank_statement_csv(
        db,
        redis,
        file_bytes=content,
        filename=file.filename or "statement.csv",
        profile_name=profile,
        actor_id=actor.staff.employee_id,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.get("/finance/bank-statements")
async def list_bank_statements(
    _actor: Annotated[PermissionActor, require_permission("bank.view")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    rows = (
        await db.scalars(
            select(BankStatementImport).order_by(BankStatementImport.created_at.desc())
        )
    ).all()
    return ok_response(
        {
            "items": [
                {
                    "id": str(r.id),
                    "importCode": r.import_code,
                    "profile": r.profile,
                    "uploadedBy": r.uploaded_by,
                    "rowCount": r.row_count,
                    "creditCount": r.credit_count,
                    "autoMatched": r.auto_matched,
                    "suggested": r.suggested,
                    "unmatched": r.unmatched,
                    "createdAt": r.created_at.isoformat(),
                }
                for r in rows
            ]
        }
    )


@router.get("/finance/bank-lines")
async def list_bank_lines(
    _actor: Annotated[PermissionActor, require_permission("bank.view")],
    status: str | None = Query(None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    q = select(BankStatementLine).order_by(
        BankStatementLine.txn_date.desc(), BankStatementLine.created_at.desc()
    )
    if status:
        q = q.where(BankStatementLine.status == status)
    lines = (await db.scalars(q)).all()

    pending_matches = (
        await db.scalars(select(PaymentMatch).where(PaymentMatch.status == "pending_approval"))
    ).all()
    pending_by_line = {pm.line_id: pm for pm in pending_matches}

    exp_ids = {line.matched_expectation_id for line in lines if line.matched_expectation_id}
    exps_by_id: dict[UUID, BankTransferExpectation] = {}
    orders_by_id: dict[UUID, Order] = {}
    if exp_ids:
        exps = (
            await db.scalars(
                select(BankTransferExpectation).where(BankTransferExpectation.id.in_(exp_ids))
            )
        ).all()
        exps_by_id = {e.id: e for e in exps}
        oids = {e.order_id for e in exps}
        if oids:
            ords = (await db.scalars(select(Order).where(Order.id.in_(oids)))).all()
            orders_by_id = {o.id: o for o in ords}

    items = []
    for line in lines:
        exp = exps_by_id.get(line.matched_expectation_id) if line.matched_expectation_id else None
        ord_row = orders_by_id.get(exp.order_id) if exp else None
        pm = pending_by_line.get(line.id)
        items.append(
            {
                "id": str(line.id),
                "txnDate": line.txn_date.isoformat(),
                "amountPaise": line.amount_paise,
                "narration": line.narration,
                "utr": line.utr,
                "payerName": line.payer_name,
                "status": line.status,
                "matchedExpectationId": (
                    str(line.matched_expectation_id) if line.matched_expectation_id else None
                ),
                "matchedOrderCode": exp.reference if exp else None,
                "matchedCustomerMasked": (ord_row.customer_name[:1] + "***") if ord_row else None,
                "pendingMatchId": str(pm.id) if pm else None,
            }
        )
    return ok_response({"items": items})


@router.get("/finance/bank-expectations")
async def list_bank_expectations(
    _actor: Annotated[PermissionActor, require_permission("bank.view")],
    status: str | None = Query(None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    q = select(BankTransferExpectation).order_by(BankTransferExpectation.expected_paise.asc())
    if status:
        q = q.where(BankTransferExpectation.status == status)
    exps = (await db.scalars(q)).all()
    oids = {e.order_id for e in exps}
    orders_by_id: dict[UUID, Order] = {}
    if oids:
        ords = (await db.scalars(select(Order).where(Order.id.in_(oids)))).all()
        orders_by_id = {o.id: o for o in ords}
    return ok_response(
        {
            "items": [
                {
                    "id": str(e.id),
                    "orderCode": e.reference,
                    "expectedPaise": e.expected_paise,
                    "receivedPaise": e.received_paise,
                    "duePaise": max(0, e.expected_paise - e.received_paise),
                    "status": e.status,
                    "customerUtr": e.customer_utr,
                    "holdExpiresAt": e.hold_expires_at.isoformat(),
                    "createdAt": e.created_at.isoformat(),
                    "customerMasked": (orders_by_id[e.order_id].customer_name[:1] + "***")
                    if e.order_id in orders_by_id
                    else None,
                }
                for e in exps
            ]
        }
    )


@router.post("/finance/bank-lines/{line_id}/confirm")
async def confirm_line(
    line_id: UUID,
    body: ConfirmLineBody,
    actor: Annotated[PermissionActor, require_permission("bank.match")],
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await svc.confirm_suggested_line(
        db,
        redis,
        line_id=line_id,
        expectation_id=body.expectationId,
        actor_id=actor.staff.employee_id,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.post("/finance/bank-lines/{line_id}/manual-match")
async def manual_match(
    line_id: UUID,
    body: ManualMatchBody,
    actor: Annotated[PermissionActor, require_permission("bank.match")],
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await svc.manual_match_line(
        db,
        redis,
        line_id=line_id,
        order_code=body.orderCode,
        reason=body.reason,
        actor_id=actor.staff.employee_id,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.post("/finance/bank-lines/{line_id}/ignore")
async def ignore_line(
    line_id: UUID,
    body: ReasonBody,
    actor: Annotated[PermissionActor, require_permission("bank.match")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await svc.ignore_bank_line(
        db, line_id=line_id, reason=body.reason or "Ignored", actor_id=actor.staff.employee_id
    )
    await db.commit()
    return ok_response(data)


@router.post("/finance/bank-matches/{match_id}/approve")
async def approve_match(
    match_id: UUID,
    actor: Annotated[PermissionActor, require_permission("bank.match.approve")],
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await svc.decide_pending_match(
        db,
        redis,
        match_id=match_id,
        approve=True,
        reason=None,
        manager_id=actor.staff.employee_id,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.post("/finance/bank-matches/{match_id}/reject")
async def reject_match(
    match_id: UUID,
    body: ReasonBody,
    actor: Annotated[PermissionActor, require_permission("bank.match.approve")],
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await svc.decide_pending_match(
        db,
        redis,
        match_id=match_id,
        approve=False,
        reason=body.reason,
        manager_id=actor.staff.employee_id,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.get("/finance/bank-reconciliation")
async def bank_reconciliation(
    _actor: Annotated[PermissionActor, require_permission("bank.view")],
    target_date: date | None = Query(None, alias="date"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    d = target_date or datetime.now(UTC).date()
    return ok_response(await svc.get_daily_reconciliation(db, target_date=d))
