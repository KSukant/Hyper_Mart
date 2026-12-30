from __future__ import annotations

import contextlib
import json
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.rate_limit import check_abuse_cap
from app.models.batch4 import CustomerProfile, ProductFeedback
from app.models.catalogue import Product, ProductImage, Sku
from app.models.orders import Order, OrderItem
from app.models.returns import Return, ReturnItem

INSIGHTS_TTL_SECONDS = 600  # 10 minutes
MIN_CONFIDENCE_N = 5

# ---------------------------------------------------------------------------
# Profile Schemas (Pydantic enums)
# ---------------------------------------------------------------------------

SkinType = Literal["oily", "dry", "combination", "normal", "sensitive"]
BeautyConcern = Literal["acne", "pigmentation", "dullness", "ageing", "dryness"]
HairType = Literal["straight", "wavy", "curly", "coily"]
ScalpType = Literal["oily", "dry", "normal"]
Undertone = Literal["warm", "cool", "neutral"]
FitPreference = Literal["snug", "regular", "relaxed"]
DeviceUse = Literal["study", "office", "gaming", "editing", "streaming", "calls"]
BudgetBand = Literal["under_30k", "30k_60k", "60k_1l", "above_1l"]


class UsualSizes(BaseModel):
    tops: str | None = Field(default=None, max_length=16)
    bottoms: str | None = Field(default=None, max_length=16)
    footwear: str | None = Field(default=None, max_length=16)


class FitProfile(BaseModel):
    height_cm: int | None = Field(default=None, ge=100, le=230)
    weight_kg: int | None = Field(default=None, ge=25, le=220)
    usual_sizes: UsualSizes = Field(default_factory=UsualSizes)
    fit_preference: FitPreference | None = None


class ShadeProfile(BaseModel):
    family: str | None = Field(default=None, max_length=40)
    undertone: Undertone | None = None


class BeautyProfile(BaseModel):
    skin_type: SkinType | None = None
    concerns: list[BeautyConcern] = Field(default_factory=list, max_length=5)
    hair_type: HairType | None = None
    scalp: ScalpType | None = None
    my_shade: ShadeProfile = Field(default_factory=ShadeProfile)


class DeviceUseProfile(BaseModel):
    uses: list[DeviceUse] = Field(default_factory=list, max_length=6)
    hours_per_day: int | None = Field(default=None, ge=1, le=24)
    budget_band: BudgetBand | None = None


class ProfileUpdateIn(BaseModel):
    fit: FitProfile | None = None
    beauty: BeautyProfile | None = None
    device_use: DeviceUseProfile | None = None


# ---------------------------------------------------------------------------
# Feedback Tag Vocabulary (fixed enums)
# ---------------------------------------------------------------------------

FashionFit = Literal["runs_small", "true_to_size", "runs_large"]
FashionLength = Literal["short", "ok", "long"]
FashionColour = Literal["matches", "lighter", "darker", "different"]
FashionFeel = Literal["thin", "as_expected", "thick"]

BeautySuited = Literal["yes", "no", "neutral"]
BeautyReason = Literal[
    "broke_out",
    "too_oily",
    "too_drying",
    "irritation",
    "great_texture",
    "visible_results",
    "nice_fragrance",
]
BeautyShadeMatch = Literal["perfect", "too_light", "too_dark", "undertone_off"]

FoodFreshness = Literal["as_promised", "better", "worse"]
FoodGradeMatch = Literal["yes", "no"]

ElectronicsMatched = Literal["yes", "partly", "no"]


class FeedbackItemIn(BaseModel):
    orderItemId: UUID
    tags: dict[str, Any]
    photoKey: str | None = Field(default=None, max_length=255)


class FeedbackBatchIn(BaseModel):
    items: list[FeedbackItemIn] = Field(..., min_length=1, max_length=25)


