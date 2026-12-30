from __future__ import annotations

import json
import re
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.time import today_ist
from app.models.batch4 import CustomerProfile, ProductFeedback
from app.models.beauty_real import (
    BatchQcCheck,
    BeautyActiveConflict,
    BrandDocument,
    OrderItemBatch,
    SampleCredit,
)
from app.models.catalogue import Brand, Product, Sku
from app.models.governance import AuditLog, Setting
from app.models.inventory import StockBatch, StockLevel
from app.models.orders import Order, OrderItem
from app.services.notification_service import enqueue_event

VALID_ACTIVES = frozenset(
    {
        "retinol",
        "retinal",
        "aha",
        "glycolic",
        "lactic",
        "bha",
        "salicylic",
        "vitamin_c",
        "niacinamide",
        "benzoyl_peroxide",
        "azelaic",
        "peptides",
        "ceramides",
        "hyaluronic",
    }
)

_HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


class BeautyClaimIn(BaseModel):
    key: str = Field(..., min_length=1, max_length=64)
    label: str = Field(..., min_length=1, max_length=120)
    source: Literal["brand_claim", "document"] = "brand_claim"
    documentId: str | None = None


class BeautyProductDataIn(BaseModel):
    beautyType: Literal[
        "lip",
        "face_base",
        "eye",
        "cheek",
        "nail",
        "skincare",
        "haircare",
        "bodycare",
        "fragrance",
        "tools",
        "other",
    ] = "other"
    ingredients: list[str] = Field(default_factory=list)
    allergens: list[str] = Field(default_factory=list)
    fragranceFree: bool | None = None
    actives: list[str] = Field(default_factory=list)
    howToUse: str = ""
    whoShouldAvoid: str | None = None
    patchTestAdvised: bool | None = None
    claims: list[BeautyClaimIn] = Field(default_factory=list)
    paoMonths: int | None = Field(default=None, ge=1, le=60)
    usesPerPack: int | None = Field(default=None, ge=1, le=1000)
    estimatedDaysPerPack: int | None = Field(default=None, ge=1, le=730)
    routineStep: (
        Literal[
            "cleanser",
            "toner",
            "serum",
            "treatment",
            "moisturiser",
            "sunscreen",
            "mask",
            "eye_cream",
            "lip_care",
            "hair_wash",
            "hair_treatment",
        ]
        | None
    ) = None
    routineTime: Literal["am", "pm", "both"] | None = None
    manufacturerName: str | None = None
    manufacturerAddress: str | None = None
    customerCareEmail: str | None = None
    customerCarePhone: str | None = None

    @field_validator("actives")
    @classmethod
    def _check_actives(cls, v: list[str]) -> list[str]:
        out: list[str] = []
        for a in v:
            norm = a.strip().lower()
            if norm not in VALID_ACTIVES:
                raise ValueError(f"Unsupported active '{a}'")
            out.append(norm)
        return list(dict.fromkeys(out))


