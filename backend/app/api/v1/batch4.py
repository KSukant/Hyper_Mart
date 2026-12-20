from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import public, require_customer
from app.db.session import get_redis, get_session
from app.schemas.common import ok_response
from app.services.batch4_profile_feedback_service import (
    FeedbackBatchIn,
    ProfileUpdateIn,
    get_me_profile,
    get_product_insights,
    list_pending_feedback,
    submit_feedback_batch,
    upsert_me_profile,
)

router = APIRouter(tags=["batch4"])


@router.get("/me/profile")
async def get_profile_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await get_me_profile(db, customer_id=actor.customer.id)
    return ok_response(data)


@router.put("/me/profile")
async def put_profile_route(
    payload: ProfileUpdateIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await upsert_me_profile(db, customer_id=actor.customer.id, payload=payload)
    return ok_response(data)


@router.get("/me/feedback/pending")
async def get_pending_feedback_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    order: str | None = Query(default=None, max_length=32),
) -> dict[str, object]:
    data = await list_pending_feedback(db, customer_id=actor.customer.id, order_code=order)
    return ok_response(data)


@router.post("/me/feedback", status_code=201)
async def post_feedback_route(
    payload: FeedbackBatchIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, object]:
    data = await submit_feedback_batch(db, redis, customer_id=actor.customer.id, payload=payload)
    return ok_response(data)


@router.get("/products/{slug}/insights")
async def get_product_insights_route(
    slug: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    _: None = public(),
) -> dict[str, object]:
    data = await get_product_insights(db, redis, slug=slug)
    return ok_response(data)
