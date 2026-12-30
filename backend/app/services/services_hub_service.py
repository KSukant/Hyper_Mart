from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.batch4 import Maker
from app.models.catalogue import Price, Product, Sku
from app.models.governance import AuditLog
from app.models.inventory import StockBatch, StockLevel
from app.models.services_hub import RefurbUnit, RegionalTag, SearchSynonym

REFURB_12_POINTS = [
    {"key": "screen", "label": "Display & touch response"},
    {"key": "battery", "label": "Battery health >= 85%"},
    {"key": "charging", "label": "Charging port & fast charge"},
    {"key": "speakers", "label": "Speakers & earpiece"},
    {"key": "mic", "label": "Microphone clarity"},
    {"key": "cameras", "label": "Front & rear cameras"},
    {"key": "wifi_bt", "label": "Wi-Fi & Bluetooth"},
    {"key": "cellular", "label": "SIM & network signal"},
    {"key": "biometrics", "label": "Fingerprint / Face unlock"},
    {"key": "buttons", "label": "Power & volume buttons"},
    {"key": "chassis", "label": "Frame & back panel"},
    {"key": "reset", "label": "Factory reset & IMEI clean"},
]


async def get_services_hub_summary(db: AsyncSession) -> dict[str, Any]:
    refurb_count = (
        await db.scalar(
            select(func.count()).select_from(RefurbUnit).where(RefurbUnit.status == "ready")
        )
    ) or 0
    maker_count = (
        await db.scalar(select(func.count()).select_from(Maker).where(Maker.active.is_(True)))
    ) or 0
    homemade_count = (
        await db.scalar(
            select(func.count())
            .select_from(Product)
            .where(
                Product.status == "active",
                or_(Product.is_homemade.is_(True), Product.regional_tag.is_not(None)),
            )
        )
    ) or 0
    return {
        "refurbReadyCount": int(refurb_count),
        "activeMakersCount": int(maker_count),
        "homemadeProductsCount": int(homemade_count),
        "refurbWarrantyMonths": 4,
        "repairOnHold": True,
    }


def _serialize_refurb(u: RefurbUnit, prod: Product | None, sku: Sku | None) -> dict[str, Any]:
    return {
        "id": str(u.id),
        "unitCode": u.unit_code,
        "productId": str(u.product_id),
        "productName": prod.name if prod else "",
        "productSlug": prod.slug if prod else "",
        "skuCode": sku.sku_code if sku else "",
        "serialNumber": u.serial_number,
        "imei": u.imei,
        "sourceType": u.source_type,
        "grade": u.grade,
        "gradeNotes": u.grade_notes,
        "inspection": u.inspection_json,
        "inspectionPassed": u.inspection_passed,
        "inspectedBy": u.inspected_by,
        "inspectedAt": u.inspected_at.isoformat() if u.inspected_at else None,
        "pricePaise": u.price_paise,
        "status": u.status,
        "warrantyMonths": u.warranty_months,
        "warrantyType": "hypermart_refurb",
        "soldAt": u.sold_at.isoformat() if u.sold_at else None,
    }


async def list_refurb_units(
    db: AsyncSession,
    *,
    status_filter: str | None = "ready",
    grade: str | None = None,
) -> list[dict[str, Any]]:
    conds: list[Any] = []
    if status_filter:
        conds.append(RefurbUnit.status == status_filter)
    if grade:
        conds.append(RefurbUnit.grade == grade.upper())
    rows = (
        await db.execute(
            select(RefurbUnit, Product, Sku)
            .join(Product, Product.id == RefurbUnit.product_id)
            .join(Sku, Sku.id == RefurbUnit.sku_id)
            .where(*conds)
            .order_by(RefurbUnit.created_at.desc())
        )
    ).all()
    return [_serialize_refurb(u, p, s) for u, p, s in rows]


async def get_refurb_unit(db: AsyncSession, unit_code: str) -> dict[str, Any]:
    row = (
        await db.execute(
            select(RefurbUnit, Product, Sku)
            .join(Product, Product.id == RefurbUnit.product_id)
            .join(Sku, Sku.id == RefurbUnit.sku_id)
            .where(RefurbUnit.unit_code == unit_code)
        )
    ).first()
    if row is None:
        raise AppError("NOT_FOUND", f"Refurb unit {unit_code} not found", http_status=404)
    u, p, s = row
    return _serialize_refurb(u, p, s)


