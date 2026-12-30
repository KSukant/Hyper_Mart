from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import require_customer
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.schemas.line_options import LineOptions, RipenessOption, SubstitutionOption
from app.services.cart_service import (
    add_cart_item,
    build_cart_response,
    clear_cart,
    merge_guest_cart,
    patch_cart,
    remove_cart_item,
    set_preferred_slot,
    update_cart_item,
)

router = APIRouter(prefix="/cart", tags=["cart"])


class CartAddItemRequest(StrictRequestModel):
    skuCode: str = Field(..., min_length=2, max_length=64)
    qty: int = Field(default=1, ge=1)
    weightGrams: int | None = Field(default=None, ge=1, le=100000)
    grade: str = Field(default="A", min_length=1, max_length=4)
    ripeness: RipenessOption | None = None
    substitution: SubstitutionOption | None = None
    options: LineOptions | None = None
    pincode: str | None = None


class CartUpdateItemRequest(StrictRequestModel):
    newSkuCode: str | None = Field(default=None, min_length=2, max_length=64)
    qty: int | None = Field(default=None, ge=0)
    compatAckOtherDevice: bool | None = None
    weightGrams: int | None = Field(default=None, ge=0, le=100000)
    grade: str = Field(default="A", min_length=1, max_length=4)
    ripeness: RipenessOption | None = None
    substitution: SubstitutionOption | None = None
    options: LineOptions | None = None
    pincode: str | None = None


class CartMergeLine(StrictRequestModel):
    skuCode: str = Field(..., min_length=2, max_length=64)
    qty: int = Field(default=1, ge=1)
    weightGrams: int | None = Field(default=None, ge=1, le=100000)
    grade: str = Field(default="A", min_length=1, max_length=4)
    ripeness: RipenessOption | None = None
    substitution: SubstitutionOption | None = None
    options: LineOptions | None = None


class CartMergeRequest(StrictRequestModel):
    lines: list[CartMergeLine] = Field(default_factory=list)
    pincode: str | None = None


class CartPatchRequest(StrictRequestModel):
    substitutionDefault: SubstitutionOption | None = None
    preferredSlotCode: str | None = Field(default=None, min_length=1, max_length=16)
    preferredSlotDate: date | None = None
    pincode: str | None = None


class CartPreferredSlotRequest(StrictRequestModel):
    slotCode: str = Field(..., min_length=1, max_length=16)
    slotDate: date
    pincode: str | None = None


@router.patch("")
async def patch_my_cart(
    body: CartPatchRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response(
        await patch_cart(
            db,
            redis,
            customer=actor.customer,
            substitution_default=body.substitutionDefault,
            slot_code=body.preferredSlotCode,
            slot_date=body.preferredSlotDate,
            pincode=body.pincode,
        )
    )


@router.patch("/preferred-slot")
async def set_cart_preferred_slot(
    body: CartPreferredSlotRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response(
        await set_preferred_slot(
            db,
            redis,
            customer=actor.customer,
            slot_code=body.slotCode,
            slot_date=body.slotDate,
            pincode=body.pincode,
        )
    )


@router.get("")
async def get_my_cart(
    pincode: str | None = Query(default=None),
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response(
        await build_cart_response(db, redis, customer=actor.customer, pincode=pincode)
    )


@router.post("/items", status_code=201)
async def add_item_to_cart(
    body: CartAddItemRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    wg = (
        body.options.weightGrams
        if body.options and body.options.weightGrams
        else body.weightGrams
    )
    gr = body.options.grade if body.options and body.options.grade else body.grade
    rip = body.options.ripeness if body.options and body.options.ripeness else body.ripeness
    sub = (
        body.options.substitution
        if body.options and body.options.substitution
        else body.substitution
    )
    return ok_response(
        await add_cart_item(
            db,
            redis,
            customer=actor.customer,
            sku_code=body.skuCode,
            qty=body.qty,
            weight_grams=wg,
            grade=gr,
            ripeness=rip,
            substitution=sub,
            options=body.options.model_dump(exclude_none=True) if body.options else None,
            pincode=body.pincode,
        )
    )


@router.patch("/items/{sku_code}")
async def update_item_in_cart(
    sku_code: str,
    body: CartUpdateItemRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    wg = (
        body.options.weightGrams
        if body.options and body.options.weightGrams
        else body.weightGrams
    )
    gr = body.options.grade if body.options and body.options.grade else body.grade
    rip = body.options.ripeness if body.options and body.options.ripeness else body.ripeness
    sub = (
        body.options.substitution
        if body.options and body.options.substitution
        else body.substitution
    )
    return ok_response(
        await update_cart_item(
            db,
            redis,
            customer=actor.customer,
            sku_code=sku_code,
            new_sku_code=body.newSkuCode,
            qty=body.qty if body.qty is not None else 1,
            weight_grams=wg,
            grade=gr,
            ripeness=rip,
            substitution=sub,
            options=body.options.model_dump(exclude_none=True) if body.options else None,
            pincode=body.pincode,
            compat_ack=body.compatAckOtherDevice,
            qty_given=body.qty is not None,
        )
    )


@router.delete("/items/{sku_code}")
async def delete_item_from_cart(
    sku_code: str,
    grade: str = Query(default="A"),
    pincode: str | None = Query(default=None),
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response(
        await remove_cart_item(
            db,
            redis,
            customer=actor.customer,
            sku_code=sku_code,
            grade=grade,
            pincode=pincode,
        )
    )


@router.delete("")
async def clear_my_cart(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await clear_cart(db, customer_id=actor.customer.id))


@router.post("/merge")
async def merge_cart_endpoint(
    body: CartMergeRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response(
        await merge_guest_cart(
            db,
            redis,
            customer=actor.customer,
            guest_lines=[ln.model_dump() for ln in body.lines],
            pincode=body.pincode,
        )
    )