class BeautySkuDataIn(BaseModel):
    shadeName: str | None = Field(default=None, max_length=80)
    shadeHex: str | None = None
    shadeFamily: (
        Literal[
            "nude",
            "pink",
            "red",
            "berry",
            "coral",
            "brown",
            "plum",
            "fair",
            "light",
            "medium",
            "tan",
            "deep",
        ]
        | None
    ) = None
    undertone: Literal["cool", "warm", "neutral", "olive"] | None = None
    finish: (
        Literal["matte", "satin", "gloss", "sheer", "dewy", "natural", "shimmer", "metallic"]
        | None
    ) = None
    packSize: float | None = Field(default=None, gt=0)
    packUnit: Literal["ml", "g", "pcs"] | None = None
    format: Literal["full", "mini", "sample"] = "full"
    sampleOfSkuId: str | None = None
    tryOnArea: Literal["lips", "lip_liner", "cheeks", "eyelids", "face_base"] | None = None
    coveragePct: int | None = Field(default=None, ge=5, le=100)
    tryOnEnabled: bool = True

    @field_validator("shadeHex")
    @classmethod
    def _check_hex(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
        if not _HEX_RE.match(v.strip()):
            raise ValueError("shadeHex must be #RRGGBB")
        return v.strip().upper()

    @model_validator(mode="after")
    def _check_tryon_requirements(self) -> BeautySkuDataIn:
        if self.tryOnArea is not None:
            if not self.shadeHex:
                raise ValueError("shadeHex is required when tryOnArea is set")
            if not self.finish:
                raise ValueError("finish is required when tryOnArea is set")
            if self.coveragePct is None:
                raise ValueError("coveragePct is required when tryOnArea is set")
        return self


async def _get_beauty_settings(db: AsyncSession) -> dict[str, Any]:
    defaults: dict[str, Any] = {
        "beauty.sampleCreditDays": 30,
        "beauty.minShelfLifeDays": 90,
        "beauty.runningLowDays": 5,
        "beauty.defaultDaysPerPack": 45,
        "beauty.statsMinAnswers": 5,
        "beauty.requireBatchQcBeforeSale": True,
    }
    rows = (
        (await db.execute(select(Setting).where(Setting.key.in_(list(defaults.keys())))))
        .scalars()
        .all()
    )
    for r in rows:
        if r.value_json is not None:
            defaults[r.key] = r.value_json
    return defaults


async def update_product_beauty(
    db: AsyncSession,
    *,
    product_ref: str,
    payload: BeautyProductDataIn,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    prod: Product | None = None
    try:
        prod = await db.get(Product, UUID(product_ref))
    except ValueError:
        prod = await db.scalar(
            select(Product).where(
                (Product.product_code == product_ref) | (Product.slug == product_ref)
            )
        )
    if prod is None:
        raise AppError("NOT_FOUND", f"Product {product_ref} not found", http_status=404)

    for claim in payload.claims:
        if claim.source == "document":
            if not claim.documentId:
                raise AppError(
                    "VALIDATION_ERROR",
                    "Document-backed claims require a verified documentId",
                    http_status=422,
                )
            doc = await db.get(BrandDocument, UUID(claim.documentId))
            if doc is None or doc.status != "verified":
                raise AppError(
                    "VALIDATION_ERROR",
                    "Claim references an unverified or missing brand document",
                    http_status=422,
                )

    now = datetime.now(UTC)
    beauty_dict = payload.model_dump()
    beauty_dict["contentReviewedAt"] = now.isoformat()
    beauty_dict["contentReviewedBy"] = actor_id

    attrs = dict(prod.attrs_json or {})
    attrs["beauty"] = beauty_dict
    attrs["ingredients"] = payload.ingredients
    attrs["allergens"] = payload.allergens
    if payload.manufacturerName:
        attrs["manufacturer"] = payload.manufacturerName
    prod.attrs_json = attrs

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="beauty.content.edit",
            entity="product",
            entity_code=prod.product_code,
            after_state=json.dumps({"beautyType": payload.beautyType, "actives": payload.actives}),
            reason="Updated product beauty details",
        )
    )
    await db.flush()
    return beauty_dict


async def update_sku_beauty(
    db: AsyncSession,
    *,
    sku_ref: str,
    payload: BeautySkuDataIn,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    sku: Sku | None = None
    try:
        sku = await db.get(Sku, UUID(sku_ref))
    except ValueError:
        sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_ref))
    if sku is None:
        raise AppError("NOT_FOUND", f"SKU {sku_ref} not found", http_status=404)

    if payload.sampleOfSkuId:
        target = await db.get(Sku, UUID(payload.sampleOfSkuId))
        if target is None or target.product_id != sku.product_id:
            raise AppError(
                "VALIDATION_ERROR",
                "sampleOfSkuId must belong to the same product",
                http_status=422,
            )

    sku_dict = payload.model_dump()
    attrs = dict(sku.attrs_json or {})
    attrs["beautySku"] = sku_dict
    sku.attrs_json = attrs

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="beauty.sku.edit",
            entity="sku",
            entity_code=sku.sku_code,
            after_state=json.dumps({"shadeName": payload.shadeName, "format": payload.format}),
            reason="Updated SKU beauty details",
        )
    )
    await db.flush()
    return sku_dict


def _serialize_brand_doc(d: BrandDocument) -> dict[str, Any]:
    return {
        "id": str(d.id),
        "brand": d.brand,
        "docType": d.doc_type,
        "title": d.title,
        "validFrom": d.valid_from.isoformat(),
        "validUntil": d.valid_until.isoformat() if d.valid_until else None,
        "covers": d.covers,
        "status": d.status,
        "verifiedBy": d.verified_by,
        "verifiedAt": d.verified_at.isoformat() if d.verified_at else None,
        "rejectReason": d.reject_reason,
    }


