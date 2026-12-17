from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_any_permission, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.refund_service import (
    decide_refund,
    list_refunds_queue,
    prepare_refund,
    release_refund_payout,
    reveal_cod_payout_details,
)

router = APIRouter(prefix="/refunds", tags=["refunds"])


class PrepareRefundRequest(StrictRequestModel):
    note: str | None = Field(default=None, max_length=500)
    payoutUpiId: str | None = Field(default=None, max_length=120)


class DecideRefundRequest(StrictRequestModel):
    decision: str = Field(..., pattern=r"^(approve|reject)$")
    reason: str | None = Field(default=None, max_length=500)


class ReleaseRefundRequest(StrictRequestModel):
    utrReference: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=500)


class RevealPayoutRequest(StrictRequestModel):
    reason: str = Field(..., min_length=3, max_length=500)


@router.get("")
async def list_refunds_route(
    actor: Annotated[
        PermissionActor,
        require_any_permission(["refund.prepare", "refund.approve", "refund.release"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
    source: str | None = Query(default=None),
    status: str | None = Query(default=None),
    method: str | None = Query(default=None),
) -> dict[str, object]:
    del actor
    data = await list_refunds_queue(
        db, source_filter=source, status_filter=status, method_filter=method
    )
    return ok_response(data)


@router.post("/{refund_code}/prepare")
async def prepare_refund_route(
    refund_code: str,
    body: PrepareRefundRequest,
    actor: Annotated[PermissionActor, require_permission("refund.prepare")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await prepare_refund(
        db,
        refund_code=refund_code,
        note=body.note,
        payout_upi_id=body.payoutUpiId,
        actor=actor,
    )
    return ok_response(data)


@router.post("/{refund_code}/decide")
async def decide_refund_route(
    refund_code: str,
    body: DecideRefundRequest,
    actor: Annotated[PermissionActor, require_permission("refund.approve")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await decide_refund(
        db,
        refund_code=refund_code,
        decision=body.decision,
        reason=body.reason,
        actor=actor,
    )
    return ok_response(data)


@router.post("/{refund_code}/release")
async def release_refund_route(
    refund_code: str,
    body: ReleaseRefundRequest,
    actor: Annotated[PermissionActor, require_permission("refund.release")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await release_refund_payout(
        db,
        refund_code=refund_code,
        utr_reference=body.utrReference,
        note=body.note,
        actor=actor,
    )
    return ok_response(data)


@router.post("/{refund_code}/reveal-payout")
async def reveal_payout_route(
    refund_code: str,
    body: RevealPayoutRequest,
    actor: Annotated[
        PermissionActor,
        require_any_permission(["refund.prepare", "refund.release"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await reveal_cod_payout_details(
        db, refund_code=refund_code, reason=body.reason, actor=actor
    )
    return ok_response(data)
