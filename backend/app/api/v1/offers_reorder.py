"""Round 3A Part 2: Admin offer forecast/live, public promise, and inventory reorder radar."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, public, require_permission
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.models.catalogue import Offer
from app.models.offers_reorder import OfferClaim
from app.schemas.common import ok_response
from app.services import offers_promise_service as svc

router = APIRouter(tags=["offers-reorder"])


class OfferForecastIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    skuIds: list[UUID] = Field(default_factory=list)
    dealPricePaise: int = Field(..., ge=0)
    startsAt: datetime
    endsAt: datetime
    cap: int | None = Field(default=None, ge=1)
    limit: int | None = Field(default=None, ge=1)


class ReorderOrderIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    qty: int | None = Field(default=None, ge=1)


class ReorderDismissIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str = Field(..., min_length=1)


@router.get("/catalogue/promise")
async def get_catalogue_promise(
    _pub: Annotated[None, public()],
    pincode: str = Query("641004"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response(await svc.next_available_promise(db, redis, pincode=pincode))


@router.post("/admin/offers/forecast")
async def admin_offer_forecast(
    body: OfferForecastIn,
    _actor: Annotated[PermissionActor, require_permission("offers.forecast")],
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await svc.forecast_offer_impact(
        db,
        redis,
        sku_ids=body.skuIds,
        deal_price_paise=body.dealPricePaise,
        starts_at=body.startsAt,
        ends_at=body.endsAt,
        cap=body.cap,
        limit=body.limit,
    )
    return ok_response(data)


@router.get("/admin/offers/{offer_id}/live")
async def admin_offer_live(
    offer_id: UUID,
    _actor: Annotated[PermissionActor, require_permission("offers.forecast")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    offer = await db.scalar(select(Offer).where(Offer.id == offer_id))
    if offer is None:
        raise AppError("NOT_FOUND", "Offer not found", http_status=404)
    cap = offer.deal_stock_cap if offer.deal_stock_cap is not None else offer.stock_limit
    claimed = max(offer.deal_claimed, offer.claimed_count)
    orders_count = (
        await db.scalar(
            select(func.count(func.distinct(OfferClaim.order_id))).where(
                OfferClaim.offer_id == offer.id,
                OfferClaim.status.in_(("reserved", "confirmed")),
            )
        )
        or 0
    )
    remaining = max(0, cap - claimed) if cap is not None else None
    avg_per_order = round(claimed / orders_count, 2) if orders_count else 0.0
    return ok_response(
        {
            "offerCode": offer.offer_code,
            "status": offer.status,
            "claimed": claimed,
            "cap": cap,
            "remaining": remaining,
            "orders": int(orders_count),
            "avgPerOrder": avg_per_order,
        }
    )


@router.get("/inventory/reorder-suggestions")
async def get_reorder_suggestions(
    _actor: Annotated[PermissionActor, require_permission("reorder.manage")],
    status: str | None = Query(None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"items": await svc.list_reorder_suggestions(db, status=status)})


@router.post("/inventory/reorder-suggestions/{suggestion_id}/order")
async def mark_reorder_ordered(
    suggestion_id: UUID,
    body: ReorderOrderIn,
    actor: Annotated[PermissionActor, require_permission("reorder.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await svc.decide_reorder_suggestion(
        db,
        suggestion_id=suggestion_id,
        status="ordered",
        actor_id=actor.staff.employee_id,
        qty=body.qty,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)


@router.post("/inventory/reorder-suggestions/{suggestion_id}/dismiss")
async def dismiss_reorder_suggestion(
    suggestion_id: UUID,
    body: ReorderDismissIn,
    actor: Annotated[PermissionActor, require_permission("reorder.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await svc.decide_reorder_suggestion(
        db,
        suggestion_id=suggestion_id,
        status="dismissed",
        actor_id=actor.staff.employee_id,
        reason=body.reason,
        now=datetime.now(UTC),
    )
    await db.commit()
    return ok_response(data)
