from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Response
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_any_permission, require_permission
from app.db.session import get_redis, get_session
from app.models.catalogue import Offer
from app.schemas.catalogue import (
    BrandCreateRequest,
    CategoryCreateRequest,
    OfferCreateRequest,
    OfferUpdateRequest,
    PriceUpdateRequest,
    ProductCreateRequest,
    ProductUpdateRequest,
    SkuCreateInput,
)
from app.schemas.common import ok_response
from app.services.catalogue_service import (
    add_sku_to_product,
    create_brand,
    create_category,
    create_offer,
    create_product,
    update_offer,
    update_product,
    update_sku_price,
)

router = APIRouter(prefix="/admin/catalogue", tags=["admin-catalogue"])


@router.post("/products", status_code=201)
async def admin_create_product(
    body: ProductCreateRequest,
    actor: PermissionActor = require_permission("catalogue.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await create_product(db, actor=actor, body=body))


@router.patch("/products/{product_code}")
async def admin_update_product(
    product_code: str,
    body: ProductUpdateRequest,
    actor: PermissionActor = require_permission("catalogue.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await update_product(db, actor=actor, product_code=product_code, body=body))


@router.post("/products/{product_code}/skus", status_code=201)
async def admin_add_sku(
    product_code: str,
    body: SkuCreateInput,
    actor: PermissionActor = require_permission("catalogue.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await add_sku_to_product(db, actor=actor, product_code=product_code, body=body)
    )


@router.post("/categories", status_code=201)
async def admin_create_category(
    body: CategoryCreateRequest,
    actor: PermissionActor = require_permission("catalogue.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await create_category(db, actor=actor, body=body))


@router.post("/brands", status_code=201)
async def admin_create_brand(
    body: BrandCreateRequest,
    actor: PermissionActor = require_permission("catalogue.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await create_brand(db, actor=actor, body=body))


@router.put("/skus/{sku_code}/price")
async def admin_update_price(
    sku_code: str,
    body: PriceUpdateRequest,
    response: Response,
    actor: PermissionActor = require_permission("price.edit"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await update_sku_price(db, redis, actor=actor, sku_code=sku_code, body=body)
    if data.get("status") == "approval_required":
        response.status_code = 202
    return ok_response(data)


@router.get("/offers")
async def admin_list_offers(
    _actor: PermissionActor = require_any_permission(["catalogue.edit", "price.edit"]),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    rows = (await db.scalars(select(Offer).order_by(Offer.starts_at.desc()))).all()
    return ok_response(
        {
            "offers": [
                {
                    "offerCode": o.offer_code,
                    "productCode": o.product_code,
                    "cityCodes": o.city_codes,
                    "offerType": o.offer_type,
                    "label": o.label,
                    "discountPct": o.discount_pct,
                    "memberExtraPct": o.member_extra_pct,
                    "startsAt": o.starts_at.isoformat(),
                    "endsAt": o.ends_at.isoformat(),
                    "stackable": o.stackable,
                    "active": o.active,
                }
                for o in rows
            ]
        }
    )


@router.post("/offers", status_code=201)
async def admin_create_offer(
    body: OfferCreateRequest,
    actor: PermissionActor = require_permission("price.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await create_offer(db, actor=actor, body=body))


@router.patch("/offers/{offer_code}")
async def admin_update_offer(
    offer_code: str,
    body: OfferUpdateRequest,
    actor: PermissionActor = require_permission("price.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await update_offer(db, actor=actor, offer_code=offer_code, body=body))