async def list_brand_documents(
    db: AsyncSession, *, brand: str | None = None, status: str | None = None
) -> list[dict[str, Any]]:
    conds: list[Any] = []
    if brand:
        conds.append(BrandDocument.brand == brand.strip())
    if status:
        conds.append(BrandDocument.status == status.strip())
    rows = (
        (
            await db.execute(
                select(BrandDocument).where(*conds).order_by(BrandDocument.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [_serialize_brand_doc(d) for d in rows]


async def create_brand_document(
    db: AsyncSession,
    *,
    brand: str,
    doc_type: str,
    title: str,
    file_key: str,
    valid_from: date,
    valid_until: date | None,
    covers: dict[str, Any],
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    doc = BrandDocument(
        brand=brand.strip(),
        doc_type=doc_type,
        title=title.strip(),
        file_key=file_key.strip(),
        valid_from=valid_from,
        valid_until=valid_until,
        covers=covers or {"allProducts": True},
        status="pending",
    )
    db.add(doc)
    await db.flush()
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="brand_document.upload",
            entity="brand_document",
            entity_code=str(doc.id),
            after_state=json.dumps({"brand": doc.brand, "docType": doc.doc_type}),
            reason="Uploaded brand document",
        )
    )
    await db.flush()
    return _serialize_brand_doc(doc)


async def verify_brand_document(
    db: AsyncSession, *, doc_id: UUID, actor_id: str, actor_role: str
) -> dict[str, Any]:
    doc = await db.get(BrandDocument, doc_id)
    if doc is None:
        raise AppError("NOT_FOUND", "Brand document not found", http_status=404)
    doc.status = "verified"
    doc.verified_by = actor_id
    doc.verified_at = datetime.now(UTC)
    doc.reject_reason = None
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="brand_document.verify",
            entity="brand_document",
            entity_code=str(doc.id),
            after_state=json.dumps({"status": "verified"}),
            reason="Verified brand document",
        )
    )
    await db.flush()
    return _serialize_brand_doc(doc)


async def reject_brand_document(
    db: AsyncSession, *, doc_id: UUID, reason: str, actor_id: str, actor_role: str
) -> dict[str, Any]:
    doc = await db.get(BrandDocument, doc_id)
    if doc is None:
        raise AppError("NOT_FOUND", "Brand document not found", http_status=404)
    doc.status = "rejected"
    doc.reject_reason = reason.strip()
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="brand_document.reject",
            entity="brand_document",
            entity_code=str(doc.id),
            after_state=json.dumps({"status": "rejected", "reason": reason}),
            reason=reason,
        )
    )
    await db.flush()
    return _serialize_brand_doc(doc)


async def expire_brand_documents_in_session(db: AsyncSession, *, today: date | None = None) -> int:
    ref = today or datetime.now(UTC).date()
    docs = list(
        (
            await db.execute(
                select(BrandDocument).where(
                    BrandDocument.status == "verified",
                    BrandDocument.valid_until.is_not(None),
                    BrandDocument.valid_until < ref,
                )
            )
        )
        .scalars()
        .all()
    )
    for d in docs:
        d.status = "expired"
    await db.flush()
    return len(docs)


async def record_batch_qc_check(
    db: AsyncSession,
    *,
    batch_id: UUID,
    seal_ok: bool,
    packaging_ok: bool,
    expiry_label_matches: bool,
    note: str,
    photo_key: str | None,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    batch = await db.get(StockBatch, batch_id)
    if batch is None:
        raise AppError("NOT_FOUND", "Stock batch not found", http_status=404)
    qc = BatchQcCheck(
        stock_batch_id=batch.id,
        seal_ok=seal_ok,
        packaging_ok=packaging_ok,
        expiry_label_matches=expiry_label_matches,
        note=note,
        photo_key=photo_key,
        checked_by=actor_id,
    )
    db.add(qc)
    await db.flush()
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="batch_qc.record",
            entity="stock_batch",
            entity_code=batch.batch_no,
            after_state=json.dumps(
                {
                    "sealOk": seal_ok,
                    "packagingOk": packaging_ok,
                    "expiryLabelMatches": expiry_label_matches,
                }
            ),
            reason="Recorded beauty batch QC check",
        )
    )
    await db.flush()
    return {
        "id": str(qc.id),
        "stockBatchId": str(qc.stock_batch_id),
        "sealOk": qc.seal_ok,
        "packagingOk": qc.packaging_ok,
        "expiryLabelMatches": qc.expiry_label_matches,
        "note": qc.note,
        "checkedBy": qc.checked_by,
        "checkedAt": qc.checked_at.isoformat(),
    }


