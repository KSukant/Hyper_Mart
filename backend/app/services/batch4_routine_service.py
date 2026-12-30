from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models.batch4 import BeautyRoutine
from app.models.beauty_real import BeautyActiveConflict
from app.models.catalogue import Product, Sku
from app.models.identity import Customer
from app.models.shopping import Cart, CartItem

CLASH_PAIRS: list[tuple[str, str, str]] = [
    ("retinol", "aha", "Retinol + AHA can over-exfoliate; use on alternate nights."),
    ("retinol", "bha", "Retinol + BHA/Salicylic acid can irritate skin in the same session."),
    ("retinol", "vitamin_c", "Retinol + Vitamin C work best split between PM and AM."),
    ("retinol", "benzoyl_peroxide", "Benzoyl peroxide can deactivate retinol in the same step."),
    ("vitamin_c", "aha", "Vitamin C + AHA together may sting sensitive skin."),
    ("vitamin_c", "bha", "Vitamin C + BHA together may cause dryness or flushing."),
]

INGREDIENT_ALIASES: dict[str, str] = {
    "retinol": "retinol",
    "retinoid": "retinol",
    "aha": "aha",
    "glycolic": "aha",
    "lactic": "aha",
    "bha": "bha",
    "salicylic": "bha",
    "vitamin c": "vitamin_c",
    "ascorbic": "vitamin_c",
    "benzoyl peroxide": "benzoyl_peroxide",
}


def _normalize_ingredients(items: list[str]) -> set[str]:
    out: set[str] = set()
    for raw in items:
        low = raw.lower()
        for k, canon in INGREDIENT_ALIASES.items():
            if k in low:
                out.add(canon)
    return out


class RoutineStepIn(BaseModel):
    slot: str = Field(..., min_length=2, max_length=48)
    productSlug: str = Field(..., min_length=1, max_length=160)
    productName: str = Field(..., min_length=1, max_length=220)
    activeIngredients: list[str] = Field(default_factory=list, max_length=10)
    openedAt: str | None = None
    estDays: int = Field(default=45, ge=7, le=365)
    remind: bool = True
    autoAddToCart: bool = False


class RoutineItemAddIn(BaseModel):
    productSlug: str = Field(..., min_length=1, max_length=160)
    period: str = Field(default="AM", pattern="^(AM|PM|BOTH|am|pm|both)$")
    remind: bool = True
    autoAddToCart: bool = False


class RoutineUpdateIn(BaseModel):
    amSteps: list[RoutineStepIn] = Field(default_factory=list, max_length=8)
    pmSteps: list[RoutineStepIn] = Field(default_factory=list, max_length=8)
    autoOrder: bool = False


class RoutineCartCheckIn(BaseModel):
    slugs: list[str] = Field(default_factory=list, max_length=30)


async def _load_conflict_pairs(db: AsyncSession) -> list[tuple[str, str, str, str, str]]:
    rows = (
        await db.scalars(
            select(BeautyActiveConflict).where(BeautyActiveConflict.active.is_(True))
        )
    ).all()
    if not rows:
        return [(a, b, "caution", "general_guidance", msg) for a, b, msg in CLASH_PAIRS]
    return [(r.active_a, r.active_b, r.severity, r.source, r.note) for r in rows]


def _find_clashes(
    steps: list[dict[str, Any]],
    period: str,
    conflict_pairs: list[tuple[str, str, str, str, str]] | None = None,
) -> list[dict[str, str]]:
    present: dict[str, list[str]] = {}
    for st in steps:
        ings = _normalize_ingredients([str(x) for x in (st.get("activeIngredients") or [])])
        for ing in ings:
            present.setdefault(ing, []).append(str(st.get("productName") or st.get("productSlug")))

    pairs = (
        conflict_pairs
        if conflict_pairs is not None
        else [(a, b, "caution", "general_guidance", msg) for a, b, msg in CLASH_PAIRS]
    )
    warnings: list[dict[str, str]] = []
    for a, b, severity, source, msg in pairs:
        if a in present and b in present:
            warnings.append(
                {
                    "period": period,
                    "ingredients": f"{a} + {b}",
                    "severity": severity,
                    "source": source,
                    "message": msg,
                }
            )
    return warnings


