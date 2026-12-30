"""Deterministic Beauty Upgrades demo seed for hypermart_test / hypermart_e2e (never dev)."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select

from app.core.config import get_settings
from app.core.time import today_ist
from app.db.session import get_session_factory
from app.models.catalogue import Product, Sku
from app.models.heat_delivery import DailyWeather
from app.models.inventory import StockBatch, StockLevel


async def run_seed(*, allow_dev: bool = False) -> dict[str, Any]:
    settings = get_settings()
    if settings.DATABASE_URL.rstrip("/").endswith("/hypermart") and not allow_dev:
        raise RuntimeError("Refusing to run beauty_upgrades demo seed on dev database")

    session_factory = get_session_factory()
    today = today_ist()
    now = datetime.now(UTC)
    updated_skus = 0
    updated_batches = 0

    async with session_factory() as db:
        beauty_prods = (
            await db.scalars(
                select(Product).where(Product.department == "beauty", Product.active.is_(True))
            )
        ).all()
        prod_ids = [p.id for p in beauty_prods]
        skus = (
            (await db.scalars(select(Sku).where(Sku.product_id.in_(prod_ids)))).all()
            if prod_ids
            else []
        )

        for sku in skus:
            attrs = dict(sku.attrs_json or {})
            bs = dict(attrs.get("beautySku") or {})
            if not bs.get("tryOnArea"):
                bs["tryOnArea"] = "lips"
                bs.setdefault("shadeName", "Ruby Rose")
                bs.setdefault("shadeHex", "#B83A4B")
                bs.setdefault("finish", "matte")
                bs["coveragePct"] = bs.get("coveragePct") or 75
                bs["tryOnEnabled"] = True
                attrs["beautySku"] = bs
                sku.attrs_json = attrs
                updated_skus += 1

        sku_ids = [s.id for s in skus]
        if sku_ids:
            levels = (
                await db.scalars(select(StockLevel).where(StockLevel.sku_id.in_(sku_ids)))
            ).all()
            lvl_ids = [lv.id for lv in levels]
            if lvl_ids:
                batches = (
                    await db.scalars(
                        select(StockBatch).where(StockBatch.stock_level_id.in_(lvl_ids))
                    )
                ).all()
                for b in batches:
                    if not b.supplier_name:
                        b.supplier_name = "Coimbatore Authorised Beauty Distributors"
                        b.received_at = b.received_at or now
                        updated_batches += 1

        weather = await db.scalar(
            select(DailyWeather).where(
                DailyWeather.city == "coimbatore", DailyWeather.weather_date == today
            )
        )
        if weather is None:
            db.add(
                DailyWeather(
                    city="coimbatore",
                    weather_date=today,
                    forecast_max_c=36.0,
                    source="open_meteo",
                    is_hot_day=True,
                    fetched_at=now,
                )
            )

        await db.commit()

    return {
        "updatedSkus": updated_skus,
        "updatedBatches": updated_batches,
        "weatherDate": today.isoformat(),
    }