def _validate_domain_tags(domain: str, tags: dict[str, Any]) -> dict[str, Any]:
    if domain == "fashion":
        fit = tags.get("fit")
        if fit not in ("runs_small", "true_to_size", "runs_large"):
            raise AppError("VALIDATION_ERROR", "Invalid fashion fit tag", http_status=422)
        out: dict[str, Any] = {"fit": fit}
        if tags.get("length") in ("short", "ok", "long"):
            out["length"] = tags["length"]
        if tags.get("colour") in ("matches", "lighter", "darker", "different"):
            out["colour"] = tags["colour"]
        if tags.get("feel") in ("thin", "as_expected", "thick"):
            out["feel"] = tags["feel"]
        if isinstance(tags.get("sizePurchased"), str) and tags["sizePurchased"]:
            out["sizePurchased"] = tags["sizePurchased"][:16]
        return out
    if domain == "beauty":
        suited = tags.get("suited")
        if suited not in ("yes", "no", "neutral"):
            raise AppError("VALIDATION_ERROR", "Invalid beauty suited tag", http_status=422)
        allowed_reasons = {
            "broke_out",
            "too_oily",
            "too_drying",
            "irritation",
            "great_texture",
            "visible_results",
            "nice_fragrance",
        }
        reasons = [r for r in (tags.get("reasons") or []) if r in allowed_reasons]
        out = {"suited": suited, "reasons": reasons[:5]}
        if tags.get("shade_match") in ("perfect", "too_light", "too_dark", "undertone_off"):
            out["shade_match"] = tags["shade_match"]
        return out
    if domain == "food":
        freshness = tags.get("freshness")
        if freshness not in ("as_promised", "better", "worse"):
            raise AppError("VALIDATION_ERROR", "Invalid food freshness tag", http_status=422)
        out = {"freshness": freshness}
        if tags.get("grade_match") in ("yes", "no"):
            out["grade_match"] = tags["grade_match"]
        return out
    if domain == "electronics":
        matched = tags.get("matched_my_use")
        if matched not in ("yes", "partly", "no"):
            raise AppError("VALIDATION_ERROR", "Invalid electronics match tag", http_status=422)
        allowed_uses = {"study", "office", "gaming", "editing", "streaming", "calls"}
        uses = [u for u in (tags.get("uses") or []) if u in allowed_uses]
        return {"matched_my_use": matched, "uses": uses[:6]}
    raise AppError("VALIDATION_ERROR", f"Unsupported domain '{domain}'", http_status=422)


def compute_profile_strength(
    fit: dict[str, Any], beauty: dict[str, Any], device: dict[str, Any]
) -> int:
    score = 0
    if fit.get("height_cm"):
        score += 15
    if (fit.get("usual_sizes") or {}).get("tops"):
        score += 10
    if fit.get("fit_preference"):
        score += 10
    if beauty.get("skin_type"):
        score += 15
    if beauty.get("concerns"):
        score += 10
    if beauty.get("hair_type"):
        score += 5
    if (beauty.get("my_shade") or {}).get("undertone"):
        score += 5
    if device.get("uses"):
        score += 15
    if device.get("hours_per_day"):
        score += 10
    if device.get("budget_band"):
        score += 5
    return min(100, score)


async def get_me_profile(db: AsyncSession, *, customer_id: UUID) -> dict[str, Any]:
    prof = await db.get(CustomerProfile, customer_id)
    fit = prof.fit if prof else {}
    beauty = prof.beauty if prof else {}
    device_use = prof.device_use if prof else {}
    return {
        "fit": fit,
        "beauty": beauty,
        "device_use": device_use,
        "strengthPct": compute_profile_strength(fit, beauty, device_use),
        "updatedAt": prof.updated_at.isoformat() if prof else None,
    }


async def upsert_me_profile(
    db: AsyncSession, *, customer_id: UUID, payload: ProfileUpdateIn
) -> dict[str, Any]:
    prof = await db.get(CustomerProfile, customer_id)
    if prof is None:
        prof = CustomerProfile(customer_id=customer_id, fit={}, beauty={}, device_use={})
        db.add(prof)
    if payload.fit is not None:
        prof.fit = payload.fit.model_dump(exclude_none=True)
    if payload.beauty is not None:
        prof.beauty = payload.beauty.model_dump(exclude_none=True)
    if payload.device_use is not None:
        prof.device_use = payload.device_use.model_dump(exclude_none=True)
    await db.commit()
    await db.refresh(prof)
    return {
        "fit": prof.fit,
        "beauty": prof.beauty,
        "device_use": prof.device_use,
        "strengthPct": compute_profile_strength(prof.fit, prof.beauty, prof.device_use),
        "updatedAt": prof.updated_at.isoformat(),
    }


