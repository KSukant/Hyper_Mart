from __future__ import annotations

import json
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any

from redis.asyncio import Redis
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.catalogue import (
    Brand,
    Category,
    Offer,
    Price,
    PriceApprovalRequest,
    Product,
    ProductImage,
    ReturnPolicy,
    Sku,
    TaxRate,
)
from app.models.governance import AuditLog
from app.models.inventory import StockLevel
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
from app.services.compat_service import listing_compat
from app.services.notification_service import enqueue_event
from app.services.pricing_engine import compute_sku_price, get_effective_settings
from app.services.returns_policy_service import product_return_rule


def _stock_badge(available: int) -> dict[str, Any]:
    if available <= 0:
        return {"inStock": False, "status": "out_of_stock", "lowStockLabel": "Out of stock"}
    if available <= 5:
        return {
            "inStock": True,
            "status": "low_stock",
            "lowStockLabel": f"Only {available} left",
        }
    return {"inStock": True, "status": "in_stock", "lowStockLabel": None}


def _to_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


async def _emit_audit(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    action: str,
    entity: str,
    entity_code: str,
    before_state: dict[str, Any] | None = None,
    after_state: dict[str, Any] | None = None,
    reason: str = "",
) -> None:
    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action=action,
            entity=entity,
            entity_code=entity_code,
            before_state=json.dumps(before_state, default=str) if before_state else None,
            after_state=json.dumps(after_state, default=str) if after_state else None,
            reason=reason or None,
        )
    )


