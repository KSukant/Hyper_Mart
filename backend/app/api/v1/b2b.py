"""Round 3A Part 3: Business (B2B) account & quote-only bulk order API routes."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_permission
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.models.b2b import B2bQuote, B2bQuoteEvent, BusinessAccount
from app.schemas.common import ok_response
from app.services import b2b_service as svc

router = APIRouter(tags=["b2b"])


class BusinessAccountApplyIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    gstin: str = Field(..., min_length=15, max_length=15)
    legalName: str = Field(..., min_length=2, max_length=200)
    tradeName: str | None = Field(default=None, max_length=200)
    billingAddress: dict[str, Any]
    contactName: str = Field(..., min_length=2, max_length=120)
    contactPhone: str = Field(..., min_length=8, max_length=20)
    docKey: str | None = Field(default=None, max_length=255)


class QuoteLineIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    skuId: UUID | None = None
    skuCode: str | None = None
    qty: int = Field(..., ge=1)
    note: str | None = None


class RequestQuoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    lines: list[QuoteLineIn] = Field(..., min_length=1)
    preferredDate: date | None = None
    deliveryAddressId: UUID | None = None
    customerNote: str | None = None


class ReasonIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str | None = None


class PricedLineIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    skuId: UUID
    qty: int = Field(..., ge=1)
    unitPricePaise: int = Field(..., ge=0)


class PriceQuoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pricedLines: list[PricedLineIn] = Field(..., min_length=1)
    deliveryFeePaise: int = Field(default=0, ge=0)
    staffNote: str | None = None


# ── Customer routes ───────────────────────────────────────────────────────────


@router.post("/me/business-account", status_code=201)
@router.patch("/me/business-account")
async def apply_or_update_business_account(
    body: BusinessAccountApplyIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await svc.apply_business_account(
        db,
        redis,
        customer=actor.customer,
        gstin=body.gstin,
        legal_name=body.legalName,
        trade_name=body.tradeName,
        billing_address=body.billingAddress,
        contact_name=body.contactName,
        contact_phone=body.contactPhone,
        doc_key=body.docKey,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.get("/me/business-account")
async def get_my_business_account(
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    ba = await db.scalar(
        select(BusinessAccount).where(BusinessAccount.customer_id == actor.customer.id)
    )
    if ba is None:
        return ok_response({"account": None})
    return ok_response({"account": svc._serialize_account(ba)})


@router.post("/me/quotes", status_code=201)
async def create_my_quote(
    body: RequestQuoteIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await svc.request_quote(
        db,
        customer=actor.customer,
        lines=[ln.model_dump() for ln in body.lines],
        preferred_date=body.preferredDate,
        delivery_address_id=body.deliveryAddressId,
        customer_note=body.customerNote,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.get("/me/quotes")
async def list_my_quotes(
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    ba = await db.scalar(
        select(BusinessAccount).where(BusinessAccount.customer_id == actor.customer.id)
    )
    if ba is None:
        return ok_response({"items": []})
    rows = (
        await db.scalars(
            select(B2bQuote)
            .where(B2bQuote.business_account_id == ba.id)
            .order_by(B2bQuote.created_at.desc())
        )
    ).all()
    return ok_response({"items": [svc._serialize_quote(q) for q in rows]})


@router.get("/me/quotes/{quote_code}")
async def get_my_quote(
    quote_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    ba = await db.scalar(
        select(BusinessAccount).where(BusinessAccount.customer_id == actor.customer.id)
    )
    if ba is None:
        raise AppError("NOT_FOUND", "Quote not found", http_status=404)
    q = await db.scalar(
        select(B2bQuote).where(
            B2bQuote.quote_code == quote_code, B2bQuote.business_account_id == ba.id
        )
    )
    if q is None:
        raise AppError("NOT_FOUND", "Quote not found", http_status=404)
    evs = (
        await db.scalars(
            select(B2bQuoteEvent)
            .where(B2bQuoteEvent.quote_id == q.id)
            .order_by(B2bQuoteEvent.created_at.asc())
        )
    ).all()
    return ok_response(svc._serialize_quote(q, list(evs)))


@router.post("/me/quotes/{quote_code}/accept")
async def accept_my_quote(
    quote_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await svc.accept_quote(
        db, customer=actor.customer, quote_code=quote_code, now=datetime.now(UTC)
    )
    await db.commit()
    return ok_response(data)


@router.post("/me/quotes/{quote_code}/decline")
async def decline_my_quote(
    quote_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    ba = await db.scalar(
        select(BusinessAccount).where(BusinessAccount.customer_id == actor.customer.id)
    )
    if ba is None:
        raise AppError("NOT_FOUND", "Quote not found", http_status=404)
    q = await db.scalar(
        select(B2bQuote).where(
            B2bQuote.quote_code == quote_code, B2bQuote.business_account_id == ba.id
        )
    )
    if q is None:
        raise AppError("NOT_FOUND", "Quote not found", http_status=404)
    q.status = "declined"
    db.add(
        B2bQuoteEvent(
            quote_id=q.id,
            event="declined",
            actor_type="customer",
            actor_id=actor.customer.customer_code,
        )
    )
    await db.commit()
    return ok_response({"quoteCode": q.quote_code, "status": q.status})


@router.post("/me/quotes/{quote_code}/reorder", status_code=201)
async def reorder_my_quote(
    quote_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    ba = await db.scalar(
        select(BusinessAccount).where(BusinessAccount.customer_id == actor.customer.id)
    )
    if ba is None:
        raise AppError("NOT_FOUND", "Quote not found", http_status=404)
    q = await db.scalar(
        select(B2bQuote).where(
            B2bQuote.quote_code == quote_code, B2bQuote.business_account_id == ba.id
        )
    )
    if q is None:
        raise AppError("NOT_FOUND", "Quote not found", http_status=404)
    data = await svc.request_quote(
        db,
        customer=actor.customer,
        lines=[
            {"skuId": ln["skuId"], "qty": ln["qty"], "note": ln.get("note")}
            for ln in q.requested_lines
        ],
        preferred_date=None,
        delivery_address_id=q.delivery_address_id,
        customer_note=f"Reorder of {q.quote_code}",
        source_quote_id=q.id,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


# ── Staff routes ──────────────────────────────────────────────────────────────


@router.get("/b2b/applications")
async def staff_list_applications(
    _actor: Annotated[PermissionActor, require_permission("b2b.view")],
    status: str | None = Query(None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    q = select(BusinessAccount).order_by(BusinessAccount.created_at.desc())
    if status:
        q = q.where(BusinessAccount.status == status)
    rows = (await db.scalars(q)).all()
    return ok_response({"items": [svc._serialize_account(ba, mask_pan=True) for ba in rows]})


@router.post("/b2b/applications/{account_id}/approve")
async def staff_approve_application(
    account_id: UUID,
    actor: Annotated[PermissionActor, require_permission("b2b.approve")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await svc.decide_business_account(
        db,
        account_id=account_id,
        action="approve",
        reason=None,
        staff_id=actor.staff.employee_id,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.post("/b2b/applications/{account_id}/reject")
async def staff_reject_application(
    account_id: UUID,
    body: ReasonIn,
    actor: Annotated[PermissionActor, require_permission("b2b.approve")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await svc.decide_business_account(
        db,
        account_id=account_id,
        action="reject",
        reason=body.reason,
        staff_id=actor.staff.employee_id,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.post("/b2b/applications/{account_id}/suspend")
async def staff_suspend_application(
    account_id: UUID,
    body: ReasonIn,
    actor: Annotated[PermissionActor, require_permission("b2b.approve")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await svc.decide_business_account(
        db,
        account_id=account_id,
        action="suspend",
        reason=body.reason,
        staff_id=actor.staff.employee_id,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.get("/b2b/quotes")
async def staff_list_quotes(
    _actor: Annotated[PermissionActor, require_permission("b2b.view")],
    status: str | None = Query(None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    q = select(B2bQuote).order_by(B2bQuote.created_at.desc())
    if status:
        q = q.where(B2bQuote.status == status)
    rows = (await db.scalars(q)).all()
    ba_ids = {r.business_account_id for r in rows}
    bas = (
        (await db.scalars(select(BusinessAccount).where(BusinessAccount.id.in_(ba_ids)))).all()
        if ba_ids
        else []
    )
    ba_map = {b.id: b for b in bas}
    items = []
    for row in rows:
        d = svc._serialize_quote(row)
        ba = ba_map.get(row.business_account_id)
        d["businessName"] = ba.legal_name if ba else ""
        d["gstinMasked"] = svc.mask_gstin_pan(ba.gstin) if ba else ""
        items.append(d)
    return ok_response({"items": items})


@router.put("/b2b/quotes/{quote_code}/price")
async def staff_price_quote(
    quote_code: str,
    body: PriceQuoteIn,
    actor: Annotated[PermissionActor, require_permission("b2b.quote.price")],
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await svc.price_and_send_quote(
        db,
        redis,
        quote_code=quote_code,
        priced_lines=[ln.model_dump() for ln in body.pricedLines],
        delivery_fee_paise=body.deliveryFeePaise,
        staff_note=body.staffNote,
        send_now=False,
        staff_id=actor.staff.employee_id,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.post("/b2b/quotes/{quote_code}/send")
async def staff_send_quote(
    quote_code: str,
    actor: Annotated[PermissionActor, require_permission("b2b.quote.price")],
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    quote = await db.scalar(select(B2bQuote).where(B2bQuote.quote_code == quote_code))
    if quote is None:
        raise AppError("NOT_FOUND", "Quote not found", http_status=404)
    if not quote.priced_lines:
        raise AppError("NOT_PRICED", "Price the quote before sending", http_status=422)
    data = await svc.price_and_send_quote(
        db,
        redis,
        quote_code=quote_code,
        priced_lines=quote.priced_lines,
        delivery_fee_paise=quote.delivery_fee_paise,
        staff_note=quote.staff_note,
        send_now=True,
        staff_id=actor.staff.employee_id,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.post("/b2b/quotes/{quote_code}/cancel")
async def staff_cancel_quote(
    quote_code: str,
    body: ReasonIn,
    actor: Annotated[PermissionActor, require_permission("b2b.quote.price")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    quote = await db.scalar(select(B2bQuote).where(B2bQuote.quote_code == quote_code))
    if quote is None:
        raise AppError("NOT_FOUND", "Quote not found", http_status=404)
    quote.status = "cancelled"
    db.add(
        B2bQuoteEvent(
            quote_id=quote.id,
            event="cancelled",
            actor_type="staff",
            actor_id=actor.staff.employee_id,
            note=body.reason,
        )
    )
    await db.commit()
    return ok_response({"quoteCode": quote.quote_code, "status": quote.status})