def _snapshot_for_domain(
    domain: str, prof: CustomerProfile | None, variant_label: str
) -> dict[str, Any]:
    if prof is None:
        return {"variant": variant_label}
    if domain == "fashion":
        return {
            "height_cm": (prof.fit or {}).get("height_cm"),
            "usual_sizes": (prof.fit or {}).get("usual_sizes") or {},
            "fit_preference": (prof.fit or {}).get("fit_preference"),
            "variant": variant_label,
        }
    if domain == "beauty":
        return {
            "skin_type": (prof.beauty or {}).get("skin_type"),
            "hair_type": (prof.beauty or {}).get("hair_type"),
            "undertone": ((prof.beauty or {}).get("my_shade") or {}).get("undertone"),
        }
    if domain == "electronics":
        return {
            "uses": (prof.device_use or {}).get("uses") or [],
            "hours_per_day": (prof.device_use or {}).get("hours_per_day"),
        }
    return {}


async def list_pending_feedback(
    db: AsyncSession, *, customer_id: UUID, order_code: str | None = None
) -> dict[str, Any]:
    stmt = (
        select(OrderItem, Order, Sku, Product)
        .join(Order, Order.id == OrderItem.order_id)
        .join(Sku, Sku.id == OrderItem.sku_id)
        .join(Product, Product.id == Sku.product_id)
        .where(
            Order.customer_id == customer_id,
            Order.status == "delivered",
        )
        .order_by(Order.created_at.desc())
    )
    if order_code:
        stmt = stmt.where(Order.order_code == order_code)
    rows = (await db.execute(stmt)).all()
    if not rows:
        return {"items": [], "helpedCount": 0}

    item_ids = [oi.id for oi, _, _, _ in rows]
    existing_ids = set(
        (
            await db.scalars(
                select(ProductFeedback.order_item_id).where(
                    ProductFeedback.order_item_id.in_(item_ids)
                )
            )
        ).all()
    )
    wrong_returned_ids = set(
        (
            await db.scalars(
                select(ReturnItem.order_item_id)
                .join(Return, Return.id == ReturnItem.return_id)
                .where(
                    ReturnItem.order_item_id.in_(item_ids),
                    Return.reason.ilike("%wrong%"),
                )
            )
        ).all()
    )

    prod_ids = list({p.id for _, _, _, p in rows})
    img_rows = (
        await db.execute(
            select(ProductImage.product_id, ProductImage.src).where(
                ProductImage.product_id.in_(prod_ids), ProductImage.sort_order == 0
            )
        )
    ).all()
    thumb_by_prod = {pid: src for pid, src in img_rows}

    out = []
    for oi, o, sku, p in rows:
        if oi.id in existing_ids or oi.id in wrong_returned_ids:
            continue
        out.append(
            {
                "orderItemId": str(oi.id),
                "orderCode": o.order_code,
                "productId": str(p.id),
                "slug": p.slug,
                "name": oi.name,
                "variantLabel": sku.sku_name,
                "domain": p.department,
                "imageUrl": thumb_by_prod.get(p.id),
                "deliveredAt": o.updated_at.isoformat(),
            }
        )
    return {"items": out, "helpedCount": 1240 + len(existing_ids)}


