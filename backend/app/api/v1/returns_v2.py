"""Round 2 Part 2 routes: versioned return policy, return request, pickup QR, QC."""

from __future__ import annotations

from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Response
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import (
    PermissionActor,
    require_any_permission,
    require_customer,
    require_permission,
)
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services import returns_policy_service as rps
from app.services import returns_v2_service as rv2

router = APIRouter(tags=["returns-v2"])


def _idem(key: str | None) -> str:
    if not key or not key.strip():
        raise AppError(
            "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required", http_status=400
        )
    return key.strip()


class ReturnLineIn(StrictRequestModel):
    lineId: str = Field(..., min_length=3, max_length=48)
    qty: int = Field(..., ge=1, le=99)
    reason: str = Field(..., max_length=32)
    evidenceKeys: list[str] = Field(default_factory=list, max_length=10)


class CreateReturnIn(StrictRequestModel):
    lines: list[ReturnLineIn] = Field(..., min_length=1, max_length=20)
    resolution: Literal["refund", "size_exchange"] = "refund"
    exchangeSkuId: str | None = Field(default=None, max_length=64)
    refundMethod: Literal["original", "wallet"] | None = None
    pickupSlotId: str | None = Field(default=None, max_length=16)
    pickupDate: str | None = Field(default=None, max_length=10)


class HandoverIn(StrictRequestModel):
    kind: Literal["handover", "exchange"] = "handover"


class QcChoiceIn(StrictRequestModel):
    choice: Literal["send_back", "accept_partial"]


class ScanIn(StrictRequestModel):
    token: str | None = Field(default=None, max_length=80)
    shortCode: str | None = Field(default=None, max_length=12)


class ChecklistItemIn(StrictRequestModel):
    key: str = Field(..., max_length=48)
    # "pass" is a Python keyword, so it is read through an alias.
    ok: bool = Field(..., alias="pass")


class CheckIn(StrictRequestModel):
    checklist: list[ChecklistItemIn] = Field(..., min_length=1, max_length=20)
    photos: list[str] = Field(default_factory=list, max_length=12)
    serialSeen: str | None = Field(default=None, max_length=64)
    mismatch: bool = False
    note: str | None = Field(default=None, max_length=500)


class OtpIn(StrictRequestModel):
    otp: str = Field(..., min_length=6, max_length=6)


class QcIn(StrictRequestModel):
    result: Literal["passed", "failed"]
    notes: str | None = Field(default=None, max_length=500)
    photos: list[str] = Field(default_factory=list, max_length=10)


class PartialRefundIn(StrictRequestModel):
    amountPaise: int = Field(..., ge=1, le=100_000_000)
    note: str = Field(..., min_length=3, max_length=300)


class PolicyVersionIn(StrictRequestModel):
    rules: rps.RulesIn
    summaryText: str | None = Field(default=None, max_length=200)


class PolicyCreateIn(PolicyVersionIn):
    policyCode: str = Field(..., min_length=3, max_length=32, pattern=r"^[a-z0-9][a-z0-9-]*$")
    label: str = Field(..., min_length=3, max_length=160)


