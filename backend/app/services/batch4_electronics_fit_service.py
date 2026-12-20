from __future__ import annotations

import re
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models.batch4 import CustomerProfile, UseCaseRule
from app.models.catalogue import Product


class UseCaseRuleIn(BaseModel):
    label: str = Field(..., min_length=2, max_length=120)
    minRamGb: int | None = Field(default=None, ge=1, le=256)
    minBatteryHours: int | None = Field(default=None, ge=1, le=100)
    requiresDedicatedGpu: bool = False
    minRefreshHz: int | None = Field(default=None, ge=30, le=360)
    notes: str = Field(default="", max_length=500)


class ElectronicsFitIn(BaseModel):
    slugs: list[str] = Field(..., min_length=1, max_length=50)
    uses: list[str] = Field(default_factory=list, max_length=6)


def _serialize_rule(r: UseCaseRule) -> dict[str, Any]:
    return {
        "id": str(r.id),
        "useCase": r.use_case,
        "label": r.label,
        "minRamGb": r.min_ram_gb,
        "minBatteryHours": r.min_battery_hours,
        "requiresDedicatedGpu": r.requires_dedicated_gpu,
        "minRefreshHz": r.min_refresh_hz,
        "notes": r.notes,
    }


async def list_use_case_rules(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (await db.scalars(select(UseCaseRule).order_by(UseCaseRule.use_case.asc()))).all()
    return [_serialize_rule(r) for r in rows]


async def upsert_use_case_rule(
    db: AsyncSession, *, use_case: str, payload: UseCaseRuleIn
) -> dict[str, Any]:
    key = use_case.strip().lower()
    rule = await db.scalar(select(UseCaseRule).where(UseCaseRule.use_case == key))
    if rule is None:
        rule = UseCaseRule(
            use_case=key,
            label=payload.label.strip(),
            min_ram_gb=payload.minRamGb,
            min_battery_hours=payload.minBatteryHours,
            requires_dedicated_gpu=payload.requiresDedicatedGpu,
            min_refresh_hz=payload.minRefreshHz,
            notes=payload.notes.strip(),
        )
        db.add(rule)
    else:
        rule.label = payload.label.strip()
        rule.min_ram_gb = payload.minRamGb
        rule.min_battery_hours = payload.minBatteryHours
        rule.requires_dedicated_gpu = payload.requiresDedicatedGpu
        rule.min_refresh_hz = payload.minRefreshHz
        rule.notes = payload.notes.strip()
    await db.commit()
    await db.refresh(rule)
    return _serialize_rule(rule)


def _extract_specs(prod: Product) -> dict[str, Any]:
    attrs = prod.attrs_json or {}
    raw_specs = attrs.get("specs")
    specs: dict[str, Any] = raw_specs if isinstance(raw_specs, dict) else {}
    blob = f"{prod.name} {prod.description} {' '.join(prod.highlights or [])}".lower()

    ram_gb = attrs.get("ramGb") or specs.get("ramGb")
    if ram_gb is None:
        m = re.search(r"(\d+)\s*gb\s*(?:ram|memory|unified)?", blob)
        if m:
            ram_gb = int(m.group(1))

    battery_hours = attrs.get("batteryHours") or specs.get("batteryHours")
    if battery_hours is None:
        m = re.search(r"(\d+)\s*(?:hr|hrs|hour|hours)\s*(?:battery)?", blob)
        if m:
            battery_hours = int(m.group(1))

    refresh_hz = attrs.get("refreshHz") or specs.get("refreshHz")
    if refresh_hz is None:
        m = re.search(r"(\d+)\s*hz", blob)
        if m:
            refresh_hz = int(m.group(1))

    dedicated_gpu = bool(
        attrs.get("dedicatedGpu")
        or specs.get("dedicatedGpu")
        or any(k in blob for k in ("rtx", "gtx", "radeon", "dedicated gpu", "gpu"))
    )

    return {
        "ramGb": int(ram_gb) if isinstance(ram_gb, (int, float)) else None,
        "batteryHours": int(battery_hours) if isinstance(battery_hours, (int, float)) else None,
        "refreshHz": int(refresh_hz) if isinstance(refresh_hz, (int, float)) else None,
        "dedicatedGpu": dedicated_gpu,
    }


async def evaluate_electronics_fit(
    db: AsyncSession,
    *,
    payload: ElectronicsFitIn,
    customer_id: UUID | None = None,
) -> list[dict[str, Any]]:
    uses = [u.strip().lower() for u in payload.uses if u.strip()]
    if not uses and customer_id is not None:
        prof = await db.get(CustomerProfile, customer_id)
        if prof and isinstance((prof.device_use or {}).get("uses"), list):
            uses = [str(u).strip().lower() for u in prof.device_use["uses"] if str(u).strip()]

    rules = {r.use_case: r for r in (await db.scalars(select(UseCaseRule))).all()}
    prods = {
        p.slug: p
        for p in (await db.scalars(select(Product).where(Product.slug.in_(payload.slugs)))).all()
    }
    if not prods and payload.slugs:
        raise AppError("NOT_FOUND", "No matching products found", http_status=404)

    results: list[dict[str, Any]] = []
    for slug in payload.slugs:
        prod = prods.get(slug)
        if prod is None:
            results.append({"slug": slug, "verdict": "unknown", "score": 0, "reasons": []})
            continue
        if not uses:
            results.append(
                {
                    "slug": slug,
                    "verdict": "unknown",
                    "score": 0,
                    "reasons": ["Select your daily uses to check fit"],
                }
            )
            continue

        specs = _extract_specs(prod)
        fails = 0
        checks = 0
        reasons: list[str] = []

        for u in uses:
            rule = rules.get(u)
            if rule is None:
                continue
            if rule.min_ram_gb is not None and specs["ramGb"] is not None:
                checks += 1
                if specs["ramGb"] < rule.min_ram_gb:
                    fails += 1
                    reasons.append(
                        f"{specs['ramGb']}GB RAM below {rule.min_ram_gb}GB for {rule.label}"
                    )
                else:
                    reasons.append(f"{specs['ramGb']}GB RAM great for {rule.label}")
            if rule.min_battery_hours is not None and specs["batteryHours"] is not None:
                checks += 1
                if specs["batteryHours"] < rule.min_battery_hours:
                    fails += 1
                    reasons.append(
                        f"{specs['batteryHours']}h battery below "
                        f"{rule.min_battery_hours}h for {rule.label}"
                    )
                else:
                    reasons.append(f"{specs['batteryHours']}h battery fits {rule.label}")
            if rule.requires_dedicated_gpu:
                checks += 1
                if not specs["dedicatedGpu"]:
                    fails += 1
                    reasons.append(f"No dedicated GPU for {rule.label}")
                else:
                    reasons.append(f"Dedicated graphics supports {rule.label}")
            if rule.min_refresh_hz is not None and specs["refreshHz"] is not None:
                checks += 1
                if specs["refreshHz"] < rule.min_refresh_hz:
                    fails += 1
                    reasons.append(
                        f"{specs['refreshHz']}Hz below {rule.min_refresh_hz}Hz for {rule.label}"
                    )

        if checks == 0:
            verdict = "ok"
            score = 70
            reasons = ["Compatible with general daily use"]
        elif fails == 0:
            verdict = "great"
            score = 95
        elif fails == 1 and checks >= 2:
            verdict = "ok"
            score = 65
        else:
            verdict = "not_ideal"
            score = 35

        results.append(
            {
                "slug": slug,
                "verdict": verdict,
                "score": score,
                "reasons": reasons[:3],
            }
        )
    return results