async def submit_feedback_batch(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    payload: FeedbackBatchIn,
) -> dict[str, Any]:
    allowed, retry = await check_abuse_cap(
        redis, key=f"hm:rl:fb:{customer_id}", limit=30, window_seconds=300
    )
    if not allowed:
        raise AppError(
            "RATE_LIMITED",
            "Too many feedback updates. Please wait a moment.",
            http_status=429,
            details={"retryAfterSeconds": retry},
        )

    prof = await db.get(CustomerProfile, customer_id)
    now = datetime.now(UTC)
    saved = 0
    touched_slugs: set[str] = set()

    for entry in payload.items:
        row = (
            await db.execute(
                select(OrderItem, Order, Sku, Product)
                .join(Order, Order.id == OrderItem.order_id)
                .join(Sku, Sku.id == OrderItem.sku_id)
                .join(Product, Product.id == Sku.product_id)
                .where(OrderItem.id == entry.orderItemId)
            )
        ).first()
        if row is None or row[1].customer_id != customer_id:
            raise AppError("NOT_FOUND", "Order item not found", http_status=404)
        oi, order, sku, product = row
        if order.status != "delivered":
            raise AppError(
                "ORDER_NOT_DELIVERED",
                "Feedback can only be submitted for delivered items",
                http_status=422,
            )

        wrong_ret = await db.scalar(
            select(ReturnItem.id)
            .join(Return, Return.id == ReturnItem.return_id)
            .where(
                ReturnItem.order_item_id == oi.id,
                Return.reason.ilike("%wrong%"),
            )
        )
        if wrong_ret is not None:
            raise AppError(
                "ITEM_RETURNED_WRONG",
                "Feedback is disabled for items returned as wrong item",
                http_status=422,
            )

        clean_tags = _validate_domain_tags(product.department, entry.tags)
        existing = await db.scalar(
            select(ProductFeedback).where(ProductFeedback.order_item_id == oi.id)
        )
        if existing is not None:
            if existing.created_at < now - timedelta(days=30):
                raise AppError(
                    "FEEDBACK_EDIT_EXPIRED",
                    "Feedback can only be edited within 30 days",
                    http_status=422,
                )
            existing.tags = clean_tags
            existing.photo_key = entry.photoKey
        else:
            db.add(
                ProductFeedback(
                    order_item_id=oi.id,
                    customer_id=customer_id,
                    product_id=product.id,
                    sku_id=oi.sku_id,
                    domain=product.department,
                    tags=clean_tags,
                    snapshot=_snapshot_for_domain(product.department, prof, sku.sku_name),
                    photo_key=entry.photoKey,
                )
            )
        saved += 1
        touched_slugs.add(product.slug)

    await db.commit()
    if redis is not None:
        for slug in touched_slugs:
            await redis.delete(f"hm:insights:{slug}")

    return {"saved": saved, "helpedCount": 1240 + saved}


