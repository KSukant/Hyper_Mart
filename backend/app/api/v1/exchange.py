from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, public, require_customer, require_permission
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.models.exchange import ExchangeQuote
from app.schemas.common import StrictRequestModel, ok_response
from app.services.exchange_service import (
    admin_list_exchange_log,
    admin_upsert_rate_card,
    complete_exchange_handover,
    create_exchange_quote,
    customer_decide_revised_exchange,
    get_exchange_receipt_pdf_bytes,
    list_rate_cards_and_deductions,
    rider_inspect_exchange,
)

router = APIRouter(tags=["exchange"])


class CreateQuoteIn(StrictRequestModel):
    brand: str
    model: str
    storage: str
    imei: str
    answers: dict[str, str] = Field(default_factory=dict)


class DecideExchangeIn(StrictRequestModel):
    accept: bool


class InspectExchangeIn(StrictRequestModel):
    conditionMatch: bool
    revisedPaise: int | None = None
    reason: str | None = None
    imeiLast4: str | None = None


class HandoverExchangeIn(StrictRequestModel):
    resetChecklist: dict[str, bool]
    photoKeys: list[str] = Field(default_factory=list)


class UpsertRateCardIn(StrictRequestModel):
    brand: str
    model: str
    storage: str
    baseValuePaise: int = Field(gt=0)
    minValuePaise: int = Field(default=100_000, ge=0)


@router.get("/exchange/rate-cards")
async def get_exchange_rate_cards(
    _: None = public(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await list_rate_cards_and_deductions(db))


@router.post("/me/exchange/quotes", status_code=201)
async def post_exchange_quote(
    body: CreateQuoteIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    res = await create_exchange_quote(
        db,
        customer_id=actor.customer.id,
        brand=body.brand,
        model=body.model,
        storage=body.storage,
        imei=body.imei,
        answers=body.answers,
        redis=redis,
    )
    await db.commit()
    return ok_response(res)


@router.get("/me/exchange/quotes/{quote_code}")
async def get_my_exchange_quote(
    quote_code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    q = await db.scalar(
        select(ExchangeQuote).where(
            ExchangeQuote.quote_code == quote_code,
            ExchangeQuote.customer_id == actor.customer.id,
        )
    )
    if q is None:
        raise AppError("NOT_FOUND", "Exchange quote not found", http_status=404)
    return ok_response(
        {
            "quoteCode": q.quote_code,
            "brand": q.brand,
            "model": q.model,
            "storage": q.storage,
            "imeiLast4": q.imei_last4,
            "quotedPaise": q.quoted_paise,
            "revisedPaise": q.revised_paise,
            "revisionReason": q.revision_reason,
            "status": q.status,
            "expiresAt": q.expires_at.isoformat(),
        }
    )


@router.post("/me/exchange/quotes/{quote_code}/decide")
async def post_decide_exchange_quote(
    quote_code: str,
    body: DecideExchangeIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await customer_decide_revised_exchange(
        db, customer_id=actor.customer.id, quote_code=quote_code, accept=body.accept
    )
    await db.commit()
    return ok_response(res)


@router.get("/me/exchange/receipts/{receipt_code}.pdf")
async def get_my_exchange_receipt_pdf(
    receipt_code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> Response:
    pdf_bytes = await get_exchange_receipt_pdf_bytes(
        db,
        customer_id=actor.customer.id,
        receipt_code=receipt_code,
        customer_name=actor.customer.full_name or "Customer",
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{receipt_code}.pdf"'},
    )


@router.post("/delivery/{order_code}/exchange/inspect")
async def post_rider_exchange_inspect(
    order_code: str,
    body: InspectExchangeIn,
    actor: PermissionActor = require_permission("delivery.complete"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    res = await rider_inspect_exchange(
        db,
        redis,
        order_code=order_code,
        actor_id=actor.employee_id,
        condition_match=body.conditionMatch,
        revised_paise=body.revisedPaise,
        reason=body.reason,
        imei_last4=body.imeiLast4,
    )
    await db.commit()
    return ok_response(res)


@router.post("/delivery/{order_code}/exchange/handover")
async def post_rider_exchange_handover(
    order_code: str,
    body: HandoverExchangeIn,
    actor: PermissionActor = require_permission("delivery.complete"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await complete_exchange_handover(
        db,
        order_code=order_code,
        actor_id=actor.employee_id,
        reset_checklist=body.resetChecklist,
        photo_keys=body.photoKeys,
    )
    await db.commit()
    return ok_response(res)


@router.get("/admin/exchange/log")
async def get_admin_exchange_log(
    _actor: PermissionActor = require_permission("catalogue.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"items": await admin_list_exchange_log(db)})


@router.post("/admin/exchange/rate-cards", status_code=201)
async def post_admin_rate_card(
    body: UpsertRateCardIn,
    _actor: PermissionActor = require_permission("catalogue.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await admin_upsert_rate_card(db, data=body.model_dump())
    await db.commit()
    return ok_response(res)