async def intake_refurb_unit(
    db: AsyncSession,
    *,
    sku_code: str,
    serial_number: str,
    imei: str | None,
    source_type: str,
    grade: str,
    price_paise: int,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
    if sku is None:
        raise AppError("NOT_FOUND", f"SKU {sku_code} not found", http_status=404)
    prod = await db.get(Product, sku.product_id)
    if prod is None:
        raise AppError("NOT_FOUND", "Product not found", http_status=404)
    existing = await db.scalar(
        select(RefurbUnit).where(RefurbUnit.serial_number == serial_number.strip())
    )
    if existing is not None:
        raise AppError("DUPLICATE_SERIAL", "Serial number already registered", http_status=409)

    unit = RefurbUnit(
        unit_code=await next_business_code(db, "refurb"),
        product_id=prod.id,
        sku_id=sku.id,
        serial_number=serial_number.strip(),
        imei=imei.strip() if imei else None,
        source_type=source_type,
        grade=grade.upper(),
        inspection_json=[{**pt, "passed": False, "note": ""} for pt in REFURB_12_POINTS],
        inspection_passed=False,
        price_paise=price_paise,
        status="intake",
        warranty_months=4,
    )
    db.add(unit)
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="refurb.intake",
            entity="refurb_unit",
            entity_code=unit.unit_code,
            after_state=json.dumps({"serialNumber": unit.serial_number, "grade": unit.grade}),
            reason="Refurbished unit intake",
        )
    )
    await db.flush()
    return _serialize_refurb(unit, prod, sku)


async def inspect_refurb_unit(
    db: AsyncSession,
    *,
    unit_code: str,
    checks: list[dict[str, Any]],
    grade: str,
    grade_notes: str,
    price_paise: int,
    publish: bool,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    unit = await db.scalar(select(RefurbUnit).where(RefurbUnit.unit_code == unit_code))
    if unit is None:
        raise AppError("NOT_FOUND", f"Refurb unit {unit_code} not found", http_status=404)

    passed_map = {str(c.get("key", "")): bool(c.get("passed")) for c in checks}
    note_map = {str(c.get("key", "")): str(c.get("note", "")) for c in checks}
    normalized = [
        {
            "key": pt["key"],
            "label": pt["label"],
            "passed": passed_map.get(pt["key"], False),
            "note": note_map.get(pt["key"], ""),
        }
        for pt in REFURB_12_POINTS
    ]
    all_passed = all(c["passed"] for c in normalized)
    if publish and not all_passed:
        raise AppError(
            "INSPECTION_INCOMPLETE",
            "All 12 inspection points must pass before listing as ready",
            http_status=422,
        )

    now = datetime.now(UTC)
    unit.inspection_json = normalized
    unit.inspection_passed = all_passed
    unit.inspected_by = actor_id
    unit.inspected_at = now
    unit.grade = grade.upper()
    unit.grade_notes = grade_notes
    unit.price_paise = price_paise
    unit.status = "ready" if (publish and all_passed) else "inspecting"

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="refurb.inspect",
            entity="refurb_unit",
            entity_code=unit.unit_code,
            after_state=json.dumps(
                {
                    "grade": unit.grade,
                    "pricePaise": unit.price_paise,
                    "status": unit.status,
                    "passed": all_passed,
                }
            ),
            reason="12-point refurb inspection",
        )
    )
    await db.flush()
    prod = await db.get(Product, unit.product_id)
    sku = await db.get(Sku, unit.sku_id)
    return _serialize_refurb(unit, prod, sku)


async def list_regional_tags(db: AsyncSession, *, active_only: bool = True) -> list[dict[str, Any]]:
    stmt = select(RegionalTag).order_by(RegionalTag.sort_order.asc(), RegionalTag.code.asc())
    if active_only:
        stmt = stmt.where(RegionalTag.active.is_(True))
    rows = (await db.execute(stmt)).scalars().all()
    return [
        {
            "code": t.code,
            "label": t.label,
            "region": t.region,
            "description": t.description,
            "active": t.active,
            "sortOrder": t.sort_order,
        }
        for t in rows
    ]


