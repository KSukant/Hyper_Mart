from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.batch4 import BeautyRoutine
from app.models.catalogue import Product
from app.models.identity import Customer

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


class RoutineUpdateIn(BaseModel):
    amSteps: list[RoutineStepIn] = Field(default_factory=list, max_length=8)
    pmSteps: list[RoutineStepIn] = Field(default_factory=list, max_length=8)
    autoOrder: bool = False


class RoutineCartCheckIn(BaseModel):
    slugs: list[str] = Field(default_factory=list, max_length=30)


def _find_clashes(steps: list[dict[str, Any]], period: str) -> list[dict[str, str]]:
    present: dict[str, list[str]] = {}
    for st in steps:
        ings = _normalize_ingredients([str(x) for x in (st.get("activeIngredients") or [])])
        for ing in ings:
            present.setdefault(ing, []).append(str(st.get("productName") or st.get("productSlug")))

    warnings: list[dict[str, str]] = []
    for a, b, msg in CLASH_PAIRS:
        if a in present and b in present:
            warnings.append(
                {
                    "period": period,
                    "ingredients": f"{a} + {b}",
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


def _serialize_routine(r: BeautyRoutine | None, now: datetime) -> dict[str, Any]:
    am = _enrich_steps(list(r.am_steps or []) if r else [], now)
    pm = _enrich_steps(list(r.pm_steps or []) if r else [], now)
    clashes = _find_clashes(am, "AM") + _find_clashes(pm, "PM")
    low_stock = [
        {**st, "period": period}
        for period, lst in (("AM", am), ("PM", pm))
        for st in lst
        if st.get("daysRemaining") is not None and int(st["daysRemaining"]) <= 5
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
    r = await db.get(BeautyRoutine, customer_id)
    return _serialize_routine(r, datetime.now(UTC))


async def upsert_my_routine(
    db: AsyncSession, *, customer_id: UUID, payload: RoutineUpdateIn
) -> dict[str, Any]:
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
    return _serialize_routine(r, datetime.now(UTC))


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
        ings = attrs.get("keyIngredients") or []
        cart_steps.append(
            {
                "productSlug": p.slug,
                "productName": p.name,
                "activeIngredients": ings if isinstance(ings, list) else [],
            }
        )

    warnings: list[dict[str, str]] = []
    for period, existing in (("AM", r.am_steps or []), ("PM", r.pm_steps or [])):
        combined = list(existing) + cart_steps
        warnings.extend(_find_clashes(combined, period))
    return warnings


async def process_routine_low_stock_notifications(db: AsyncSession) -> int:
    """Enqueue low-stock notifications for routines with <= 5 days remaining."""
    from uuid import uuid4

    from app.services.notification_service import enqueue_event

    now = datetime.now(UTC)
    routines = (await db.scalars(select(BeautyRoutine))).all()
    sent = 0
    for r in routines:
        if r.last_notified_at and r.last_notified_at > now - timedelta(hours=24):
            continue
        ser = _serialize_routine(r, now)
        if not ser["lowStock"]:
            continue
        cust = await db.get(Customer, r.customer_id)
        if cust is None:
            continue
        first = ser["lowStock"][0]
        await enqueue_event(
            db,
            event_type="routine.low_stock",
            recipient_type="customer",
            recipient_id=cust.customer_code,
            link="/account/routine",
            data={
                "message": (
                    f"Time to restock {first['productName']} (~{first['daysRemaining']} days left)."
                )
            },
            channels=("in_app",),
            dedupe_key=f"routine.low_stock:{cust.customer_code}:{uuid4().hex[:8]}",
            source="real",
            notif_type="routine_low_stock",
        )
        r.last_notified_at = now
        sent += 1
    if sent > 0:
        await db.commit()
    return sent
