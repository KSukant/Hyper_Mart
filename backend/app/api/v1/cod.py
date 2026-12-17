from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_any_permission, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.cod_service import (
    create_cod_deposit,
    get_cod_summary,
    get_partner_cash_in_hand,
    settle_cod_deposit,
    verify_cod_deposit,
)

router = APIRouter(prefix="/cod", tags=["cod"])


class CreateDepositRequest(StrictRequestModel):
    orderCodes: list[str] = Field(..., min_length=1, max_length=100)
    amountPaise: int = Field(..., ge=0)
    reference: str = Field(..., min_length=2, max_length=120)


class VerifyDepositRequest(StrictRequestModel):
    decision: str = Field(..., pattern=r"^(verify|mismatch)$")
    mismatchType: str | None = Field(default=None, max_length=64)
    mismatchNote: str | None = Field(default=None, max_length=500)


class SettleDepositRequest(StrictRequestModel):
    note: str | None = Field(default=None, max_length=500)


@router.get("/my-cash")
async def my_cash_route(
    actor: Annotated[PermissionActor, require_permission("cod.deposit.submit")],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
) -> dict[str, object]:
    data = await get_partner_cash_in_hand(db, actor=actor, status_filter=status)
    return ok_response(data)


@router.post("/deposits", status_code=201)
async def create_deposit_route(
    body: CreateDepositRequest,
    actor: Annotated[PermissionActor, require_permission("cod.deposit.submit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await create_cod_deposit(
        db,
        order_codes=body.orderCodes,
        amount_paise=body.amountPaise,
        reference=body.reference,
        actor=actor,
    )
    return ok_response(data)


@router.post("/deposits/{deposit_code}/verify")
async def verify_deposit_route(
    deposit_code: str,
    body: VerifyDepositRequest,
    actor: Annotated[PermissionActor, require_permission("cod.deposit.verify")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await verify_cod_deposit(
        db,
        deposit_code=deposit_code,
        decision=body.decision,
        mismatch_type=body.mismatchType,
        mismatch_note=body.mismatchNote,
        actor=actor,
    )
    return ok_response(data)


@router.post("/deposits/{deposit_code}/settle")
async def settle_deposit_route(
    deposit_code: str,
    body: SettleDepositRequest,
    actor: Annotated[PermissionActor, require_permission("cod.settlement.approve")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await settle_cod_deposit(db, deposit_code=deposit_code, note=body.note, actor=actor)
    return ok_response(data)


@router.get("/summary")
async def cod_summary_route(
    actor: Annotated[
        PermissionActor,
        require_any_permission(["cod.deposit.verify", "cod.settlement.approve"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await get_cod_summary(db)
    return ok_response(data)
