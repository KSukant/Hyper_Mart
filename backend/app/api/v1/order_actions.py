"""Order actions: share tracking links, public tracking, change slot/address, idempotent cancel."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import public, require_customer
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.order_actions_service import (
    change_order_address,
    change_order_slot,
    get_or_create_share_link,
    get_public_tracking_by_token,
    revoke_share_link,
)
from app.services.order_service import cancel_customer_order

router = APIRouter(tags=["order-actions"])


class ChangeSlotIn(StrictRequestModel):
    slotDate: date
    slotCode: str = Field(..., min_length=2, max_length=32)
    shipmentCode: str | None = Field(default=None, max_length=32)


class ChangeAddressIn(StrictRequestModel):
    addressId: UUID


class CancelOrderActionIn(StrictRequestModel):
    reason: str = Field(..., min_length=3, max_length=500)


def _require_idempotency(idempotency_key: str | None) -> str:
    if not idempotency_key or not idempotency_key.strip():
        raise AppError(
            "IDEMPOTENCY_KEY_REQUIRED",
            "Idempotency-Key header is required",
            http_status=400,
        )
    return idempotency_key.strip()


@router.post("/me/orders/{order_code}/share-link")
async def create_order_share_link_route(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    res = await get_or_create_share_link(
        db,
        customer_id=actor.customer.id,
        customer_code=actor.customer.customer_code,
        order_code=order_code,
    )
    await db.commit()
    return ok_response(res)


@router.delete("/me/orders/{order_code}/share-link")
async def revoke_order_share_link_route(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    res = await revoke_share_link(
        db,
        customer_id=actor.customer.id,
        order_code=order_code,
    )
    await db.commit()
    return ok_response(res)


@router.get("/track/{token}", dependencies=[public()])
async def public_track_order_route(
    token: str,
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    res = await get_public_tracking_by_token(db, token=token)
    await db.commit()
    return ok_response(res)


@router.post("/me/orders/{order_code}/change-slot")
async def change_order_slot_route(
    order_code: str,
    body: ChangeSlotIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    idem = _require_idempotency(idempotency_key)
    res = await change_order_slot(
        db,
        redis,
        customer_id=actor.customer.id,
        order_code=order_code,
        slot_date=body.slotDate,
        slot_code=body.slotCode,
        shipment_code=body.shipmentCode,
        idempotency_key=idem,
    )
    await db.commit()
    return ok_response(res)


@router.post("/me/orders/{order_code}/change-address")
async def change_order_address_route(
    order_code: str,
    body: ChangeAddressIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    idem = _require_idempotency(idempotency_key)
    res = await change_order_address(
        db,
        redis,
        customer_id=actor.customer.id,
        order_code=order_code,
        address_id=body.addressId,
        idempotency_key=idem,
    )
    await db.commit()
    return ok_response(res)


@router.post("/me/orders/{order_code}/cancel")
async def cancel_my_order_v2_route(
    order_code: str,
    body: CancelOrderActionIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    idem = _require_idempotency(idempotency_key)
    res = await cancel_customer_order(
        db,
        customer_id=actor.customer.id,
        order_code=order_code,
        reason=body.reason,
        idempotency_key=idem,
    )
    await db.commit()
    return ok_response(res)