async def upsert_regional_tags(
    db: AsyncSession,
    *,
    tags: list[dict[str, Any]],
    actor_id: str,
    actor_role: str,
) -> list[dict[str, Any]]:
    for idx, t in enumerate(tags):
        code = str(t["code"]).strip().lower()
        existing = await db.get(RegionalTag, code)
        if existing is None:
            existing = RegionalTag(
                code=code,
                label=str(t.get("label", code)),
                region=str(t.get("region", "Coimbatore")),
                description=str(t.get("description", "")),
                active=bool(t.get("active", True)),
                sort_order=int(t.get("sortOrder", idx)),
            )
            db.add(existing)
        else:
            existing.label = str(t.get("label", existing.label))
            existing.region = str(t.get("region", existing.region))
            existing.description = str(t.get("description", existing.description))
            existing.active = bool(t.get("active", True))
            existing.sort_order = int(t.get("sortOrder", idx))
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="regional_tags.update",
            entity="regional_tag",
            entity_code="bulk",
            after_state=json.dumps({"count": len(tags)}),
            reason="Admin updated regional tags",
        )
    )
    await db.flush()
    return await list_regional_tags(db, active_only=False)


async def list_homemade_products(
    db: AsyncSession, *, region: str | None = None, maker_slug: str | None = None
) -> dict[str, Any]:
    conds: list[Any] = [
        Product.status == "active",
        or_(Product.is_homemade.is_(True), Product.regional_tag.is_not(None)),
    ]
    if region:
        conds.append(Product.regional_tag == region.strip().lower())

    rows = (
        (await db.execute(select(Product).where(*conds).order_by(Product.name.asc())))
        .scalars()
        .all()
    )

    items: list[dict[str, Any]] = []
    for p in rows:
        maker = await db.get(Maker, p.maker_id) if p.maker_id else None
        if maker_slug and (maker is None or maker.slug != maker_slug.strip().lower()):
            continue
        sku = await db.scalar(
            select(Sku).where(Sku.product_id == p.id, Sku.active.is_(True)).limit(1)
        )
        price_row = (
            await db.scalar(select(Price).where(Price.sku_id == sku.id).limit(1)) if sku else None
        )
        made_on: str | None = None
        if sku:
            sl = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id).limit(1))
            if sl:
                sb = await db.scalar(
                    select(StockBatch)
                    .where(StockBatch.stock_level_id == sl.id, StockBatch.mfg_date.is_not(None))
                    .order_by(StockBatch.mfg_date.desc())
                    .limit(1)
                )
                if sb and sb.mfg_date:
                    made_on = sb.mfg_date.isoformat()

        items.append(
            {
                "id": str(p.id),
                "productCode": p.product_code,
                "slug": p.slug,
                "name": p.name,
                "department": p.department,
                "regionalTag": p.regional_tag,
                "isHomemade": p.is_homemade,
                "madeOn": made_on,
                "skuCode": sku.sku_code if sku else None,
                "pricePaise": price_row.price_paise if price_row else 0,
                "mrpPaise": price_row.mrp_paise if price_row else 0,
                "maker": {
                    "code": maker.code,
                    "slug": maker.slug,
                    "name": maker.name,
                    "city": maker.city,
                    "kitchenType": maker.kitchen_type,
                    "verified": maker.verified,
                    "fssaiNo": maker.fssai_no,
                }
                if maker
                else None,
            }
        )

    tags = await list_regional_tags(db, active_only=True)
    makers = list(
        (await db.execute(select(Maker).where(Maker.active.is_(True)).order_by(Maker.name.asc())))
        .scalars()
        .all()
    )
    return {
        "tags": tags,
        "makers": [
            {
                "code": m.code,
                "slug": m.slug,
                "name": m.name,
                "location": m.location,
                "city": m.city,
                "kitchenType": m.kitchen_type,
                "verified": m.verified,
                "fssaiNo": m.fssai_no,
                "story": m.story,
                "foundedYear": m.founded_year,
            }
            for m in makers
        ],
        "items": items,
    }


async def get_maker_by_slug(db: AsyncSession, slug: str) -> dict[str, Any]:
    m = await db.scalar(
        select(Maker).where(Maker.slug == slug.strip().lower(), Maker.active.is_(True))
    )
    if m is None:
        raise AppError("NOT_FOUND", f"Maker {slug} not found", http_status=404)
    homemade = await list_homemade_products(db, maker_slug=m.slug)
    return {
        "maker": {
            "code": m.code,
            "slug": m.slug,
            "name": m.name,
            "location": m.location,
            "city": m.city,
            "kitchenType": m.kitchen_type,
            "verified": m.verified,
            "fssaiNo": m.fssai_no,
            "story": m.story,
            "foundedYear": m.founded_year,
            "certs": m.certs_json,
        },
        "products": homemade["items"],
    }


