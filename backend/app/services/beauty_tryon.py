"""Virtual Try-On service: amount math, config, catalog, and admin completeness checks."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import next_business_code
from app.models.catalogue import Brand, Price, Product, ProductImage, Sku
from app.models.governance import AuditLog, Setting
from app.models.inventory import StockLevel

TRYON_AREAS = ("lips", "lip_liner", "cheeks", "eyelids", "face_base")


def amount_levels(area: str, coverage_pct: int) -> list[float]:
    """Return [light/soft/sheer, right/natural/medium, bold/full] opacity levels (0..1)."""
    c = max(0.05, min(1.0, coverage_pct / 100.0))
    if area == "lips":
        return [round(c * 0.55, 4), round(c, 4), round(min(c * 1.35, 0.95), 4)]
    if area == "lip_liner":
        base = min(c * 1.1, 0.95)
        return [round(base * 0.8, 4), round(base, 4), round(min(base * 1.3, 0.95), 4)]
    if area == "cheeks":
        return [round(c * 0.5, 4), round(c * 0.8, 4), round(min(c * 1.15, 0.85), 4)]
    if area == "eyelids":
        return [round(c * 0.5, 4), round(c * 0.8, 4), round(min(c * 1.2, 0.9), 4)]
    if area == "face_base":
        return [round(c * 0.45, 4), round(c * 0.75, 4), round(min(c, 0.9), 4)]
    return [round(c * 0.55, 4), round(c, 4), round(min(c * 1.25, 0.9), 4)]


async def get_tryon_config(db: AsyncSession) -> dict[str, Any]:
    defaults: dict[str, Any] = {
        "tryon.enabled": True,
        "tryon.minLuma": 0.28,
        "tryon.unevenLightPct": 40,
        "tryon.selfieMaxMb": 8,
    }
    rows = (
        await db.scalars(select(Setting).where(Setting.key.in_(list(defaults.keys()))))
    ).all()
    for r in rows:
        defaults[r.key] = r.value_json
    return {
        "enabled": bool(defaults["tryon.enabled"]),
        "minLuma": float(defaults["tryon.minLuma"]),
        "unevenLightPct": float(defaults["tryon.unevenLightPct"]),
        "selfieMaxMb": int(defaults["tryon.selfieMaxMb"]),
    }


def extract_sku_tryon(sku: Sku) -> dict[str, Any] | None:
    bs = (sku.attrs_json or {}).get("beautySku") or {}
    area = bs.get("tryOnArea")
    enabled = bs.get("tryOnEnabled", True)
    shade_hex = bs.get("shadeHex")
    finish = bs.get("finish")
    cov = bs.get("coveragePct")
    if (
        not enabled
        or area not in TRYON_AREAS
        or not shade_hex
        or not finish
        or not isinstance(cov, int | float)
        or not (5 <= int(cov) <= 100)
    ):
        return None
    cov_int = int(cov)
    return {
        "area": area,
        "coveragePct": cov_int,
        "finish": finish,
        "shadeHex": shade_hex,
        "amountLevels": amount_levels(area, cov_int),
    }


async def get_tryon_catalog(
    db: AsyncSession,
    *,
    area: str | None = None,
    q: str | None = None,
    family: str | None = None,
    cursor: int = 0,
    limit: int = 24,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    stmt = (
        select(Sku, Product, Brand)
        .join(Product, Product.id == Sku.product_id)
        .outerjoin(Brand, Brand.brand_code == Product.brand_code)
        .where(
            Product.department == "beauty",
            Product.active.is_(True),
            Product.status == "active",
            Sku.active.is_(True),
        )
        .order_by(Product.name.asc(), Sku.sku_code.asc())
    )
    rows = (await db.execute(stmt)).all()
    sku_ids = [sk.id for sk, _, _ in rows]
    prod_ids = list({p.id for _, p, _ in rows})

    prices_by_sku: dict[UUID, Price] = {}
    if sku_ids:
        pr_rows = (
            await db.scalars(
                select(Price).where(
                    Price.sku_id.in_(sku_ids),
                    Price.city_code == "cbe",
                    Price.effective_from <= now,
                    (Price.effective_to.is_(None) | (Price.effective_to > now)),
                )
            )
        ).all()
        for pr in pr_rows:
            prices_by_sku[pr.sku_id] = pr

    stocks_by_sku: dict[UUID, int] = {}
    if sku_ids:
        st_rows = (
            await db.scalars(
                select(StockLevel).where(
                    StockLevel.sku_id.in_(sku_ids),
                    StockLevel.warehouse_code == "wh-cbe-01",
                )
            )
        ).all()
        for st in st_rows:
            stocks_by_sku[st.sku_id] = max(
                0, st.on_hand - st.reserved - st.picked - st.packed - st.damaged
            )

    imgs_by_prod: dict[UUID, str] = {}
    if prod_ids:
        im_rows = (
            await db.scalars(
                select(ProductImage)
                .where(ProductImage.product_id.in_(prod_ids))
                .order_by(ProductImage.is_primary.desc(), ProductImage.sort_order.asc())
            )
        ).all()
        for im in im_rows:
            if im.product_id not in imgs_by_prod:
                imgs_by_prod[im.product_id] = im.src

    items: list[dict[str, Any]] = []
    q_low = q.strip().lower() if q else ""
    fam_low = family.strip().lower() if family else ""
    for sk, prod, brand in rows:
        tryon = extract_sku_tryon(sk)
        if tryon is None:
            continue
        if area and tryon["area"] != area:
            continue
        bs = (sk.attrs_json or {}).get("beautySku") or {}
        shade_name = bs.get("shadeName") or sk.variant_key
        shade_family = bs.get("shadeFamily")
        if fam_low and str(shade_family or "").lower() != fam_low:
            continue
        b_name = brand.name if brand else prod.brand_code
        if q_low and q_low not in f"{prod.name} {b_name} {shade_name}".lower():
            continue
        pr_row = prices_by_sku.get(sk.id)
        avail = stocks_by_sku.get(sk.id, 0)
        items.append(
            {
                "skuId": str(sk.id),
                "skuCode": sk.sku_code,
                "variantKey": sk.variant_key,
                "productCode": prod.product_code,
                "productSlug": prod.slug,
                "productName": prod.name,
                "brand": b_name,
                "shadeName": shade_name,
                "shadeHex": tryon["shadeHex"],
                "shadeFamily": shade_family,
                "undertone": bs.get("undertone"),
                "finish": tryon["finish"],
                "area": tryon["area"],
                "coveragePct": tryon["coveragePct"],
                "amountLevels": tryon["amountLevels"],
                "pricePaise": pr_row.price_paise if pr_row else 0,
                "mrpPaise": pr_row.mrp_paise if pr_row else 0,
                "inStock": avail > 0,
                "available": avail,
                "image": imgs_by_prod.get(prod.id) or "/images/placeholder.jpg",
            }
        )

    total = len(items)
    sliced = items[cursor : cursor + limit]
    next_cursor = cursor + limit if cursor + limit < total else None
    return {"items": sliced, "total": total, "nextCursor": next_cursor}


async def list_incomplete_tryon_skus(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(Sku, Product)
            .join(Product, Product.id == Sku.product_id)
            .where(Product.department == "beauty", Product.active.is_(True), Sku.active.is_(True))
            .order_by(Product.name.asc(), Sku.sku_code.asc())
        )
    ).all()
    out: list[dict[str, Any]] = []
    for sk, prod in rows:
        bs = (sk.attrs_json or {}).get("beautySku") or {}
        missing: list[str] = []
        if not bs.get("tryOnArea"):
            missing.append("tryOnArea")
        if not bs.get("shadeHex"):
            missing.append("shadeHex")
        if not bs.get("finish"):
            missing.append("finish")
        if not bs.get("coveragePct"):
            missing.append("coveragePct")
        out.append(
            {
                "skuId": str(sk.id),
                "skuCode": sk.sku_code,
                "productCode": prod.product_code,
                "productName": prod.name,
                "shadeName": bs.get("shadeName") or sk.variant_key,
                "tryOnArea": bs.get("tryOnArea"),
                "tryOnEnabled": bool(bs.get("tryOnEnabled", True)),
                "missingFields": missing,
            }
        )
    return out


async def bulk_toggle_tryon(
    db: AsyncSession,
    *,
    sku_codes: list[str],
    enabled: bool,
    actor_id: str,
    actor_role: str,
) -> int:
    skus = (await db.scalars(select(Sku).where(Sku.sku_code.in_(sku_codes)))).all()
    updated = 0
    for sk in skus:
        attrs = dict(sk.attrs_json or {})
        bs = dict(attrs.get("beautySku") or {})
        bs["tryOnEnabled"] = enabled
        attrs["beautySku"] = bs
        sk.attrs_json = attrs
        updated += 1
    if updated:
        db.add(
            AuditLog(
                audit_code=await next_business_code(db, "audit"),
                source="real",
                actor_id=actor_id,
                actor_role=actor_role,
                action="beauty.tryon.bulk_toggle",
                entity="sku",
                entity_code=",".join(sku_codes[:5]),
                after_state=json.dumps({"enabled": enabled, "count": updated}),
                reason="Bulk toggle try-on",
            )
        )
        await db.commit()
    return updated