async def list_batch_qc_checks(db: AsyncSession, *, batch_id: UUID) -> list[dict[str, Any]]:
    rows = (
        (
            await db.execute(
                select(BatchQcCheck)
                .where(BatchQcCheck.stock_batch_id == batch_id)
                .order_by(BatchQcCheck.checked_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(r.id),
            "stockBatchId": str(r.stock_batch_id),
            "sealOk": r.seal_ok,
            "packagingOk": r.packaging_ok,
            "expiryLabelMatches": r.expiry_label_matches,
            "note": r.note,
            "checkedBy": r.checked_by,
            "checkedAt": r.checked_at.isoformat(),
        }
        for r in rows
    ]


def _doc_covers_product(doc: BrandDocument, product: Product, brand_name: str) -> bool:
    doc_b = doc.brand.strip().lower()
    if doc_b not in (product.brand_code.strip().lower(), brand_name.strip().lower()):
        return False
    covers = doc.covers or {}
    if covers.get("allProducts", True):
        return True
    pids = [str(x) for x in (covers.get("productIds") or [])]
    return str(product.id) in pids or product.product_code in pids


async def build_product_beauty_bundle(
    db: AsyncSession,
    *,
    product: Product,
    skus: list[Sku],
    warehouse_code: str = "wh-cbe-01",
) -> dict[str, Any]:
    cfg = await _get_beauty_settings(db)
    min_shelf_days = int(cfg["beauty.minShelfLifeDays"])
    today = datetime.now(UTC).date()
    min_expiry = today + timedelta(days=min_shelf_days)

    attrs = product.attrs_json or {}
    raw_beauty = dict(attrs.get("beauty") or {})
    if "ingredients" not in raw_beauty:
        raw_beauty["ingredients"] = list(attrs.get("ingredients") or [])
    if "allergens" not in raw_beauty:
        raw_beauty["allergens"] = list(attrs.get("allergens") or [])
    if "fragranceFree" not in raw_beauty:
        raw_beauty["fragranceFree"] = None

    brand = await db.scalar(select(Brand).where(Brand.brand_code == product.brand_code))
    brand_name = brand.name if brand else product.brand_code

    # Active verified brand documents
    verified_docs = list(
        (
            await db.execute(
                select(BrandDocument).where(
                    BrandDocument.status == "verified",
                    (BrandDocument.valid_until.is_(None) | (BrandDocument.valid_until >= today)),
                )
            )
        )
        .scalars()
        .all()
    )
    covering_docs = [d for d in verified_docs if _doc_covers_product(d, product, brand_name)]
    doc_ids = {str(d.id) for d in covering_docs}

    # Normalize claims: if linked doc is not active+verified, fall back to brand_claim
    claims_out: list[dict[str, Any]] = []
    for cl in raw_beauty.get("claims") or []:
        if not isinstance(cl, dict):
            continue
        src = cl.get("source", "brand_claim")
        did = cl.get("documentId")
        if src == "document" and (not did or str(did) not in doc_ids):
            src = "brand_claim"
            did = None
        claims_out.append(
            {
                "key": cl.get("key", ""),
                "label": cl.get("label", ""),
                "source": src,
                "documentId": did,
            }
        )
    raw_beauty["claims"] = claims_out

    # Batch info from sellable stock_batches (>= minShelfLifeDays)
    sku_ids = [s.id for s in skus]
    sellable_batches: list[StockBatch] = []
    if sku_ids:
        sl_ids = list(
            (
                await db.execute(
                    select(StockLevel.id).where(
                        StockLevel.sku_id.in_(sku_ids),
                        StockLevel.warehouse_code == warehouse_code,
                    )
                )
            )
            .scalars()
            .all()
        )
        if sl_ids:
            sellable_batches = list(
                (
                    await db.execute(
                        select(StockBatch)
                        .where(
                            StockBatch.stock_level_id.in_(sl_ids),
                            StockBatch.qty > 0,
                            StockBatch.status == "active",
                            (
                                StockBatch.expiry_date.is_(None)
                                | (StockBatch.expiry_date >= min_expiry)
                            ),
                        )
                        .order_by(StockBatch.expiry_date.asc().nullslast())
                    )
                )
                .scalars()
                .all()
            )

    earliest_expiry: str | None = None
    earliest_batch_no: str | None = None
    latest_qc: dict[str, Any] | None = None
    for b in sellable_batches:
        if b.expiry_date and earliest_expiry is None:
            earliest_expiry = b.expiry_date.isoformat()
            earliest_batch_no = b.batch_no
        if latest_qc is None:
            qc = await db.scalar(
                select(BatchQcCheck)
                .where(
                    BatchQcCheck.stock_batch_id == b.id,
                    BatchQcCheck.seal_ok.is_(True),
                    BatchQcCheck.packaging_ok.is_(True),
                    BatchQcCheck.expiry_label_matches.is_(True),
                )
                .order_by(BatchQcCheck.checked_at.desc())
            )
            if qc is not None:
                latest_qc = {
                    "checkedAt": qc.checked_at.isoformat(),
                    "checkedBy": qc.checked_by,
                    "sealOk": qc.seal_ok,
                }

    batch_info = {
        "sellableBatchCount": len(sellable_batches),
        "earliestExpiry": earliest_expiry,
        "earliestBatchNo": earliest_batch_no,
        "paoMonths": raw_beauty.get("paoMonths"),
        "minShelfLifeDays": min_shelf_days,
        "sealChecked": latest_qc is not None,
        "lastQcCheck": latest_qc,
    }

    # Trust object
    authorised = any(
        d.doc_type in ("authorisation_letter", "distributor_invoice") for d in covering_docs
    )
    import_licence = any(d.doc_type == "cdsco_import_licence" for d in covering_docs)
    fb_rows = (
        (
            await db.execute(
                select(ProductFeedback)
                .where(ProductFeedback.product_id == product.id)
                .order_by(ProductFeedback.created_at.desc())
            )
        )
        .scalars()
        .all()
    )

    trust = {
        "authorisedSeller": authorised,
        "importLicenceOnFile": import_licence,
        "batchChecked": latest_qc is not None,
        "documentCount": len(covering_docs),
        "documents": [
            {
                "id": str(d.id),
                "docType": d.doc_type,
                "title": d.title,
                "verifiedAt": d.verified_at.isoformat() if d.verified_at else None,
                "validUntil": d.valid_until.isoformat() if d.valid_until else None,
            }
            for d in covering_docs
        ],
        "reviewCount": len(fb_rows),
        "recentReviews": [
            {
                "suitedResult": (r.tags or {}).get("suitedResult") or (r.tags or {}).get("suited"),
                "note": (r.tags or {}).get("note") or "",
                "createdAt": r.created_at.isoformat(),
            }
            for r in fb_rows[:2]
            if (r.tags or {}).get("note")
        ],
    }

    from app.services.beauty_tryon import extract_sku_tryon

    beauty_skus: dict[str, Any] = {}
    try_on_by_sku: dict[str, Any] = {}
    try_on_available = False
    for s in skus:
        bs = (s.attrs_json or {}).get("beautySku")
        beauty_skus[s.sku_code] = bs
        to = extract_sku_tryon(s)
        try_on_by_sku[s.sku_code] = to
        if to is not None:
            try_on_available = True

    return {
        "beauty": raw_beauty,
        "trust": trust,
        "batchInfo": batch_info,
        "beautySkus": beauty_skus,
        "tryOnBySku": try_on_by_sku,
        "tryOnAvailable": try_on_available,
    }


async def issue_sample_credits_for_delivered_order(
    db: AsyncSession, *, order: Order, at: datetime | None = None
) -> list[SampleCredit]:
    now = at or datetime.now(UTC)
    cfg = await _get_beauty_settings(db)
    credit_days = int(cfg["beauty.sampleCreditDays"])
    valid_until = now.date() + timedelta(days=credit_days)

    items = list(
        (await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))).scalars().all()
    )
    created: list[SampleCredit] = []
    for oi in items:
        existing = await db.scalar(
            select(SampleCredit).where(SampleCredit.source_order_item_id == oi.id)
        )
        if existing is not None:
            continue
        sku = await db.get(Sku, oi.sku_id)
        if sku is None:
            continue
        bs = (sku.attrs_json or {}).get("beautySku") or {}
        if bs.get("format") not in ("sample", "mini") or not bs.get("sampleOfSkuId"):
            continue
        try:
            full_sku_id = UUID(str(bs["sampleOfSkuId"]))
        except ValueError:
            continue
        full_sku = await db.get(Sku, full_sku_id)
        if full_sku is None or full_sku.product_id != sku.product_id:
            continue
        # Do not issue if full size was also in the same order
        if any(other.sku_id == full_sku_id for other in items):
            continue
        amt = int(oi.line_total_paise)
        if amt <= 0:
            continue
        sc = SampleCredit(
            customer_id=order.customer_id,
            source_order_item_id=oi.id,
            full_sku_id=full_sku_id,
            amount_paise=amt,
            status="active",
            valid_until=valid_until,
        )
        db.add(sc)
        await db.flush()
        db.add(
            AuditLog(
                audit_code=await next_business_code(db, "audit"),
                source="real",
                actor_id="system",
                actor_role="system",
                action="sample_credit.issue",
                entity="sample_credit",
                entity_code=str(sc.id),
                after_state=json.dumps({"amountPaise": amt, "fullSkuId": str(full_sku_id)}),
                reason="Sample delivered",
            )
        )
        await enqueue_event(
            db,
            event_type="sample_credit_issued",
            recipient_type="customer",
            recipient_id=str(order.customer_id),
            entity_code=order.order_code,
            data={
                "amount": amt // 100,
                "product": oi.name,
                "validUntil": valid_until.isoformat(),
            },
            dedupe_key=f"sample_credit:{oi.id}",
        )
        created.append(sc)
    await db.flush()
    return created