async def smart_search_products(
    db: AsyncSession,
    *,
    q: str | None = None,
    department: str | None = None,
    regional: str | None = None,
    homemade: bool | None = None,
) -> dict[str, Any]:
    applied_filters: list[dict[str, str]] = []
    conds: list[Any] = [Product.status == "active"]
    if department:
        conds.append(Product.department == department.strip().lower())
        applied_filters.append({"key": "department", "label": "Department", "value": department})
    if regional:
        conds.append(Product.regional_tag == regional.strip().lower())
        applied_filters.append({"key": "regional", "label": "Regional", "value": regional})
    if homemade is True:
        conds.append(Product.is_homemade.is_(True))
        applied_filters.append({"key": "homemade", "label": "Home-made", "value": "true"})

    expanded_terms: list[str] = []
    if q and q.strip():
        raw_q = q.strip().lower()
        expanded_terms.append(raw_q)
        syn_rows = (
            (await db.execute(select(SearchSynonym).where(SearchSynonym.active.is_(True))))
            .scalars()
            .all()
        )
        for sr in syn_rows:
            if sr.term.lower() == raw_q or raw_q in [s.lower() for s in (sr.synonyms or [])]:
                expanded_terms.append(sr.term.lower())
                expanded_terms.extend(s.lower() for s in (sr.synonyms or []))
        expanded_terms = list(dict.fromkeys(expanded_terms))
        like_clauses = [
            or_(
                Product.name.ilike(f"%{t}%"),
                Product.slug.ilike(f"%{t}%"),
                Product.regional_tag.ilike(f"%{t}%"),
            )
            for t in expanded_terms
        ]
        conds.append(or_(*like_clauses))
        applied_filters.append({"key": "q", "label": "Search", "value": q.strip()})

    prods = (
        (await db.execute(select(Product).where(*conds).order_by(Product.name.asc()).limit(60)))
        .scalars()
        .all()
    )
    items: list[dict[str, Any]] = []
    for p in prods:
        sku = await db.scalar(
            select(Sku).where(Sku.product_id == p.id, Sku.active.is_(True)).limit(1)
        )
        price_row = (
            await db.scalar(select(Price).where(Price.sku_id == sku.id).limit(1)) if sku else None
        )
        items.append(
            {
                "id": str(p.id),
                "productCode": p.product_code,
                "slug": p.slug,
                "name": p.name,
                "department": p.department,
                "regionalTag": p.regional_tag,
                "isHomemade": p.is_homemade,
                "skuCode": sku.sku_code if sku else None,
                "pricePaise": price_row.price_paise if price_row else 0,
                "mrpPaise": price_row.mrp_paise if price_row else 0,
            }
        )
    return {
        "items": items,
        "total": len(items),
        "expandedTerms": expanded_terms,
        "appliedFilters": applied_filters,
    }


async def list_search_synonyms(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        (await db.execute(select(SearchSynonym).order_by(SearchSynonym.term.asc()))).scalars().all()
    )
    return [
        {"id": str(r.id), "term": r.term, "synonyms": r.synonyms, "active": r.active} for r in rows
    ]


async def upsert_search_synonyms(
    db: AsyncSession,
    *,
    entries: list[dict[str, Any]],
    actor_id: str,
    actor_role: str,
) -> list[dict[str, Any]]:
    for e in entries:
        term = str(e["term"]).strip().lower()
        syns = [str(s).strip().lower() for s in (e.get("synonyms") or []) if str(s).strip()]
        existing = await db.scalar(select(SearchSynonym).where(SearchSynonym.term == term))
        if existing is None:
            db.add(SearchSynonym(term=term, synonyms=syns, active=bool(e.get("active", True))))
        else:
            existing.synonyms = syns
            existing.active = bool(e.get("active", True))
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="search_synonyms.update",
            entity="search_synonym",
            entity_code="bulk",
            after_state=json.dumps({"count": len(entries)}),
            reason="Admin updated search synonyms",
        )
    )
    await db.flush()
    return await list_search_synonyms(db)
