from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models.catalogue import Price, Product, Sku
from app.models.governance import Setting

DEFAULT_TN_RATE_PAISE_PER_KWH = 750  # ₹7.50 / kWh


async def get_tn_electricity_rate(db: AsyncSession) -> int:
    row = await db.scalar(select(Setting).where(Setting.key == "tn_electricity_rate_paise_per_kwh"))
    if row and isinstance(row.value_json, dict) and isinstance(row.value_json.get("paise"), int):
        return int(row.value_json["paise"])
    return DEFAULT_TN_RATE_PAISE_PER_KWH


async def set_tn_electricity_rate(db: AsyncSession, *, paise_per_kwh: int) -> dict[str, int]:
    row = await db.scalar(select(Setting).where(Setting.key == "tn_electricity_rate_paise_per_kwh"))
    if row is None:
        row = Setting(
            key="tn_electricity_rate_paise_per_kwh",
            value_json={"paise": paise_per_kwh},
        )
        db.add(row)
    else:
        row.value_json = {"paise": paise_per_kwh}
    await db.commit()
    return {"paisePerKwh": paise_per_kwh}


async def compute_product_ownership(
    db: AsyncSession,
    *,
    slug: str,
    years: int = 3,
    hours: int = 4,
) -> dict[str, Any]:
    prod = await db.scalar(select(Product).where(Product.slug == slug))
    if prod is None:
        raise AppError("NOT_FOUND", "Product not found", http_status=404)

    sku = await db.scalar(
        select(Sku).where(Sku.product_id == prod.id, Sku.active.is_(True)).limit(1)
    )
    price_paise = 0
    if sku is not None:
        p_row = await db.scalar(
            select(Price)
            .where(Price.sku_id == sku.id, Price.city_code == "cbe")
            .order_by(Price.effective_from.desc())
            .limit(1)
        )
        if p_row is not None:
            price_paise = int(p_row.price_paise)

    attrs = prod.attrs_json or {}
    raw_own = attrs.get("ownership")
    own: dict[str, Any] = raw_own if isinstance(raw_own, dict) else {}
    watts = int(own.get("watts") or (65 if prod.department == "electronics" else 0))
    consumables_per_year = int(own.get("annualConsumablesPaise") or 0)
    uses_per_pack = int(own.get("usesPerPack") or (60 if prod.department == "beauty" else 0))

    rate_paise = await get_tn_electricity_rate(db)
    electricity_per_year = round((watts / 1000.0) * hours * 365 * rate_paise) if watts > 0 else 0
    total_ownership = price_paise + years * (electricity_per_year + consumables_per_year)
    per_day = round(total_ownership / max(1, years * 365))
    per_use = round(price_paise / uses_per_pack) if uses_per_pack > 0 else None

    return {
        "slug": prod.slug,
        "years": years,
        "hoursPerDay": hours,
        "ratePaisePerKwh": rate_paise,
        "watts": watts,
        "purchasePaise": price_paise,
        "electricityPerYearPaise": electricity_per_year,
        "consumablesPerYearPaise": consumables_per_year,
        "totalOwnershipPaise": total_ownership,
        "perDayPaise": per_day,
        "usesPerPack": uses_per_pack or None,
        "perUsePaise": per_use,
    }