async def list_my_sample_credits(db: AsyncSession, customer_id: UUID) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(SampleCredit, Sku, Product)
            .join(Sku, Sku.id == SampleCredit.full_sku_id)
            .join(Product, Product.id == Sku.product_id)
            .where(SampleCredit.customer_id == customer_id)
            .order_by(SampleCredit.created_at.desc())
        )
    ).all()
    return [
        {
            "id": str(sc.id),
            "fullSkuCode": s.sku_code,
            "productName": p.name,
            "amountPaise": sc.amount_paise,
            "status": sc.status,
            "validUntil": sc.valid_until.isoformat(),
        }
        for sc, s, p in rows
    ]


async def expire_sample_credits_in_session(db: AsyncSession, *, today: date | None = None) -> int:
    ref = today or datetime.now(UTC).date()
    rows = list(
        (
            await db.execute(
                select(SampleCredit).where(
                    SampleCredit.status == "active",
                    SampleCredit.valid_until < ref,
                )
            )
        )
        .scalars()
        .all()
    )
    for r in rows:
        r.status = "expired"
    await db.flush()
    return len(rows)


async def apply_sample_credits_to_quote(
    db: AsyncSession,
    *,
    customer_id: UUID,
    quoted_lines: list[dict[str, Any]],
    today: date | None = None,
) -> tuple[int, list[str]]:
    ref = today or datetime.now(UTC).date()
    active_credits = list(
        (
            await db.execute(
                select(SampleCredit).where(
                    SampleCredit.customer_id == customer_id,
                    SampleCredit.status == "active",
                    SampleCredit.valid_until >= ref,
                )
            )
        )
        .scalars()
        .all()
    )
    if not active_credits:
        return 0, []

    sku_codes = [str(ln["skuCode"]) for ln in quoted_lines]
    skus = list((await db.execute(select(Sku).where(Sku.sku_code.in_(sku_codes)))).scalars().all())
    sku_id_by_code = {s.sku_code: s.id for s in skus}

    total_credit = 0
    notes: list[str] = []
    used_credit_ids: set[UUID] = set()
    for ln in quoted_lines:
        sid = sku_id_by_code.get(str(ln["skuCode"]))
        if sid is None:
            continue
        for sc in active_credits:
            if sc.id in used_credit_ids or sc.full_sku_id != sid:
                continue
            line_tot = int(ln["lineTotalPaise"])
            applicable = min(sc.amount_paise, line_tot)
            if applicable > 0:
                total_credit += applicable
                used_credit_ids.add(sc.id)
                notes.append(f"Sample credit -₹{applicable // 100}")
                break
    return total_credit, notes


