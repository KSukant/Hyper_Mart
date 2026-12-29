from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query, Response
from pydantic import Field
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
from app.schemas.common import StrictRequestModel, ok_response
from app.services.catalogue_service import (
    add_sku_to_product,
    admin_list_products,
    admin_product_detail,
    admin_return_policies,
    create_brand,
    create_category,
    create_offer,
    create_product,
    decide_price_approval,
    list_price_approvals,
    sku_price_history,
    update_offer,
    update_product,
    update_sku_price,
)

router = APIRouter(prefix="/admin/catalogue", tags=["admin-catalogue"])


@router.get("/products")
async def admin_products_list(
    _actor: PermissionActor = require_any_permission(["catalogue.edit", "price.edit"]),
    db: AsyncSession = Depends(get_session),
    q: str | None = Query(default=None, max_length=80),
    status: str | None = Query(default=None, pattern="^(draft|active|discontinued)$"),
) -> dict[str, Any]:
    """Every product (drafts and discontinued too), with SKUs, current prices and stock."""
    return ok_response(await admin_list_products(db, q=q, status=status))


@router.get("/products/{product_code}")
async def admin_product_get(
    product_code: str,
    _actor: PermissionActor = require_any_permission(["catalogue.edit", "price.edit"]),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await admin_product_detail(db, product_code=product_code))


@router.get("/skus/{sku_code}/price-history")
async def admin_price_history(
    sku_code: str,
    _actor: PermissionActor = require_any_permission(["catalogue.edit", "price.edit"]),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await sku_price_history(db, sku_code=sku_code))


@router.get("/return-policies")
async def admin_return_policy_list(
    _actor: PermissionActor = require_any_permission(["catalogue.edit", "price.edit"]),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await admin_return_policies(db))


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
                    "status": o.status,
                    "dealStockCap": o.deal_stock_cap
                    if o.deal_stock_cap is not None
                    else o.stock_limit,
                    "dealClaimed": max(o.deal_claimed, o.claimed_count),
                    "perCustomerLimit": o.per_customer_limit,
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


class PriceApprovalDecisionRequest(StrictRequestModel):
    decision: str = Field(..., pattern=r"^(approve|reject)$")
    note: str | None = Field(default=None, max_length=500)


@router.get("/price-approvals")
async def admin_list_price_approvals(
    _actor: PermissionActor = require_any_permission(["price.edit", "price.approve"]),
    db: AsyncSession = Depends(get_session),
    status: str | None = Query(default=None),
) -> dict[str, Any]:
    return ok_response(await list_price_approvals(db, status_filter=status))


@router.post("/price-approvals/{request_code}/decide")
async def admin_decide_price_approval(
    request_code: str,
    body: PriceApprovalDecisionRequest,
    actor: PermissionActor = require_permission("price.approve"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response(
        await decide_price_approval(
            db,
            redis,
            actor=actor,
            request_code=request_code,
            decision=body.decision,
            note=body.note,
        )
    )