def _enrich_steps(steps: list[dict[str, Any]], now: datetime) -> list[dict[str, Any]]:
    enriched: list[dict[str, Any]] = []
    for st in steps:
        est_days = int(st.get("estDays") or 45)
        days_remaining: int | None = None
        opened_raw = st.get("openedAt")
        if isinstance(opened_raw, str) and opened_raw:
            try:
                opened_dt = datetime.fromisoformat(opened_raw.replace("Z", "+00:00"))
                if opened_dt.tzinfo is None:
                    opened_dt = opened_dt.replace(tzinfo=UTC)
                elapsed = max(0, (now - opened_dt).days)
                days_remaining = max(0, est_days - elapsed)
            except ValueError:
                days_remaining = None
        enriched.append({**st, "daysRemaining": days_remaining})
    return enriched


def _serialize_routine(
    r: BeautyRoutine | None,
    now: datetime,
    conflict_pairs: list[tuple[str, str, str, str, str]] | None = None,
    running_low_days: int = 7,
) -> dict[str, Any]:
    am = _enrich_steps(list(r.am_steps or []) if r else [], now)
    pm = _enrich_steps(list(r.pm_steps or []) if r else [], now)
    clashes = _find_clashes(am, "AM", conflict_pairs) + _find_clashes(pm, "PM", conflict_pairs)
    low_stock = [
        {**st, "period": period}
        for period, lst in (("AM", am), ("PM", pm))
        for st in lst
        if st.get("daysRemaining") is not None and int(st["daysRemaining"]) <= running_low_days
    ]
    return {
        "amSteps": am,
        "pmSteps": pm,
        "autoOrder": bool(r.auto_order) if r else False,
        "clashes": clashes,
        "lowStock": low_stock,
        "updatedAt": r.updated_at.isoformat() if r else None,
    }


async def get_my_routine(db: AsyncSession, *, customer_id: UUID) -> dict[str, Any]:
    from app.services.beauty_real_service import _get_beauty_settings

    r = await db.get(BeautyRoutine, customer_id)
    pairs = await _load_conflict_pairs(db)
    cfg = await _get_beauty_settings(db)
    return _serialize_routine(
        r, datetime.now(UTC), pairs, int(cfg.get("runningLowDays") or 7)
    )


async def upsert_my_routine(
    db: AsyncSession, *, customer_id: UUID, payload: RoutineUpdateIn
) -> dict[str, Any]:
    from app.services.beauty_real_service import _get_beauty_settings

    r = await db.get(BeautyRoutine, customer_id)
    am = [s.model_dump() for s in payload.amSteps]
    pm = [s.model_dump() for s in payload.pmSteps]
    if r is None:
        r = BeautyRoutine(
            customer_id=customer_id,
            am_steps=am,
            pm_steps=pm,
            auto_order=payload.autoOrder,
        )
        db.add(r)
    else:
        r.am_steps = am
        r.pm_steps = pm
        r.auto_order = payload.autoOrder
    await db.commit()
    await db.refresh(r)
    pairs = await _load_conflict_pairs(db)
    cfg = await _get_beauty_settings(db)
    return _serialize_routine(
        r, datetime.now(UTC), pairs, int(cfg.get("runningLowDays") or 7)
    )


async def add_routine_item(
    db: AsyncSession, *, customer_id: UUID, payload: RoutineItemAddIn
) -> dict[str, Any]:
    from app.services.beauty_real_service import _get_beauty_settings

    prod = await db.scalar(
        select(Product).where(Product.slug == payload.productSlug, Product.department == "beauty")
    )
    if prod is None:
        raise AppError("NOT_FOUND", "Beauty product not found", http_status=404)

    attrs = prod.attrs_json or {}
    cfg = await _get_beauty_settings(db)
    est_days = int(
        attrs.get("estimatedDaysPerPack") or cfg.get("defaultDaysPerPack") or 45
    )
    actives = attrs.get("actives") or attrs.get("keyIngredients") or []
    step_slot = str(attrs.get("routineStep") or "Treatment")
    step_obj = {
        "slot": step_slot,
        "productSlug": prod.slug,
        "productName": prod.name,
        "activeIngredients": [str(x) for x in actives] if isinstance(actives, list) else [],
        "openedAt": datetime.now(UTC).isoformat(),
        "estDays": max(7, min(365, est_days)),
        "remind": payload.remind,
        "autoAddToCart": payload.autoAddToCart,
    }

    r = await db.get(BeautyRoutine, customer_id)
    if r is None:
        r = BeautyRoutine(customer_id=customer_id, am_steps=[], pm_steps=[], auto_order=False)
        db.add(r)

    period_u = payload.period.upper()
    am = list(r.am_steps or [])
    pm = list(r.pm_steps or [])
    if period_u in ("AM", "BOTH") and not any(x.get("productSlug") == prod.slug for x in am):
        am.append(step_obj)
    if period_u in ("PM", "BOTH") and not any(x.get("productSlug") == prod.slug for x in pm):
        pm.append(step_obj)
    r.am_steps = am
    r.pm_steps = pm
    await db.commit()
    await db.refresh(r)
    pairs = await _load_conflict_pairs(db)
    return _serialize_routine(
        r, datetime.now(UTC), pairs, int(cfg.get("runningLowDays") or 7)
    )


