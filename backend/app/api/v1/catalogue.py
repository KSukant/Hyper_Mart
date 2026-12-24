from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import public
from app.db.session import get_session
from app.schemas.common import ok_response
from app.services.catalogue_service import (
    get_public_product_by_slug,
    list_active_offers,
    list_brands,
    list_categories_tree,
    list_public_products,
)
from app.services.serviceability import require_single_warehouse

router = APIRouter(prefix="/catalogue", tags=["catalogue"])


@router.get("/products")
async def get_products(
    department: str | None = Query(default=None),
    category: str | None = Query(default=None),
    brand: str | None = Query(default=None),
    minPrice: int | None = Query(default=None, ge=0),
    maxPrice: int | None = Query(default=None, ge=0),
    inStock: bool | None = Query(default=None),
    q: str | None = Query(default=None),
    city: str = Query(default="cbe"),
    warehouse: str = Query(default="wh-cbe-01"),
    isMember: bool = Query(default=False),
    sort: str = Query(default="relevance"),
    limit: int = Query(default=24, ge=1, le=100),
    cursor: int = Query(default=0, ge=0),
    device: str | None = Query(default=None, max_length=24),
    fitsDevice: str | None = Query(default=None, max_length=24),
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    data = await list_public_products(
        db,
        department=department,
        category=category,
        brand=brand,
        min_price_paise=minPrice,
        max_price_paise=maxPrice,
        in_stock=inStock,
        q=q,
        city_code=city,
        warehouse_code=require_single_warehouse(warehouse),
        is_member=isMember,
        sort=sort,
        limit=limit,
        offset=cursor,
        device=device,
        fits_device=fitsDevice,
    )
    return ok_response(data)


@router.get("/products/{slug}")
async def get_product_detail(
    slug: str,
    city: str = Query(default="cbe"),
    warehouse: str = Query(default="wh-cbe-01"),
    isMember: bool = Query(default=False),
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    data = await get_public_product_by_slug(
        db,
        slug=slug,
        city_code=city,
        warehouse_code=require_single_warehouse(warehouse),
        is_member=isMember,
    )
    return ok_response(data)


@router.get("/categories")
async def get_categories(
    department: str | None = Query(default=None),
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    tree = await list_categories_tree(db, department=department)
    return ok_response({"categoriesByDepartment": tree})


@router.get("/brands")
async def get_brands(
    department: str | None = Query(default=None),
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    items = await list_brands(db, department=department)
    return ok_response({"brands": items})


@router.get("/offers")
async def get_offers(
    city: str | None = Query(default=None),
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    items = await list_active_offers(db, city_code=city)
    return ok_response({"offers": items})