async def list_public_products(
    db: AsyncSession,
    *,
    department: str | None = None,
    category: str | None = None,
    brand: str | None = None,
    min_price_paise: int | None = None,
    max_price_paise: int | None = None,
    in_stock: bool | None = None,
    q: str | None = None,
    city_code: str = "cbe",
    warehouse_code: str = "wh-cbe-01",
    is_member: bool = False,
    sort: str = "relevance",
    limit: int = 24,
    offset: int = 0,
    at: datetime | None = None,
    device: str | None = None,
    fits_device: str | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    stmt = select(Product).where(Product.active.is_(True), Product.status == "active")
    if department:
        stmt = stmt.where(Product.department == department)
    if category:
        stmt = stmt.where(Product.category_code == category)
    if brand:
        stmt = stmt.where(Product.brand_code == brand)

    if q and q.strip():
        term = f"%{q.strip()}%"
        matching_sku_prod_ids = select(Sku.product_id).where(
            or_(Sku.sku_code.ilike(term), Sku.barcode.ilike(term), Sku.sku_name.ilike(term))
        )
        matching_brand_codes = select(Brand.brand_code).where(Brand.name.ilike(term))
        matching_cat_codes = select(Category.category_code).where(Category.name.ilike(term))
        stmt = stmt.where(
            or_(
                Product.name.ilike(term),
                Product.description.ilike(term),
                Product.product_code.ilike(term),
                Product.brand_code.in_(matching_brand_codes),
                Product.category_code.in_(matching_cat_codes),
                Product.id.in_(matching_sku_prod_ids),
            )
        )

    products = (
        await db.scalars(stmt.order_by(Product.created_at.desc(), Product.product_code))
    ).all()
    if not products:
        return {"items": [], "nextCursor": None, "total": 0}

    prod_ids = [p.id for p in products]
    prod_codes = [p.product_code for p in products]
    brand_codes = list({p.brand_code for p in products})
    cat_codes = list({p.category_code for p in products})

    brands_by_code = {
        b.brand_code: b
        for b in (await db.scalars(select(Brand).where(Brand.brand_code.in_(brand_codes)))).all()
    }
    cats_by_code = {
        c.category_code: c
        for c in (
            await db.scalars(select(Category).where(Category.category_code.in_(cat_codes)))
        ).all()
    }
    images = (
        await db.scalars(
            select(ProductImage)
            .where(ProductImage.product_id.in_(prod_ids))
            .order_by(ProductImage.sort_order)
        )
    ).all()
    images_by_prod: dict[Any, list[ProductImage]] = defaultdict(list)
    for img in images:
        images_by_prod[img.product_id].append(img)

    skus = (
        await db.scalars(
            select(Sku)
            .where(Sku.product_id.in_(prod_ids), Sku.active.is_(True))
            .order_by(Sku.sku_code)
        )
    ).all()
    skus_by_prod: dict[Any, list[Sku]] = defaultdict(list)
    for s in skus:
        skus_by_prod[s.product_id].append(s)

    sku_ids = [s.id for s in skus]
    prices = (
        (
            await db.scalars(
                select(Price).where(
                    Price.sku_id.in_(sku_ids),
                    Price.city_code == city_code,
                    Price.effective_from <= now,
                    (Price.effective_to.is_(None) | (Price.effective_to > now)),
                )
            )
        ).all()
        if sku_ids
        else []
    )
    price_by_sku = {pr.sku_id: pr for pr in prices}

    stock_rows = (
        (
            await db.scalars(
                select(StockLevel).where(
                    StockLevel.sku_id.in_(sku_ids),
                    StockLevel.warehouse_code == warehouse_code,
                )
            )
        ).all()
        if sku_ids
        else []
    )
    avail_by_sku = {
        st.sku_id: max(0, st.on_hand - st.reserved - st.picked - st.packed - st.damaged)
        for st in stock_rows
    }

    offers = (
        await db.scalars(
            select(Offer).where(
                Offer.product_code.in_(prod_codes),
                Offer.active.is_(True),
                Offer.starts_at <= now,
                Offer.ends_at > now,
            )
        )
    ).all()

    items: list[dict[str, Any]] = []
    for p in products:
        p_skus = skus_by_prod.get(p.id, [])
        if not p_skus:
            continue
        default_sku = p_skus[0]
        pr_row = price_by_sku.get(default_sku.id)
        if pr_row is None:
            continue

        price_res = compute_sku_price(
            p, default_sku, pr_row, list(offers), city_code=city_code, is_member=is_member, at=now
        )
        if min_price_paise is not None and price_res.final_price_paise < min_price_paise:
            continue
        if max_price_paise is not None and price_res.final_price_paise > max_price_paise:
            continue

        max_avail = max((avail_by_sku.get(s.id, 0) for s in p_skus), default=0)
        if in_stock is True and max_avail <= 0:
            continue

        b_obj = brands_by_code.get(p.brand_code)
        c_obj = cats_by_code.get(p.category_code)
        p_imgs = images_by_prod.get(p.id, [])

        items.append(
            {
                "productCode": p.product_code,
                "slug": p.slug,
                "name": p.name,
                "department": p.department,
                "categoryCode": p.category_code,
                "categoryName": c_obj.name if c_obj else p.category_code,
                "brandCode": p.brand_code,
                "brandName": b_obj.name if b_obj else p.brand_code,
                "unit": p.unit,
                "codAllowed": p.cod_allowed,
                "subscribable": p.subscribable,
                "handling": p.handling,
                "tags": p.tags,
                "attrs": p.attrs_json,
                "primaryImage": p_imgs[0].src if p_imgs else None,
                "availability": _stock_badge(max_avail),
                "defaultSkuCode": default_sku.sku_code,
                "priceInfo": {
                    "mrpPaise": price_res.mrp_paise,
                    "pricePaise": price_res.price_paise,
                    "finalPricePaise": price_res.final_price_paise,
                    "memberPricePaise": price_res.member_price_paise,
                    "discountPct": price_res.discount_pct,
                    "savingPaise": price_res.saving_paise,
                    "perKg": price_res.per_kg,
                    "offerCode": price_res.winning_offer.offer_code
                    if price_res.winning_offer
                    else None,
                    "offerLabel": price_res.winning_offer.label
                    if price_res.winning_offer
                    else None,
                },
                "accessoryType": p.accessory_type,
                "_createdAt": p.created_at,
                "_pid": p.id,
                "_sid": default_sku.id,
            }
        )

    fit_hidden = 0
    fit_code = fits_device or device
    if fit_code:
        fit = await listing_compat(db, [(i["_pid"], i["_sid"]) for i in items], fit_code)
        for i in items:
            if i["_pid"] in fit:
                i["compat"] = fit[i["_pid"]]
        if fits_device:
            kept = [i for i in items if i.get("compat") == "compatible"]
            fit_hidden = sum(1 for i in items if i.get("compat") in ("unknown", "not_compatible"))
            items = kept

    if sort == "price_asc":
        items.sort(key=lambda x: x["priceInfo"]["finalPricePaise"])
    elif sort == "price_desc":
        items.sort(key=lambda x: x["priceInfo"]["finalPricePaise"], reverse=True)
    elif sort == "newest":
        items.sort(key=lambda x: x["_createdAt"], reverse=True)
    elif sort == "popularity":
        items.sort(key=lambda x: x["priceInfo"]["discountPct"], reverse=True)

    total = len(items)
    sliced = items[offset : offset + limit]
    for it in sliced:
        it.pop("_createdAt", None)
        it.pop("_pid", None)
        it.pop("_sid", None)
    next_cursor = str(offset + limit) if offset + limit < total else None
    out: dict[str, Any] = {"items": sliced, "nextCursor": next_cursor, "total": total}
    if fits_device:
        out["fitHidden"] = fit_hidden
    return out


async def get_public_product_by_slug(
    db: AsyncSession,
    *,
    slug: str,
    city_code: str = "cbe",
    warehouse_code: str = "wh-cbe-01",
    is_member: bool = False,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    product = await db.scalar(
        select(Product).where(
            Product.slug == slug,
            Product.active.is_(True),
            Product.status == "active",
        )
    )
    if product is None:
        raise AppError(code="NOT_FOUND", message="Product not found", http_status=404)

    brand = await db.scalar(select(Brand).where(Brand.brand_code == product.brand_code))
    category = await db.scalar(
        select(Category).where(Category.category_code == product.category_code)
    )
    policy = await db.scalar(
        select(ReturnPolicy).where(ReturnPolicy.policy_code == product.return_policy_code)
    )
    tax = await db.scalar(select(TaxRate).where(TaxRate.hsn_code == product.hsn_code))
    images = (
        await db.scalars(
            select(ProductImage)
            .where(ProductImage.product_id == product.id)
            .order_by(ProductImage.sort_order)
        )
    ).all()
    skus = (
        await db.scalars(
            select(Sku)
            .where(Sku.product_id == product.id, Sku.active.is_(True))
            .order_by(Sku.sku_code)
        )
    ).all()
    sku_ids = [s.id for s in skus]
    prices = (
        (
            await db.scalars(
                select(Price).where(
                    Price.sku_id.in_(sku_ids),
                    Price.city_code == city_code,
                    Price.effective_from <= now,
                    (Price.effective_to.is_(None) | (Price.effective_to > now)),
                )
            )
        ).all()
        if sku_ids
        else []
    )
    price_by_sku = {pr.sku_id: pr for pr in prices}
    stock_rows = (
        (
            await db.scalars(
                select(StockLevel).where(
                    StockLevel.sku_id.in_(sku_ids),
                    StockLevel.warehouse_code == warehouse_code,
                )
            )
        ).all()
        if sku_ids
        else []
    )
    avail_by_sku = {
        st.sku_id: max(0, st.on_hand - st.reserved - st.picked - st.packed - st.damaged)
        for st in stock_rows
    }
    offers = (
        await db.scalars(
            select(Offer).where(
                Offer.product_code == product.product_code,
                Offer.active.is_(True),
                Offer.starts_at <= now,
                Offer.ends_at > now,
            )
        )
    ).all()

    sku_list: list[dict[str, Any]] = []
    for s in skus:
        pr = price_by_sku.get(s.id)
        price_res = (
            compute_sku_price(
                product, s, pr, list(offers), city_code=city_code, is_member=is_member, at=now
            )
            if pr
            else None
        )
        sku_list.append(
            {
                "skuCode": s.sku_code,
                "variantKey": s.variant_key,
                "skuName": s.sku_name,
                "barcode": s.barcode,
                "soldByWeight": s.sold_by_weight,
                "estimatedWeightGrams": s.estimated_weight_grams,
                "serialTracked": s.serial_tracked,
                "attrs": s.attrs_json,
                "availability": _stock_badge(avail_by_sku.get(s.id, 0)),
                "priceInfo": {
                    "mrpPaise": price_res.mrp_paise,
                    "pricePaise": price_res.price_paise,
                    "finalPricePaise": price_res.final_price_paise,
                    "memberPricePaise": price_res.member_price_paise,
                    "discountPct": price_res.discount_pct,
                    "savingPaise": price_res.saving_paise,
                    "perKg": price_res.per_kg,
                    "offerCode": price_res.winning_offer.offer_code
                    if price_res.winning_offer
                    else None,
                }
                if price_res
                else None,
            }
        )

    beauty_bundle: dict[str, Any] | None = None
    if product.department == "beauty":
        from app.services.beauty_real_service import build_product_beauty_bundle

        beauty_bundle = await build_product_beauty_bundle(
            db, product=product, skus=list(skus), warehouse_code=warehouse_code
        )
        for sku_item in sku_list:
            bs = beauty_bundle["beautySkus"].get(sku_item["skuCode"])
            if bs is not None:
                sku_item["beautySku"] = bs

    out = {
        "productCode": product.product_code,
        "slug": product.slug,
        "name": product.name,
        "department": product.department,
        "categoryCode": product.category_code,
        "categoryName": category.name if category else product.category_code,
        "brandCode": product.brand_code,
        "brandName": brand.name if brand else product.brand_code,
        "description": product.description,
        "highlights": product.highlights,
        "unit": product.unit,
        "gstRatePct": product.gst_rate_pct,
        "hsnCode": product.hsn_code,
        "taxRate": {
            "hsnCode": tax.hsn_code,
            "gstRatePct": tax.gst_rate_pct,
            "cgstPct": float(tax.cgst_pct),
            "sgstPct": float(tax.sgst_pct),
            "igstPct": float(tax.igst_pct),
        }
        if tax
        else None,
        "returnPolicy": {
            "policyCode": policy.policy_code,
            "label": policy.label,
            "windowDays": policy.window_days,
            "windowHours": policy.window_hours,
            "conditions": policy.conditions,
        }
        if policy
        else None,
        "returnRule": await product_return_rule(db, product.return_policy_code),
        "accessoryType": product.accessory_type,
        "handling": product.handling,
        "codAllowed": product.cod_allowed,
        "subscribable": product.subscribable,
        "maxQtyPerOrder": product.max_qty_per_order,
        "tags": product.tags,
        "attrs": product.attrs_json,
        "images": [
            {
                "src": img.src,
                "alt": img.alt,
                "sortOrder": img.sort_order,
                "isPrimary": img.is_primary,
            }
            for img in images
        ],
        "skus": sku_list,
    }
    if beauty_bundle is not None:
        out["beauty"] = beauty_bundle["beauty"]
        out["trust"] = beauty_bundle["trust"]
        out["batchInfo"] = beauty_bundle["batchInfo"]
        out["tryOnAvailable"] = beauty_bundle["tryOnAvailable"]
        tryon_map = beauty_bundle.get("tryOnBySku") or {}
        for sk in sku_list:
            if sk["skuCode"] in tryon_map:
                sk["tryOn"] = tryon_map[sk["skuCode"]]
    if skus:
        from app.services.expiry_service import build_freshness_info, requires_expiry

        if requires_expiry(product) or product.department == "food":
            out["freshnessInfo"] = await build_freshness_info(
                db, sku=skus[0], prod=product, warehouse_code=warehouse_code
            )
    return out


async def list_categories_tree(
    db: AsyncSession, *, department: str | None = None
) -> dict[str, list[dict[str, Any]]]:
    stmt = select(Category).order_by(Category.department, Category.sort_order, Category.name)
    if department:
        stmt = stmt.where(Category.department == department)
    rows = (await db.scalars(stmt)).all()
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for c in rows:
        grouped[c.department].append(
            {
                "categoryCode": c.category_code,
                "parentCode": c.parent_code,
                "name": c.name,
                "slug": c.slug,
                "returnPolicyCode": c.return_policy_code,
                "sortOrder": c.sort_order,
                "icon": c.icon,
            }
        )
    return dict(grouped)


async def list_brands(db: AsyncSession, *, department: str | None = None) -> list[dict[str, Any]]:
    rows = (await db.scalars(select(Brand).order_by(Brand.name))).all()
    out: list[dict[str, Any]] = []
    for b in rows:
        if department and department not in (b.departments or []):
            continue
        out.append(
            {
                "brandCode": b.brand_code,
                "name": b.name,
                "departments": b.departments,
                "authorisedSource": b.authorised_source,
            }
        )
    return out


async def list_active_offers(
    db: AsyncSession,
    *,
    city_code: str | None = None,
    at: datetime | None = None,
) -> list[dict[str, Any]]:
    now = at or datetime.now(UTC)
    rows = (
        await db.scalars(
            select(Offer)
            .where(Offer.active.is_(True), Offer.starts_at <= now, Offer.ends_at > now)
            .order_by(Offer.ends_at)
        )
    ).all()
    out: list[dict[str, Any]] = []
    for o in rows:
        if city_code and o.city_codes and city_code not in o.city_codes:
            continue
        out.append(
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
                "remainingSeconds": max(0, int((o.ends_at - now).total_seconds())),
                "stackable": o.stackable,
            }
        )
    return out


async def create_product(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    body: ProductCreateRequest,
) -> dict[str, Any]:
    if await db.scalar(
        select(Product).where(
            or_(Product.product_code == body.productCode, Product.slug == body.slug)
        )
    ):
        raise AppError(
            code="CONFLICT",
            message="Product code or slug already exists",
            http_status=409,
        )

    now = datetime.now(UTC)
    prod = Product(
        product_code=body.productCode,
        slug=body.slug,
        name=body.name,
        department=body.department,
        category_code=body.categoryCode,
        brand_code=body.brandCode,
        return_policy_code=body.returnPolicyCode,
        hsn_code=body.hsnCode,
        description=body.description,
        highlights=body.highlights,
        unit=body.unit,
        gst_rate_pct=body.gstRatePct,
        handling=body.handling,
        cod_allowed=body.codAllowed,
        max_qty_per_order=body.maxQtyPerOrder,
        tags=body.tags,
        attrs_json=body.attrs,
        status=body.status,
        active=(body.status == "active"),
    )
    db.add(prod)
    await db.flush()

    for img in body.images:
        db.add(
            ProductImage(
                product_id=prod.id,
                src=img.src,
                alt=img.alt,
                sort_order=img.sortOrder,
                is_primary=img.isPrimary,
            )
        )

    for s_in in body.skus:
        await _create_sku_row(db, prod, s_in, now)

    await _emit_audit(
        db,
        actor=actor,
        action="catalogue.product_created",
        entity="product",
        entity_code=prod.product_code,
        after_state={"slug": prod.slug, "status": prod.status, "skus": len(body.skus)},
        reason=body.reason,
    )
    await db.commit()
    return {"productCode": prod.product_code, "slug": prod.slug, "status": prod.status}


async def _create_sku_row(
    db: AsyncSession, prod: Product, s_in: SkuCreateInput, now: datetime
) -> Sku:
    if s_in.memberPricePaise is not None and s_in.memberPricePaise > s_in.pricePaise:
        raise AppError(
            code="VALIDATION_ERROR",
            message="memberPricePaise cannot exceed pricePaise",
            http_status=422,
        )
    if s_in.mrpPaise < s_in.pricePaise:
        raise AppError(
            code="VALIDATION_ERROR",
            message="mrpPaise must be greater than or equal to pricePaise",
            http_status=422,
        )
    dup = await db.scalar(
        select(Sku).where(or_(Sku.sku_code == s_in.skuCode, Sku.barcode == s_in.barcode))
    )
    if dup is not None:
        raise AppError(
            code="CONFLICT",
            message=f"SKU code '{s_in.skuCode}' or barcode '{s_in.barcode}' already exists",
            http_status=409,
        )

    sku = Sku(
        sku_code=s_in.skuCode,
        sku_key=f"{prod.product_code}:{s_in.variantKey}",
        product_id=prod.id,
        variant_key=s_in.variantKey,
        sku_name=s_in.skuName,
        barcode=s_in.barcode,
        sold_by_weight=s_in.soldByWeight,
        estimated_weight_grams=s_in.estimatedWeightGrams,
        serial_tracked=s_in.serialTracked,
        attrs_json=s_in.attrs,
        active=True,
    )
    db.add(sku)
    await db.flush()
    db.add(
        Price(
            sku_id=sku.id,
            city_code=s_in.cityCode,
            price_paise=s_in.pricePaise,
            mrp_paise=s_in.mrpPaise,
            member_price_paise=s_in.memberPricePaise,
            effective_from=now,
        )
    )
    return sku


async def update_product(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    product_code: str,
    body: ProductUpdateRequest,
) -> dict[str, Any]:
    prod = await db.scalar(select(Product).where(Product.product_code == product_code))
    if prod is None:
        raise AppError(code="NOT_FOUND", message="Product not found", http_status=404)

    before = {"name": prod.name, "status": prod.status, "active": prod.active}
    if body.name is not None:
        prod.name = body.name
    if body.categoryCode is not None:
        prod.category_code = body.categoryCode
    if body.brandCode is not None:
        prod.brand_code = body.brandCode
    if body.returnPolicyCode is not None:
        prod.return_policy_code = body.returnPolicyCode
    if body.hsnCode is not None:
        prod.hsn_code = body.hsnCode
    if body.description is not None:
        prod.description = body.description
    if body.highlights is not None:
        prod.highlights = body.highlights
    if body.unit is not None:
        prod.unit = body.unit
    if body.gstRatePct is not None:
        prod.gst_rate_pct = body.gstRatePct
    if body.handling is not None:
        prod.handling = body.handling
    if body.codAllowed is not None:
        prod.cod_allowed = body.codAllowed
    if body.subscribable is not None:
        prod.subscribable = body.subscribable
    if body.maxQtyPerOrder is not None:
        prod.max_qty_per_order = body.maxQtyPerOrder
    if body.tags is not None:
        prod.tags = body.tags
    if body.attrs is not None:
        prod.attrs_json = body.attrs
    if body.status is not None:
        prod.status = body.status
        prod.active = body.status == "active"

    if body.images is not None:
        await db.execute(delete(ProductImage).where(ProductImage.product_id == prod.id))
        for img in body.images:
            db.add(
                ProductImage(
                    product_id=prod.id,
                    src=img.src,
                    alt=img.alt,
                    sort_order=img.sortOrder,
                    is_primary=img.isPrimary,
                )
            )

    await _emit_audit(
        db,
        actor=actor,
        action="catalogue.product_updated",
        entity="product",
        entity_code=prod.product_code,
        before_state=before,
        after_state={"name": prod.name, "status": prod.status, "active": prod.active},
        reason=body.reason,
    )
    await db.commit()
    return {"productCode": prod.product_code, "status": prod.status, "active": prod.active}


async def add_sku_to_product(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    product_code: str,
    body: SkuCreateInput,
) -> dict[str, Any]:
    prod = await db.scalar(select(Product).where(Product.product_code == product_code))
    if prod is None:
        raise AppError(code="NOT_FOUND", message="Product not found", http_status=404)
    sku = await _create_sku_row(db, prod, body, datetime.now(UTC))
    await _emit_audit(
        db,
        actor=actor,
        action="catalogue.sku_created",
        entity="sku",
        entity_code=sku.sku_code,
        after_state={"productCode": prod.product_code, "barcode": sku.barcode},
        reason="Added SKU to product",
    )
    await db.commit()
    return {"skuCode": sku.sku_code, "barcode": sku.barcode}


async def create_category(
    db: AsyncSession, *, actor: PermissionActor, body: CategoryCreateRequest
) -> dict[str, Any]:
    if await db.scalar(
        select(Category).where(
            or_(Category.category_code == body.categoryCode, Category.slug == body.slug)
        )
    ):
        raise AppError(code="CONFLICT", message="Category already exists", http_status=409)
    cat = Category(
        category_code=body.categoryCode,
        department=body.department,
        parent_code=body.parentCode,
        name=body.name,
        slug=body.slug,
        return_policy_code=body.returnPolicyCode,
        sort_order=body.sortOrder,
        icon=body.icon,
    )
    db.add(cat)
    await _emit_audit(
        db,
        actor=actor,
        action="catalogue.category_created",
        entity="category",
        entity_code=cat.category_code,
        after_state={"name": cat.name, "department": cat.department},
        reason="Created category",
    )
    await db.commit()
    return {"categoryCode": cat.category_code, "slug": cat.slug}


async def create_brand(
    db: AsyncSession, *, actor: PermissionActor, body: BrandCreateRequest
) -> dict[str, Any]:
    if await db.scalar(select(Brand).where(Brand.brand_code == body.brandCode)):
        raise AppError(code="CONFLICT", message="Brand already exists", http_status=409)
    brand = Brand(
        brand_code=body.brandCode,
        name=body.name,
        departments=list(body.departments),
        authorised_source=body.authorisedSource,
    )
    db.add(brand)
    await _emit_audit(
        db,
        actor=actor,
        action="catalogue.brand_created",
        entity="brand",
        entity_code=brand.brand_code,
        after_state={"name": brand.name},
        reason="Created brand",
    )
    await db.commit()
    return {"brandCode": brand.brand_code, "name": brand.name}


async def update_sku_price(
    db: AsyncSession,
    redis: Redis | None,
    *,
    actor: PermissionActor,
    sku_code: str,
    body: PriceUpdateRequest,
) -> dict[str, Any]:
    if body.memberPricePaise is not None and body.memberPricePaise > body.pricePaise:
        raise AppError(
            code="VALIDATION_ERROR",
            message="memberPricePaise cannot exceed pricePaise",
            http_status=422,
        )
    if body.mrpPaise < body.pricePaise:
        raise AppError(
            code="VALIDATION_ERROR",
            message="mrpPaise must be greater than or equal to pricePaise",
            http_status=422,
        )

    sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
    if sku is None:
        raise AppError(code="NOT_FOUND", message="SKU not found", http_status=404)

    now = datetime.now(UTC)
    current = await db.scalar(
        select(Price)
        .where(
            Price.sku_id == sku.id,
            Price.city_code == body.cityCode,
            Price.effective_to.is_(None),
        )
        .order_by(Price.effective_from.desc())
        .limit(1)
    )

    settings_map = await get_effective_settings(db, redis)
    pr_rules = settings_map["pricingRules"]
    if current is not None and current.price_paise > 0 and pr_rules.get("priceApprovalEnabled"):
        pct_change = abs(body.pricePaise - current.price_paise) * 100 / current.price_paise
        threshold_pct = float(pr_rules.get("priceChangeApprovalThresholdPct", 30))
        if pct_change > threshold_pct:
            from uuid import uuid4

            req_code = await next_business_code(db, "APR")
            req = PriceApprovalRequest(
                request_code=req_code,
                sku_id=sku.id,
                sku_code=sku.sku_code,
                city_code=body.cityCode,
                current_price_paise=current.price_paise,
                requested_price_paise=body.pricePaise,
                requested_mrp_paise=body.mrpPaise,
                requested_member_price_paise=body.memberPricePaise,
                pct_change=round(pct_change, 2),
                reason=body.reason or "Large price change",
                status="pending",
                requested_by=actor.employee_id,
            )
            db.add(req)
            await _emit_audit(
                db,
                actor=actor,
                action="catalogue.price_approval_required",
                entity="sku",
                entity_code=sku.sku_code,
                before_state={"pricePaise": current.price_paise},
                after_state={
                    "requestCode": req_code,
                    "requestedPricePaise": body.pricePaise,
                    "pctChange": round(pct_change, 2),
                },
                reason=body.reason,
            )
            await enqueue_event(
                db,
                event_type="catalogue.price_approval_requested",
                recipient_type="role",
                target_role="super_admin",
                link="/admin/approvals",
                data={
                    "message": (
                        f"Price approval {req_code} requested for {sku.sku_code} "
                        f"({round(pct_change, 1)}% change)."
                    ),
                    "requestCode": req_code,
                },
                channels=("in_app",),
                dedupe_key=f"price-req:{req_code}:{uuid4().hex}",
                source="real",
            )
            await db.commit()
            return {
                "status": "approval_required",
                "requestCode": req_code,
                "skuCode": sku.sku_code,
                "pctChange": round(pct_change, 2),
                "thresholdPct": threshold_pct,
            }

    before_state = (
        {
            "pricePaise": current.price_paise,
            "mrpPaise": current.mrp_paise,
            "memberPricePaise": current.member_price_paise,
        }
        if current
        else None
    )
    if current is not None:
        current.effective_to = now

    db.add(
        Price(
            sku_id=sku.id,
            city_code=body.cityCode,
            price_paise=body.pricePaise,
            mrp_paise=body.mrpPaise,
            member_price_paise=body.memberPricePaise,
            effective_from=now,
        )
    )
    await _emit_audit(
        db,
        actor=actor,
        action="catalogue.price_updated",
        entity="sku",
        entity_code=sku.sku_code,
        before_state=before_state,
        after_state={
            "pricePaise": body.pricePaise,
            "mrpPaise": body.mrpPaise,
            "memberPricePaise": body.memberPricePaise,
        },
        reason=body.reason,
    )
    await db.commit()
    return {"status": "applied", "skuCode": sku.sku_code, "pricePaise": body.pricePaise}


async def create_offer(
    db: AsyncSession, *, actor: PermissionActor, body: OfferCreateRequest
) -> dict[str, Any]:
    if body.endsAt <= body.startsAt:
        raise AppError(
            code="VALIDATION_ERROR",
            message="endsAt must be after startsAt",
            http_status=422,
        )
    if await db.scalar(select(Offer).where(Offer.offer_code == body.offerCode)):
        raise AppError(code="CONFLICT", message="Offer code already exists", http_status=409)

    prod = await db.scalar(select(Product).where(Product.product_code == body.productCode))
    if prod is None:
        raise AppError(code="NOT_FOUND", message="Product not found", http_status=404)

    starts_utc = _to_utc(body.startsAt)
    ends_utc = _to_utc(body.endsAt)
    existing = (
        await db.scalars(
            select(Offer).where(
                Offer.product_code == body.productCode,
                Offer.active.is_(True),
                Offer.starts_at < ends_utc,
                Offer.ends_at > starts_utc,
            )
        )
    ).all()

    offer = Offer(
        offer_code=body.offerCode,
        product_code=body.productCode,
        city_codes=body.cityCodes,
        offer_type=body.offerType,
        label=body.label,
        discount_pct=body.discountPct,
        member_extra_pct=body.memberExtraPct,
        starts_at=starts_utc,
        ends_at=ends_utc,
        stock_limit=body.stockLimit if body.stockLimit is not None else body.dealStockCap,
        deal_stock_cap=body.dealStockCap if body.dealStockCap is not None else body.stockLimit,
        per_customer_limit=body.perCustomerLimit if body.perCustomerLimit is not None else 2,
        stackable=body.stackable,
        active=body.active,
    )
    db.add(offer)

    conflicts: list[dict[str, Any]] = []
    for ex in existing:
        if body.cityCodes and ex.city_codes and not (set(body.cityCodes) & set(ex.city_codes)):
            continue
        winner = offer.offer_code if offer.discount_pct >= ex.discount_pct else ex.offer_code
        conflicts.append(
            {
                "existingOfferCode": ex.offer_code,
                "existingDiscountPct": ex.discount_pct,
                "newDiscountPct": offer.discount_pct,
                "winnerOfferCode": winner,
            }
        )

    await _emit_audit(
        db,
        actor=actor,
        action="catalogue.offer_created",
        entity="offer",
        entity_code=offer.offer_code,
        after_state={"productCode": offer.product_code, "discountPct": offer.discount_pct},
        reason=body.reason,
    )
    await db.commit()
    return {"offerCode": offer.offer_code, "conflicts": conflicts}


async def update_offer(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    offer_code: str,
    body: OfferUpdateRequest,
) -> dict[str, Any]:
    offer = await db.scalar(select(Offer).where(Offer.offer_code == offer_code))
    if offer is None:
        raise AppError(code="NOT_FOUND", message="Offer not found", http_status=404)

    before = {"active": offer.active, "discountPct": offer.discount_pct}
    if body.label is not None:
        offer.label = body.label
    if body.discountPct is not None:
        offer.discount_pct = body.discountPct
    if body.dealStockCap is not None:
        offer.deal_stock_cap = body.dealStockCap
        offer.stock_limit = body.dealStockCap
    if body.perCustomerLimit is not None:
        offer.per_customer_limit = body.perCustomerLimit
    if body.memberExtraPct is not None:
        offer.member_extra_pct = body.memberExtraPct
    if body.startsAt is not None:
        offer.starts_at = _to_utc(body.startsAt)
    if body.endsAt is not None:
        offer.ends_at = _to_utc(body.endsAt)
    if body.stackable is not None:
        offer.stackable = body.stackable
    if body.active is not None:
        offer.active = body.active

    await _emit_audit(
        db,
        actor=actor,
        action="catalogue.offer_updated",
        entity="offer",
        entity_code=offer.offer_code,
        before_state=before,
        after_state={"active": offer.active, "discountPct": offer.discount_pct},
        reason=body.reason,
    )
    await db.commit()
    return {"offerCode": offer.offer_code, "active": offer.active}


# ── Admin read models (every status, not only live products) ──


async def _current_prices(db: AsyncSession, sku_ids: list[Any], city_code: str) -> dict[Any, Price]:
    if not sku_ids:
        return {}
    rows = (
        await db.scalars(
            select(Price).where(
                Price.sku_id.in_(sku_ids),
                Price.city_code == city_code,
                Price.effective_to.is_(None),
            )
        )
    ).all()
    return {p.sku_id: p for p in rows}


async def _available_by_sku(db: AsyncSession, sku_ids: list[Any]) -> dict[Any, int]:
    if not sku_ids:
        return {}
    rows = (await db.scalars(select(StockLevel).where(StockLevel.sku_id.in_(sku_ids)))).all()
    out: dict[Any, int] = defaultdict(int)
    for st in rows:
        out[st.sku_id] += max(0, st.on_hand - st.reserved - st.picked - st.packed - st.damaged)
    return dict(out)


def _admin_sku_view(sku: Sku, price: Price | None, available: int) -> dict[str, Any]:
    return {
        "skuCode": sku.sku_code,
        "variantKey": sku.variant_key,
        "skuName": sku.sku_name,
        "barcode": sku.barcode,
        "soldByWeight": sku.sold_by_weight,
        "active": sku.active,
        "pricePaise": price.price_paise if price else None,
        "mrpPaise": price.mrp_paise if price else None,
        "memberPricePaise": price.member_price_paise if price else None,
        "available": available,
    }


async def admin_list_products(
    db: AsyncSession,
    *,
    q: str | None = None,
    status: str | None = None,
    city_code: str = "cbe",
) -> dict[str, Any]:
    stmt = select(Product).order_by(Product.created_at.desc(), Product.product_code.asc())
    if status:
        stmt = stmt.where(Product.status == status)
    if q:
        pat = f"%{q.strip()}%"
        stmt = stmt.where(or_(Product.name.ilike(pat), Product.product_code.ilike(pat)))
    products = list((await db.scalars(stmt)).all())
    if not products:
        return {"items": [], "total": 0}
    skus = list(
        (await db.scalars(select(Sku).where(Sku.product_id.in_([p.id for p in products])))).all()
    )
    prices = await _current_prices(db, [s.id for s in skus], city_code)
    avail = await _available_by_sku(db, [s.id for s in skus])
    images = (
        await db.scalars(
            select(ProductImage)
            .where(ProductImage.product_id.in_([p.id for p in products]))
            .order_by(ProductImage.is_primary.desc(), ProductImage.sort_order.asc())
        )
    ).all()
    first_image: dict[Any, str] = {}
    for im in images:
        first_image.setdefault(im.product_id, im.src)
    by_product: dict[Any, list[Sku]] = defaultdict(list)
    for s in skus:
        by_product[s.product_id].append(s)

    items = []
    for p in products:
        views = [
            _admin_sku_view(s, prices.get(s.id), avail.get(s.id, 0))
            for s in sorted(by_product[p.id], key=lambda x: x.sku_code)
        ]
        items.append(
            {
                "productCode": p.product_code,
                "slug": p.slug,
                "name": p.name,
                "department": p.department,
                "categoryCode": p.category_code,
                "brandCode": p.brand_code,
                "unit": p.unit,
                "status": p.status,
                "primaryImage": first_image.get(p.id),
                "skus": views,
                "available": sum(v["available"] for v in views),
            }
        )
    return {"items": items, "total": len(items)}


async def admin_product_detail(
    db: AsyncSession, *, product_code: str, city_code: str = "cbe"
) -> dict[str, Any]:
    p = await db.scalar(select(Product).where(Product.product_code == product_code))
    if p is None:
        raise AppError(code="NOT_FOUND", message="Product not found", http_status=404)
    skus = list((await db.scalars(select(Sku).where(Sku.product_id == p.id))).all())
    prices = await _current_prices(db, [s.id for s in skus], city_code)
    avail = await _available_by_sku(db, [s.id for s in skus])
    images = (
        await db.scalars(
            select(ProductImage)
            .where(ProductImage.product_id == p.id)
            .order_by(ProductImage.is_primary.desc(), ProductImage.sort_order.asc())
        )
    ).all()
    return {
        "productCode": p.product_code,
        "slug": p.slug,
        "name": p.name,
        "department": p.department,
        "categoryCode": p.category_code,
        "brandCode": p.brand_code,
        "returnPolicyCode": p.return_policy_code,
        "hsnCode": p.hsn_code,
        "gstRatePct": p.gst_rate_pct,
        "description": p.description,
        "highlights": list(p.highlights or []),
        "unit": p.unit,
        "handling": list(p.handling or []),
        "codAllowed": p.cod_allowed,
        "maxQtyPerOrder": p.max_qty_per_order,
        "tags": list(p.tags or []),
        "status": p.status,
        "images": [{"src": i.src, "alt": i.alt, "isPrimary": i.is_primary} for i in images],
        "skus": [
            _admin_sku_view(s, prices.get(s.id), avail.get(s.id, 0))
            for s in sorted(skus, key=lambda x: x.sku_code)
        ],
    }


async def sku_price_history(
    db: AsyncSession, *, sku_code: str, city_code: str = "cbe"
) -> dict[str, Any]:
    sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
    if sku is None:
        raise AppError(code="NOT_FOUND", message="SKU not found", http_status=404)
    rows = (
        await db.scalars(
            select(Price)
            .where(Price.sku_id == sku.id, Price.city_code == city_code)
            .order_by(Price.effective_from.desc())
        )
    ).all()
    return {
        "skuCode": sku.sku_code,
        "items": [
            {
                "pricePaise": r.price_paise,
                "mrpPaise": r.mrp_paise,
                "memberPricePaise": r.member_price_paise,
                "effectiveFrom": r.effective_from.isoformat(),
                "effectiveTo": r.effective_to.isoformat() if r.effective_to else None,
            }
            for r in rows
        ],
    }


async def admin_return_policies(db: AsyncSession) -> dict[str, Any]:
    rows = (await db.scalars(select(ReturnPolicy).order_by(ReturnPolicy.policy_code))).all()
    return {
        "items": [
            {
                "policyCode": r.policy_code,
                "label": r.label,
                "windowDays": r.window_days,
                "policyType": r.policy_type,
            }
            for r in rows
        ]
    }


async def list_price_approvals(
    db: AsyncSession, *, status_filter: str | None = None
) -> dict[str, Any]:
    stmt = (
        select(PriceApprovalRequest, Sku.sku_name, Product.name, Product.product_code)
        .join(Sku, Sku.id == PriceApprovalRequest.sku_id)
        .join(Product, Product.id == Sku.product_id)
        .order_by(PriceApprovalRequest.created_at.desc())
    )
    if status_filter:
        stmt = stmt.where(PriceApprovalRequest.status == status_filter)
    rows = (await db.execute(stmt)).all()
    return {
        "items": [
            {
                "requestCode": r.request_code,
                "skuCode": r.sku_code,
                "skuName": sku_name,
                "productCode": product_code,
                "productName": product_name,
                "cityCode": r.city_code,
                "currentPricePaise": r.current_price_paise,
                "requestedPricePaise": r.requested_price_paise,
                "requestedMrpPaise": r.requested_mrp_paise,
                "requestedMemberPricePaise": r.requested_member_price_paise,
                "pctChange": float(r.pct_change),
                "reason": r.reason,
                "status": r.status,
                "requestedBy": r.requested_by,
                "decidedBy": r.decided_by,
                "decidedAt": r.decided_at.isoformat() if r.decided_at else None,
                "decisionNote": r.decision_note,
                "createdAt": r.created_at.isoformat(),
            }
            for r, sku_name, product_name, product_code in rows
        ]
    }


async def decide_price_approval(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    request_code: str,
    decision: str,
    note: str | None = None,
) -> dict[str, Any]:
    from uuid import uuid4

    req = await db.scalar(
        select(PriceApprovalRequest)
        .where(PriceApprovalRequest.request_code == request_code)
        .with_for_update()
    )
    if req is None:
        raise AppError(
            code="NOT_FOUND", message="Price approval request not found", http_status=404
        )
    if req.status != "pending":
        raise AppError(
            code="INVALID_STATE",
            message=f"Price approval request is already {req.status}",
            http_status=409,
        )
    if req.requested_by == actor.employee_id:
        raise AppError(
            code="SELF_APPROVAL_FORBIDDEN",
            message="Requester cannot approve or reject their own price change",
            http_status=403,
        )

    now = datetime.now(UTC)
    req.status = "approved" if decision == "approve" else "rejected"
    req.decided_by = actor.employee_id
    req.decided_at = now
    req.decision_note = note

    if decision == "approve":
        current = await db.scalar(
            select(Price)
            .where(
                Price.sku_id == req.sku_id,
                Price.city_code == req.city_code,
                Price.effective_to.is_(None),
            )
            .order_by(Price.effective_from.desc())
            .limit(1)
        )
        if current is not None:
            current.effective_to = now
        mrp = (
            req.requested_mrp_paise
            if req.requested_mrp_paise is not None
            else (current.mrp_paise if current else req.requested_price_paise)
        )
        if mrp < req.requested_price_paise:
            mrp = req.requested_price_paise
        db.add(
            Price(
                sku_id=req.sku_id,
                city_code=req.city_code,
                price_paise=req.requested_price_paise,
                mrp_paise=mrp,
                member_price_paise=req.requested_member_price_paise,
                effective_from=now,
                effective_to=None,
            )
        )
    del redis

    await _emit_audit(
        db,
        actor=actor,
        action=f"catalogue.price_approval.{req.status}",
        entity="price_approval_request",
        entity_code=req.request_code,
        before_state={"status": "pending", "pricePaise": req.current_price_paise},
        after_state={"status": req.status, "pricePaise": req.requested_price_paise},
        reason=note or req.reason,
    )
    await enqueue_event(
        db,
        event_type=f"catalogue.price_approval.{req.status}",
        recipient_type="staff",
        recipient_id=req.requested_by,
        link="/admin/approvals",
        data={
            "message": f"Price request {req.request_code} for {req.sku_code} was {req.status}.",
            "requestCode": req.request_code,
            "status": req.status,
        },
        channels=("in_app",),
        dedupe_key=f"price-dec:{req.request_code}:{uuid4().hex}",
        source="real",
    )
    await db.commit()
    return {
        "requestCode": req.request_code,
        "skuCode": req.sku_code,
        "status": req.status,
        "decidedBy": req.decided_by,
    }