async def get_avoid_ingredients(db: AsyncSession, customer_id: UUID) -> list[str]:
    prof = await db.scalar(
        select(CustomerProfile).where(CustomerProfile.customer_id == customer_id)
    )
    if prof is None:
        return []
    beauty = prof.beauty or {}
    raw = beauty.get("avoidIngredients") or []
    return [str(x).strip().lower() for x in raw if str(x).strip()]


async def update_avoid_ingredients(
    db: AsyncSession, *, customer_id: UUID, ingredients: list[str]
) -> list[str]:
    norm = list(dict.fromkeys(str(x).strip().lower() for x in ingredients if str(x).strip()))
    prof = await db.scalar(
        select(CustomerProfile).where(CustomerProfile.customer_id == customer_id)
    )
    if prof is None:
        prof = CustomerProfile(customer_id=customer_id, beauty={"avoidIngredients": norm})
        db.add(prof)
    else:
        beauty = dict(prof.beauty or {})
        beauty["avoidIngredients"] = norm
        prof.beauty = beauty
    await db.flush()
    return norm


async def allocate_beauty_batches_for_order(
    db: AsyncSession,
    *,
    order_id: UUID,
    warehouse_code: str,
    today: date | None = None,
) -> int:
    """FEFO batch allocation for beauty order items, excluding batches below minShelfLifeDays."""
    from app.models.orders import OrderItem

    ref_today = today or today_ist()
    cfg = await _get_beauty_settings(db)
    min_shelf_days = int(cfg["beauty.minShelfLifeDays"])
    require_qc = bool(cfg["beauty.requireBatchQcBeforeSale"])
    cutoff = ref_today + timedelta(days=min_shelf_days)

    rows = (
        await db.execute(
            select(OrderItem, Sku, Product)
            .join(Sku, Sku.id == OrderItem.sku_id)
            .join(Product, Product.id == Sku.product_id)
            .where(OrderItem.order_id == order_id, Product.department == "beauty")
        )
    ).all()
    if not rows:
        return 0

    created = 0
    for oi, sku, _prod in rows:
        existing = await db.scalar(
            select(OrderItemBatch.id).where(OrderItemBatch.order_item_id == oi.id)
        )
        if existing is not None:
            continue
        sl = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == sku.id,
                StockLevel.warehouse_code == warehouse_code,
            )
        )
        if sl is None:
            continue
        batches = (
            await db.scalars(
                select(StockBatch)
                .where(
                    StockBatch.stock_level_id == sl.id,
                    StockBatch.qty > 0,
                    StockBatch.status == "active",
                    (StockBatch.expiry_date.is_(None)) | (StockBatch.expiry_date >= cutoff),
                )
                .order_by(StockBatch.expiry_date.asc().nullslast())
            )
        ).all()
        if require_qc and batches:
            batch_ids = [b.id for b in batches]
            qc_rows = (
                await db.scalars(
                    select(BatchQcCheck).where(
                        BatchQcCheck.stock_batch_id.in_(batch_ids),
                        BatchQcCheck.seal_ok.is_(True),
                        BatchQcCheck.packaging_ok.is_(True),
                        BatchQcCheck.expiry_label_matches.is_(True),
                    )
                )
            ).all()
            ok_ids = {q.stock_batch_id for q in qc_rows}
            batches = [b for b in batches if b.id in ok_ids]

        remaining = oi.qty_ordered
        for b in batches:
            if remaining <= 0:
                break
            take = min(remaining, b.qty)
            if take <= 0:
                continue
            db.add(OrderItemBatch(order_item_id=oi.id, stock_batch_id=b.id, qty=take))
            created += 1
            remaining -= take

    if created:
        await db.flush()
    return created


