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


@router.get("/products/{slug}/option-prices")
async def get_product_option_prices(
    slug: str,
    city: str = Query(default="cbe"),
    warehouse: str = Query(default="wh-cbe-01"),
    isMember: bool = Query(default=False),
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    from datetime import UTC, datetime

    from sqlalchemy import select

    from app.core.errors import AppError
    from app.models.catalogue import Offer, Price, Product, Sku
    from app.services.pricing_engine import compute_sku_price

    _wh = require_single_warehouse(warehouse)
    prod = await db.scalar(
        select(Product).where(Product.slug == slug, Product.active.is_(True))
    )
    if prod is None:
        raise AppError(code="NOT_FOUND", message="Product not found", http_status=404)
    sku = await db.scalar(
        select(Sku).where(Sku.product_id == prod.id, Sku.active.is_(True)).order_by(Sku.sku_code)
    )
    if sku is None:
        raise AppError(code="NOT_FOUND", message="SKU not found", http_status=404)
    now = datetime.now(UTC)
    price_row = await db.scalar(
        select(Price).where(
            Price.sku_id == sku.id,
            Price.city_code == city,
            Price.effective_from <= now,
            (Price.effective_to.is_(None) | (Price.effective_to > now)),
        )
    )
    if price_row is None:
        return ok_response({"slug": slug, "grades": []})
    offers = list((await db.scalars(select(Offer).where(Offer.active.is_(True)))).all())
    attrs = prod.attrs_json or {}
    weight_options = attrs.get("weightOptionsKg") or [0.5, 1.0]
    grade_entries = attrs.get("grades") or [{"grade": "A"}, {"grade": "B"}, {"grade": "C"}]
    grades_out: list[dict[str, Any]] = []
    for g_item in grade_entries:
        g_code = str(g_item.get("grade") or "A").upper()
        res = compute_sku_price(
            prod,
            sku,
            price_row,
            offers,
            city_code=city,
            is_member=isMember,
            at=now,
            grade=g_code,
        )
        grades_out.append(
            {
                "grade": g_code,
                "note": g_item.get("note") or "",
                "pricePerKgPaise": res.final_price_paise,
                "mrpPaise": res.mrp_paise,
                "discountPct": res.discount_pct,
                "weights": [
                    {
                        "weightGrams": int(round(float(w) * 1000)),
                        "label": f"{int(round(float(w) * 1000))} g"
                        if float(w) < 1
                        else f"{float(w):g} kg",
                        "pricePaise": int(round(res.final_price_paise * float(w))),
                    }
                    for w in weight_options
                ],
            }
        )
    return ok_response({"slug": slug, "skuCode": sku.sku_code, "grades": grades_out})


@router.get("/products/{slug}/substitute-preview")
async def get_product_substitute_preview(
    slug: str,
    warehouse: str = Query(default="wh-cbe-01"),
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    from sqlalchemy import select

    from app.core.errors import AppError
    from app.models.catalogue import Product, Sku
    from app.services.expiry_service import sellable_stock

    wh = require_single_warehouse(warehouse)
    prod = await db.scalar(
        select(Product).where(Product.slug == slug, Product.active.is_(True))
    )
    if prod is None:
        raise AppError(code="NOT_FOUND", message="Product not found", http_status=404)
    peers = list(
        (
            await db.scalars(
                select(Product)
                .where(
                    Product.category_code == prod.category_code,
                    Product.id != prod.id,
                    Product.active.is_(True),
                    Product.status == "active",
                )
                .limit(6)
            )
        ).all()
    )
    candidates: list[dict[str, Any]] = []
    for peer in peers:
        psku = await db.scalar(select(Sku).where(Sku.product_id == peer.id, Sku.active.is_(True)))
        if psku is None:
            continue
        avail = await sellable_stock(db, sku_id=psku.id, warehouse_code=wh)
        if avail <= 0:
            continue
        candidates.append(
            {
                "productCode": peer.product_code,
                "slug": peer.slug,
                "name": peer.name,
                "skuCode": psku.sku_code,
                "available": avail,
            }
        )
    return ok_response({"slug": slug, "candidates": candidates[:4]})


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
