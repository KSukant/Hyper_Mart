"""Size waitlist and rental enquiries."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_permission
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services import demand_service as ds

router = APIRouter(tags=["demand"])


class WaitlistIn(StrictRequestModel):
    product: str = Field(..., min_length=1, max_length=160)
    size: str | None = Field(default=None, max_length=64)
    colour: str | None = Field(default=None, max_length=64)


class RentEnquiryIn(StrictRequestModel):
    product: str = Field(..., min_length=1, max_length=160)
    size: str | None = Field(default=None, max_length=64)
    startDate: date | None = None
    returnDate: date | None = None
    note: str | None = Field(default=None, max_length=1000)


@router.post("/me/waitlist", status_code=201)
async def join_waitlist_route(
    body: WaitlistIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    res = await ds.join_waitlist(
        db, customer=actor.customer, product=body.product, size=body.size, colour=body.colour
    )
    await db.commit()
    return ok_response(res)


@router.get("/admin/waitlist")
async def waitlist_counts_route(
    _actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response({"items": await ds.waitlist_counts(db)})


@router.post("/me/rent-enquiries", status_code=201)
async def rent_enquiry_route(
    body: RentEnquiryIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await ds.create_rent_enquiry(
        db,
        redis,
        customer=actor.customer,
        product=body.product,
        size=body.size,
        start_date=body.startDate,
        return_date=body.returnDate,
        note=body.note,
    )
    await db.commit()
    return ok_response(res)


@router.get("/admin/rent-enquiries")
async def rent_enquiries_route(
    _actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response({"items": await ds.list_rent_enquiries(db)})