async def get_order_beauty_batches(
    db: AsyncSession, order_id: UUID
) -> dict[UUID, list[dict[str, Any]]]:
    """Return batch/expiry/seal info keyed by order_item_id for an order."""
    from app.models.orders import OrderItem

    rows = (
        await db.execute(
            select(OrderItemBatch, StockBatch)
            .join(OrderItem, OrderItem.id == OrderItemBatch.order_item_id)
            .join(StockBatch, StockBatch.id == OrderItemBatch.stock_batch_id)
            .where(OrderItem.order_id == order_id)
            .order_by(StockBatch.expiry_date.asc().nullslast())
        )
    ).all()
    if not rows:
        return {}

    batch_ids = list({b.id for _, b in rows})
    qc_rows = (
        await db.scalars(
            select(BatchQcCheck)
            .where(BatchQcCheck.stock_batch_id.in_(batch_ids))
            .order_by(BatchQcCheck.checked_at.desc())
        )
    ).all()
    latest_qc: dict[UUID, BatchQcCheck] = {}
    for q in qc_rows:
        if q.stock_batch_id not in latest_qc:
            latest_qc[q.stock_batch_id] = q

    out: dict[UUID, list[dict[str, Any]]] = {}
    for oib, b in rows:
        qc = latest_qc.get(b.id)
        out.setdefault(oib.order_item_id, []).append(
            {
                "batchNo": b.batch_no,
                "expiryDate": b.expiry_date.isoformat() if b.expiry_date else None,
                "qty": oib.qty,
                "sealChecked": bool(qc and qc.seal_ok),
            }
        )
    return out


