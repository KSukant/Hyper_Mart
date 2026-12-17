from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import public
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.pricing_engine import quote_cart

router = APIRouter(prefix="/pricing", tags=["pricing"])


class QuoteLineInput(StrictRequestModel):
    skuCode: str = Field(..., min_length=2, max_length=64)
    qty: float = Field(..., gt=0)
    grade: str | None = None


class PricingQuoteRequest(StrictRequestModel):
    lines: list[QuoteLineInput] = Field(..., min_length=1)
    pincode: str | None = None
    cityCode: str | None = None
    isMember: bool = False
    cod: bool = False
    giftWrap: bool = False
    installation: bool = False


@router.post("/quote")
async def post_pricing_quote(
    body: PricingQuoteRequest,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    _: None = public(),
) -> dict[str, Any]:
    data = await quote_cart(
        db,
        redis,
        lines=[ln.model_dump() for ln in body.lines],
        pincode=body.pincode,
        city_code=body.cityCode,
        is_member=body.isMember,
        cod=body.cod,
        gift_wrap=body.giftWrap,
        installation=body.installation,
    )
    return ok_response(data)
