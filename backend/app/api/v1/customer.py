from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import require_customer
from app.db.session import get_redis, get_session
from app.schemas.common import ok_response
from app.schemas.customer import AddressCreateRequest, AddressUpdateRequest
from app.services.customer_service import (
    add_to_wishlist,
    create_address,
    delete_address,
    list_addresses,
    list_wishlist,
    remove_from_wishlist,
    set_default_address,
    update_address,
)
from app.services.serviceability import require_single_warehouse

router = APIRouter(prefix="/customer", tags=["customer"])


@router.get("/addresses")
async def get_my_addresses(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"addresses": await list_addresses(db, customer_id=actor.customer.id)})


@router.post("/addresses", status_code=201)
async def add_my_address(
    body: AddressCreateRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await create_address(db, customer_id=actor.customer.id, body=body))


@router.patch("/addresses/{address_id}")
async def patch_my_address(
    address_id: UUID,
    body: AddressUpdateRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await update_address(db, customer_id=actor.customer.id, address_id=address_id, body=body)
    )


@router.delete("/addresses/{address_id}")
async def delete_my_address(
    address_id: UUID,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await delete_address(db, customer_id=actor.customer.id, address_id=address_id)
    )


@router.post("/addresses/{address_id}/default")
async def make_default_address(
    address_id: UUID,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await set_default_address(db, customer_id=actor.customer.id, address_id=address_id)
    )


@router.get("/wishlist")
async def get_my_wishlist(
    city: str = Query(default="cbe"),
    warehouse: str = Query(default="wh-cbe-01"),
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    items = await list_wishlist(
        db,
        redis,
        customer_id=actor.customer.id,
        is_member=actor.customer.is_member,
        city_code=city,
        warehouse_code=require_single_warehouse(warehouse),
    )
    return ok_response({"items": items})


@router.post("/wishlist/{product_code}", status_code=201)
async def add_wishlist_item(
    product_code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await add_to_wishlist(db, customer_id=actor.customer.id, product_code=product_code)
    )


@router.delete("/wishlist/{product_code}")
async def remove_wishlist_item(
    product_code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await remove_from_wishlist(db, customer_id=actor.customer.id, product_code=product_code)
    )