def _serialize_conflict(c: BeautyActiveConflict) -> dict[str, Any]:
    return {
        "id": str(c.id),
        "activeA": c.active_a,
        "activeB": c.active_b,
        "severity": c.severity,
        "note": c.note,
        "source": c.source,
        "active": c.active,
    }


async def list_active_conflicts(
    db: AsyncSession, *, active_only: bool = False
) -> list[dict[str, Any]]:
    stmt = select(BeautyActiveConflict).order_by(
        BeautyActiveConflict.active_a, BeautyActiveConflict.active_b
    )
    if active_only:
        stmt = stmt.where(BeautyActiveConflict.active.is_(True))
    rows = (await db.scalars(stmt)).all()
    return [_serialize_conflict(r) for r in rows]


async def upsert_active_conflict(
    db: AsyncSession,
    *,
    active_a: str,
    active_b: str,
    severity: str,
    note: str,
    source: str = "general_guidance",
    active: bool = True,
    actor_employee_id: str,
) -> dict[str, Any]:
    a_norm, b_norm = sorted([active_a.strip().lower(), active_b.strip().lower()])
    if not a_norm or not b_norm or a_norm == b_norm:
        raise AppError("VALIDATION_ERROR", "Provide two distinct actives", http_status=422)
    row = await db.scalar(
        select(BeautyActiveConflict).where(
            BeautyActiveConflict.active_a == a_norm,
            BeautyActiveConflict.active_b == b_norm,
        )
    )
    if row is None:
        row = BeautyActiveConflict(
            active_a=a_norm,
            active_b=b_norm,
            severity=severity,
            note=note.strip(),
            source=source.strip() or "general_guidance",
            active=active,
        )
        db.add(row)
    else:
        row.severity = severity
        row.note = note.strip()
        row.source = source.strip() or row.source
        row.active = active
    await db.flush()
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_employee_id,
            actor_role="admin",
            action="beauty.active_conflict.upsert",
            entity="active_conflict",
            entity_code=str(row.id),
            before_state=None,
            after_state=json.dumps(_serialize_conflict(row)),
            reason=f"{a_norm}+{b_norm}",
        )
    )
    await db.commit()
    return _serialize_conflict(row)


async def delete_active_conflict(
    db: AsyncSession, *, conflict_id: UUID, actor_employee_id: str
) -> dict[str, Any]:
    row = await db.get(BeautyActiveConflict, conflict_id)
    if row is None:
        raise AppError("NOT_FOUND", "Active conflict not found", http_status=404)
    before = _serialize_conflict(row)
    await db.delete(row)
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_employee_id,
            actor_role="admin",
            action="beauty.active_conflict.delete",
            entity="active_conflict",
            entity_code=str(conflict_id),
            before_state=json.dumps(before),
            after_state=None,
            reason="deleted",
        )
    )
    await db.commit()
    return {"deleted": True}