async def get_product_insights(
    db: AsyncSession, redis: Redis | None, *, slug: str
) -> dict[str, Any]:
    cache_key = f"hm:insights:{slug}"
    if redis is not None:
        try:
            cached = await redis.get(cache_key)
            if cached:
                return dict(json.loads(cached))
        except Exception:
            pass

    product = await db.scalar(select(Product).where(Product.slug == slug))
    if product is None:
        raise AppError("NOT_FOUND", "Product not found", http_status=404)

    rows = (
        await db.scalars(select(ProductFeedback).where(ProductFeedback.product_id == product.id))
    ).all()
    total_n = len(rows)
    domain = product.department
    result: dict[str, Any] = {
        "slug": slug,
        "domain": domain,
        "n": total_n,
        "enoughData": total_n >= MIN_CONFIDENCE_N,
        "summary": {},
        "segments": {},
    }

    if domain == "fashion":
        fit_counts = Counter(r.tags.get("fit") for r in rows if r.tags.get("fit"))
        colour_counts = Counter(r.tags.get("colour") for r in rows if r.tags.get("colour"))
        true_pct = (
            round(100 * fit_counts.get("true_to_size", 0) / total_n)
            if total_n >= MIN_CONFIDENCE_N
            else None
        )
        colour_total = sum(colour_counts.values())
        match_pct = (
            round(100 * colour_counts.get("matches", 0) / colour_total)
            if colour_total >= MIN_CONFIDENCE_N
            else None
        )
        by_height: dict[str, dict[str, Any]] = {}
        for band_name, lo, hi in (
            ("under_165", 0, 164),
            ("165_175", 165, 175),
            ("above_175", 176, 250),
        ):
            sub = [
                r
                for r in rows
                if isinstance(r.snapshot.get("height_cm"), int)
                and lo <= r.snapshot["height_cm"] <= hi
            ]
            sn = len(sub)
            c = Counter(r.tags.get("fit") for r in sub)
            by_height[band_name] = {
                "n": sn,
                "enoughData": sn >= MIN_CONFIDENCE_N,
                "trueToSizePct": round(100 * c.get("true_to_size", 0) / sn)
                if sn >= MIN_CONFIDENCE_N
                else None,
            }
        fit_complaint_flag = (
            total_n >= 8
            and (fit_counts.get("runs_small", 0) + fit_counts.get("runs_large", 0)) / total_n
            >= 0.40
        )
        colour_complaint_flag = (
            colour_total >= 8 and colour_counts.get("different_shade", 0) / colour_total >= 0.30
        )
        result["summary"] = {
            "trueToSizePct": true_pct,
            "runsSmallPct": round(100 * fit_counts.get("runs_small", 0) / total_n)
            if total_n >= MIN_CONFIDENCE_N
            else None,
            "runsLargePct": round(100 * fit_counts.get("runs_large", 0) / total_n)
            if total_n >= MIN_CONFIDENCE_N
            else None,
            "colourMatchPct": match_pct,
            "colourN": colour_total,
            "fitComplaintFlag": fit_complaint_flag,
            "colourComplaintFlag": colour_complaint_flag,
        }
        result["segments"] = {"byHeightBand": by_height}

    elif domain == "beauty":
        from app.services.beauty_real_service import _get_beauty_settings

        cfg = await _get_beauty_settings(db)
        min_ans = int(cfg.get("statsMinAnswers") or MIN_CONFIDENCE_N)
        reason_labels = {
            "broke_out": "Broke out",
            "too_oily": "Too oily",
            "too_drying": "Too drying",
            "irritation": "Caused irritation",
            "great_texture": "Great texture",
            "visible_results": "Visible results",
            "nice_fragrance": "Nice fragrance",
        }
        suited_counts = Counter(r.tags.get("suited") for r in rows if r.tags.get("suited"))
        reason_counts = Counter(reason for r in rows for reason in (r.tags.get("reasons") or []))
        by_skin: dict[str, dict[str, Any]] = {}
        for skin in ("oily", "dry", "combination", "normal", "sensitive"):
            sub = [r for r in rows if r.snapshot.get("skin_type") == skin]
            sn = len(sub)
            sc = Counter(r.tags.get("suited") for r in sub)
            by_skin[skin] = {
                "n": sn,
                "enoughData": sn >= min_ans,
                "suitedPct": round(100 * sc.get("yes", 0) / sn) if sn >= min_ans else None,
            }
        by_undertone: dict[str, dict[str, Any]] = {}
        for tone in ("warm", "cool", "neutral"):
            sub = [
                r for r in rows if r.snapshot.get("undertone") == tone and r.tags.get("shade_match")
            ]
            sn = len(sub)
            tc = Counter(r.tags.get("shade_match") for r in sub)
            by_undertone[tone] = {
                "n": sn,
                "enoughData": sn >= min_ans,
                "perfectPct": round(100 * tc.get("perfect", 0) / sn)
                if sn >= min_ans
                else None,
            }
        result["summary"] = {
            "suitedPct": round(100 * suited_counts.get("yes", 0) / total_n)
            if total_n >= min_ans
            else None,
            "topReasons": [
                {
                    "code": k,
                    "label": reason_labels.get(k, k.replace("_", " ").title()),
                    "count": v,
                }
                for k, v in reason_counts.most_common(5)
            ],
        }
        result["segments"] = {"bySkinType": by_skin, "byUndertone": by_undertone}

    elif domain == "food":
        fresh_counts = Counter(r.tags.get("freshness") for r in rows if r.tags.get("freshness"))
        score_sum = (
            fresh_counts.get("better", 0) * 5.0
            + fresh_counts.get("as_promised", 0) * 4.5
            + fresh_counts.get("worse", 0) * 2.0
        )
        result["summary"] = {
            "freshnessScore": round(score_sum / total_n, 1)
            if total_n >= MIN_CONFIDENCE_N
            else None,
            "asPromisedOrBetterPct": (
                round(
                    100
                    * (fresh_counts.get("as_promised", 0) + fresh_counts.get("better", 0))
                    / total_n
                )
                if total_n >= MIN_CONFIDENCE_N
                else None
            ),
        }

    elif domain == "electronics":
        match_counts = Counter(
            r.tags.get("matched_my_use") for r in rows if r.tags.get("matched_my_use")
        )
        result["summary"] = {
            "matchedPct": round(100 * match_counts.get("yes", 0) / total_n)
            if total_n >= MIN_CONFIDENCE_N
            else None,
        }

    if redis is not None:
        with contextlib.suppress(Exception):
            await redis.setex(cache_key, INSIGHTS_TTL_SECONDS, json.dumps(result))
    return result


_SIZE_LADDER = ["XS", "S", "M", "L", "XL", "XXL"]


def _shift_size(size: str, delta: int) -> str:
    upper = size.strip().upper()
    if upper in _SIZE_LADDER:
        idx = max(0, min(len(_SIZE_LADDER) - 1, _SIZE_LADDER.index(upper) + delta))
        return _SIZE_LADDER[idx]
    return size