async def check_routine_cart_clashes(
    db: AsyncSession, *, customer_id: UUID, slugs: list[str]
) -> list[dict[str, str]]:
    r = await db.get(BeautyRoutine, customer_id)
    if r is None or not slugs:
        return []
    prods = (
        await db.scalars(
            select(Product).where(Product.slug.in_(slugs), Product.department == "beauty")
        )
    ).all()
    if not prods:
        return []

    cart_steps = []
    for p in prods:
        attrs = p.attrs_json or {}
        ings = attrs.get("actives") or attrs.get("keyIngredients") or []
        cart_steps.append(
            {
                "productSlug": p.slug,
                "productName": p.name,
                "activeIngredients": ings if isinstance(ings, list) else [],
            }
        )

    pairs = await _load_conflict_pairs(db)
    warnings: list[dict[str, str]] = []
    for period, existing in (("AM", r.am_steps or []), ("PM", r.pm_steps or [])):
        combined = list(existing) + cart_steps
        warnings.extend(_find_clashes(combined, period, pairs))
    return warnings


async def process_routine_low_stock_notifications(db: AsyncSession) -> int:
    """Enqueue running-low notifications and optional auto-add-to-cart (no auto-pay)."""
    from uuid import uuid4

    from app.services.beauty_real_service import _get_beauty_settings
    from app.services.notification_service import enqueue_event

    now = datetime.now(UTC)
    cfg = await _get_beauty_settings(db)
    low_days = int(cfg.get("runningLowDays") or 7)
    pairs = await _load_conflict_pairs(db)
    routines = (await db.scalars(select(BeautyRoutine))).all()
    sent = 0
    for r in routines:
        if r.last_notified_at and r.last_notified_at > now - timedelta(hours=24):
            continue
        ser = _serialize_routine(r, now, pairs, low_days)
        if not ser["lowStock"]:
            continue
        cust = await db.get(Customer, r.customer_id)
        if cust is None:
            continue

        remind_items = [st for st in ser["lowStock"] if st.get("remind", True)]
        auto_items = [st for st in ser["lowStock"] if st.get("autoAddToCart", False)]

        if remind_items:
            first = remind_items[0]
            await enqueue_event(
                db,
                event_type="routine.running_low",
                recipient_type="customer",
                recipient_id=cust.customer_code,
                link="/account/routine",
                data={
                    "message": (
                        f"Time to restock {first['productName']} "
                        f"(~{first['daysRemaining']} days left)."
                    )
                },
                channels=("in_app",),
                dedupe_key=f"routine.running_low:{cust.customer_code}:{uuid4().hex[:8]}",
                source="real",
                notif_type="routine_running_low",
            )
            sent += 1

        if auto_items:
            cart = await db.scalar(select(Cart).where(Cart.customer_id == cust.id))
            if cart is None:
                cart = Cart(customer_id=cust.id)
                db.add(cart)
                await db.flush()
            added_names: list[str] = []
            for st in auto_items:
                prod = await db.scalar(
                    select(Product).where(
                        Product.slug == st["productSlug"], Product.active.is_(True)
                    )
                )
                if prod is None:
                    continue
                sku = await db.scalar(
                    select(Sku)
                    .where(Sku.product_id == prod.id, Sku.active.is_(True))
                    .order_by(Sku.sku_code.asc())
                )
                if sku is None:
                    continue
                existing_ci = await db.scalar(
                    select(CartItem).where(
                        CartItem.cart_id == cart.id, CartItem.sku_id == sku.id
                    )
                )
                if existing_ci is None:
                    db.add(CartItem(cart_id=cart.id, sku_id=sku.id, qty=1, grade="A"))
                    added_names.append(prod.name)
            if added_names:
                await enqueue_event(
                    db,
                    event_type="routine.added_to_cart",
                    recipient_type="customer",
                    recipient_id=cust.customer_code,
                    link="/cart",
                    data={
                        "message": f"Added {', '.join(added_names)} to your cart for restock."
                    },
                    channels=("in_app",),
                    dedupe_key=f"routine.added_to_cart:{cust.customer_code}:{uuid4().hex[:8]}",
                    source="real",
                    notif_type="routine_added_to_cart",
                )
                sent += 1

        if remind_items or auto_items:
            r.last_notified_at = now
    if sent > 0:
        await db.commit()
    return sent