# ------------------------------------------------------------------ customer
@router.get("/me/orders/{order_code}/returns/eligibility")
async def eligibility_route(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await rv2.get_eligibility(db, redis, order_code=order_code, customer_id=actor.customer.id)
    return ok_response(res)


@router.post("/me/orders/{order_code}/returns", status_code=201)
async def create_return_route(
    order_code: str,
    body: CreateReturnIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> dict[str, Any]:
    res = await rv2.create_return(
        db,
        redis,
        customer_id=actor.customer.id,
        customer_code=actor.customer.customer_code,
        order_code=order_code,
        body=body.model_dump(),
        idempotency_key=_idem(idempotency_key),
    )
    return ok_response(res)


@router.get("/me/returns")
async def my_returns_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(await rv2.list_mine(db, customer_id=actor.customer.id))


@router.get("/me/returns/{return_id}")
async def my_return_route(
    return_id: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(
        await rv2.get_detail(db, return_code=return_id, customer_id=actor.customer.id)
    )


@router.get("/me/returns/{return_id}/pickup-code")
async def pickup_code_route(
    return_id: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    refresh: Annotated[bool, Query()] = False,
) -> dict[str, Any]:
    res = await rv2.get_pickup_code(
        db, redis, customer_id=actor.customer.id, return_code=return_id, refresh=refresh
    )
    return ok_response(res)


@router.post("/me/returns/{return_id}/handover-confirm")
async def handover_confirm_route(
    return_id: str,
    body: HandoverIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await rv2.handover_confirm(
        db,
        redis,
        customer_id=actor.customer.id,
        customer_code=actor.customer.customer_code,
        return_code=return_id,
        kind=body.kind,
    )
    return ok_response(res)


@router.get("/me/returns/{return_id}/receipt.pdf")
async def receipt_route(
    return_id: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> Response:
    data = await rv2.receipt_pdf(db, customer_id=actor.customer.id, return_code=return_id)
    return Response(
        content=data,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{return_id}-receipt.pdf"'},
    )


@router.post("/me/returns/{return_id}/cancel")
async def cancel_route(
    return_id: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await rv2.cancel_return(
        db,
        redis,
        customer_id=actor.customer.id,
        customer_code=actor.customer.customer_code,
        return_code=return_id,
    )
    return ok_response(res)


class ExchangePaymentIn(StrictRequestModel):
    gatewayOrderId: str = Field(..., max_length=120)
    gatewayPaymentId: str = Field(..., max_length=120)
    signature: str = Field(default="", max_length=256)


@router.post("/me/returns/{return_id}/exchange-payment")
async def exchange_payment_route(
    return_id: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    res = await rv2.retry_exchange_payment(db, customer_id=actor.customer.id, return_code=return_id)
    await db.commit()
    return ok_response(res)


@router.post("/me/returns/{return_id}/exchange-payment/verify")
async def exchange_payment_verify_route(
    return_id: str,
    body: ExchangePaymentIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    res = await rv2.verify_exchange_payment(
        db,
        customer_id=actor.customer.id,
        return_code=return_id,
        gateway_order_id=body.gatewayOrderId,
        gateway_payment_id=body.gatewayPaymentId,
        signature=body.signature,
    )
    await db.commit()
    return ok_response(res)


@router.post("/me/returns/{return_id}/qc-choice")
async def qc_choice_route(
    return_id: str,
    body: QcChoiceIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> dict[str, Any]:
    _idem(idempotency_key)
    res = await rv2.qc_choice(
        db,
        redis,
        customer_id=actor.customer.id,
        customer_code=actor.customer.customer_code,
        return_code=return_id,
        choice=body.choice,
    )
    return ok_response(res)


# --------------------------------------------------------------------- rider
@router.get("/delivery/returns/mine")
async def rider_returns_route(
    actor: Annotated[PermissionActor, require_permission("returns.pickup.check")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(await rv2.list_rider_returns(db, actor=actor))


@router.post("/delivery/returns/scan")
async def scan_route(
    body: ScanIn,
    actor: Annotated[PermissionActor, require_permission("returns.pickup.check")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await rv2.scan(db, redis, actor=actor, token=body.token, short_code=body.shortCode)
    return ok_response(res)


@router.post("/delivery/returns/{return_id}/check")
async def check_route(
    return_id: str,
    body: CheckIn,
    actor: Annotated[PermissionActor, require_permission("returns.pickup.check")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await rv2.record_check(
        db,
        redis,
        actor=actor,
        return_code=return_id,
        checklist=[{"key": c.key, "pass": c.ok} for c in body.checklist],
        photos=body.photos,
        serial_seen=body.serialSeen,
        mismatch=body.mismatch,
        note=body.note,
    )
    return ok_response(res)


@router.post("/delivery/returns/{return_id}/handover-otp")
async def handover_otp_route(
    return_id: str,
    body: OtpIn,
    actor: Annotated[PermissionActor, require_permission("returns.pickup.check")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await rv2.handover_otp(db, redis, actor=actor, return_code=return_id, otp=body.otp)
    return ok_response(res)


@router.post("/delivery/returns/{return_id}/exchange-handover")
async def exchange_handover_route(
    return_id: str,
    actor: Annotated[PermissionActor, require_permission("returns.pickup.check")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> dict[str, Any]:
    _idem(idempotency_key)
    res = await rv2.exchange_handover(db, redis, actor=actor, return_code=return_id)
    return ok_response(res)


@router.post("/delivery/returns/{return_id}/complete")
async def complete_route(
    return_id: str,
    actor: Annotated[PermissionActor, require_permission("returns.pickup.check")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await rv2.complete_pickup(db, redis, actor=actor, return_code=return_id)
    return ok_response(res)


# ------------------------------------------------------------------------ QC
@router.get("/warehouse/returns/qc-queue")
async def qc_queue_route(
    actor: Annotated[PermissionActor, require_permission("returns.qc")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(await rv2.qc_queue(db, actor=actor))


@router.post("/warehouse/returns/{return_id}/qc")
async def qc_route(
    return_id: str,
    body: QcIn,
    actor: Annotated[PermissionActor, require_permission("returns.qc")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> dict[str, Any]:
    _idem(idempotency_key)
    res = await rv2.qc_decide(
        db,
        redis,
        actor=actor,
        return_code=return_id,
        result=body.result,
        notes=body.notes,
        photos=body.photos,
    )
    return ok_response(res)


# ------------------------------------------------------------------- support
@router.get("/support/returns-v2")
async def support_list_route(
    _actor: Annotated[
        PermissionActor, require_any_permission(["return.approve", "returns.partial_refund"])
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: Annotated[str | None, Query(max_length=32)] = None,
) -> dict[str, Any]:
    return ok_response(await rv2.staff_list(db, status_filter=status))


@router.get("/support/returns-v2/{return_id}")
async def support_detail_route(
    return_id: str,
    _actor: Annotated[
        PermissionActor, require_any_permission(["return.approve", "returns.partial_refund"])
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(await rv2.get_detail(db, return_code=return_id, staff=True))


@router.post("/support/returns/{return_id}/partial-refund")
async def partial_refund_route(
    return_id: str,
    body: PartialRefundIn,
    actor: Annotated[PermissionActor, require_permission("returns.partial_refund")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> dict[str, Any]:
    _idem(idempotency_key)
    res = await rv2.partial_refund_offer(
        db,
        redis,
        actor=actor,
        return_code=return_id,
        amount_paise=body.amountPaise,
        note=body.note,
    )
    return ok_response(res)


# --------------------------------------------------------------------- admin
@router.get("/admin/return-policies")
async def policies_route(
    _actor: Annotated[PermissionActor, require_permission("returns.policy.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(await rps.list_policies(db))


@router.post("/admin/return-policies", status_code=201)
async def create_policy_route(
    body: PolicyCreateIn,
    actor: Annotated[PermissionActor, require_permission("returns.policy.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    res = await rps.create_policy(
        db,
        policy_code=body.policyCode,
        label=body.label,
        rules=body.rules,
        summary=body.summaryText,
        actor=actor,
    )
    return ok_response(res)


@router.get("/admin/return-policies/{policy_id}/versions")
async def versions_route(
    policy_id: UUID,
    _actor: Annotated[PermissionActor, require_permission("returns.policy.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(await rps.list_versions(db, policy_id))


@router.post("/admin/return-policies/{policy_id}/versions", status_code=201)
async def create_version_route(
    policy_id: UUID,
    body: PolicyVersionIn,
    actor: Annotated[PermissionActor, require_permission("returns.policy.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    res = await rps.create_version(
        db, policy_id=policy_id, rules=body.rules, summary=body.summaryText, actor=actor
    )
    return ok_response(res)