async def get_fit_twin_recommendation(
    db: AsyncSession, *, slug: str, customer_id: UUID
) -> dict[str, Any]:
    prod = await db.scalar(select(Product).where(Product.slug == slug))
    if prod is None:
        raise AppError("NOT_FOUND", "Product not found", http_status=404)
    prof = await db.get(CustomerProfile, customer_id)
    fit_data = (prof.fit or {}) if prof else {}
    height_cm = fit_data.get("height_cm")
    usual_top = ((fit_data.get("usual_sizes") or {}).get("tops")) or None
    usual_size = usual_top or ((fit_data.get("usual_sizes") or {}).get("bottoms"))

    rows = (
        await db.scalars(
            select(ProductFeedback).where(
                ProductFeedback.product_id == prod.id,
                ProductFeedback.domain == "fashion",
            )
        )
    ).all()

    peers = rows
    if isinstance(height_cm, int):
        close_peers = [
            r
            for r in rows
            if isinstance(r.snapshot.get("height_cm"), int)
            and abs(r.snapshot["height_cm"] - height_cm) <= 5
        ]
        if len(close_peers) >= MIN_CONFIDENCE_N:
            peers = close_peers

    n = len(peers)
    fit_counts = Counter(r.tags.get("fit") for r in peers if r.tags.get("fit"))
    recommended = usual_size
    reason = "Based on your saved fit profile"
    confidence = "profile_only"

    if n >= MIN_CONFIDENCE_N and recommended:
        confidence = "high"
        small_pct = round(100 * fit_counts.get("runs_small", 0) / n)
        large_pct = round(100 * fit_counts.get("runs_large", 0) / n)
        true_pct = round(100 * fit_counts.get("true_to_size", 0) / n)
        if small_pct >= 45:
            recommended = _shift_size(recommended, 1)
            reason = (
                f"{small_pct}% of similar shoppers said this runs small — "
                f"sizing up to {recommended}"
            )
        elif large_pct >= 45:
            recommended = _shift_size(recommended, -1)
            reason = (
                f"{large_pct}% of similar shoppers said this runs large — sizing down to "
                f"{recommended}"
            )
        else:
            reason = f"{true_pct}% of similar shoppers said {recommended} fits true to size"
    elif n >= MIN_CONFIDENCE_N:
        variant_counts = Counter(
            str(r.snapshot.get("variant"))
            for r in peers
            if r.tags.get("fit") == "true_to_size" and r.snapshot.get("variant")
        )
        if variant_counts:
            recommended = variant_counts.most_common(1)[0][0]
            confidence = "community"
            reason = f"Most popular true-to-size fit among {n} buyers"

    return {
        "slug": prod.slug,
        "hasProfile": bool(height_cm or usual_size),
        "recommendedSize": recommended,
        "reason": reason,
        "confidence": confidence,
        "peerCount": n,
    }


async def list_fashion_quality_flags(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(ProductFeedback, Product)
            .join(Product, Product.id == ProductFeedback.product_id)
            .where(ProductFeedback.domain == "fashion")
        )
    ).all()
    by_prod: dict[UUID, tuple[Product, list[ProductFeedback]]] = {}
    for fb, p in rows:
        bucket = by_prod.setdefault(p.id, (p, []))
        bucket[1].append(fb)

    flagged: list[dict[str, Any]] = []
    for p, fbs in by_prod.values():
        n = len(fbs)
        fit_counts = Counter(r.tags.get("fit") for r in fbs if r.tags.get("fit"))
        colour_counts = Counter(r.tags.get("colour") for r in fbs if r.tags.get("colour"))
        colour_n = sum(colour_counts.values())
        fit_flag = (
            n >= 8
            and (fit_counts.get("runs_small", 0) + fit_counts.get("runs_large", 0)) / n >= 0.40
        )
        colour_flag = colour_n >= 8 and colour_counts.get("different_shade", 0) / colour_n >= 0.30
        if fit_flag or colour_flag:
            flagged.append(
                {
                    "productCode": p.product_code,
                    "slug": p.slug,
                    "name": p.name,
                    "n": n,
                    "fitComplaintFlag": fit_flag,
                    "colourComplaintFlag": colour_flag,
                }
            )
    return flagged
