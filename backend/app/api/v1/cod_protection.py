from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.cod_protection_service import (
    confirm_cod_order,
    evaluate_cod_gate,
    get_or_create_trust,
    ops_cod_protection_overview,
    ops_override_customer_trust,
    submit_cod_appeal,
)

router = APIRouter(tags=["cod-protection"])


class CodAppealIn(StrictRequestModel):
    orderCode: str | None = None
    reason: str = Field(min_length=5, max_length=500)


class TrustOverrideIn(StrictRequestModel):
    tier: str
    reason: str = Field(min_length=3, max_length=300)


@router.get("/me/cod-trust")
async def get_my_cod_trust(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    tr = await get_or_create_trust(db, actor.customer.id)
    gate = await evaluate_cod_gate(db, customer_id=actor.customer.id, payable_paise=0)
    await db.commit()
    return ok_response(
        {
            "score": tr.score,
            "codTier": tr.cod_tier,
            "successfulCodCount": tr.successful_cod_count,
            "failedCodCount": tr.failed_cod_count,
            "noShow30d": tr.no_show_30d,
            "fakeRefusal30d": tr.fake_refusal_30d,
            "gate": gate,
        }
    )


@router.post("/me/orders/{order_code}/confirm-cod")
async def post_confirm_cod_order(
    order_code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await confirm_cod_order(db, customer_id=actor.customer.id, order_code=order_code)
    await db.commit()
    return ok_response(res)


@router.post("/me/cod-appeal", status_code=201)
async def post_cod_appeal(
    body: CodAppealIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await submit_cod_appeal(
        db,
        customer_id=actor.customer.id,
        order_code=body.orderCode,
        reason=body.reason,
    )
    await db.commit()
    return ok_response(res)


@router.get("/operations/cod-protection")
async def get_ops_cod_protection(
    _actor: PermissionActor = require_permission("cod.protection.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await ops_cod_protection_overview(db))


@router.post("/operations/cod-protection/{customer_code}/override")
async def post_ops_cod_override(
    customer_code: str,
    body: TrustOverrideIn,
    actor: PermissionActor = require_permission("cod.protection.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await ops_override_customer_trust(
        db,
        customer_code=customer_code,
        tier=body.tier,
        reason=body.reason,
        actor_id=actor.employee_id,
    )
    await db.commit()
    return ok_response(res)
