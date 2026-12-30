"""Idempotent demo seed for Round 3B (Warehouse, Services, Refurb, Regional, Installations)."""

from __future__ import annotations

import asyncio
import sys
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.session import close_connections, get_session_factory
from app.models.batch4 import Maker
from app.models.catalogue import Product, Sku
from app.models.services_hub import RefurbUnit
from app.services.services_hub_service import REFURB_12_POINTS

_ALLOWED_DBS = ("hypermart_test", "hypermart_e2e")


def _check_target_db(allow_dev: bool = False) -> str:
    db_name = urlparse(get_settings().DATABASE_URL).path.lstrip("/")
    if db_name not in _ALLOWED_DBS and not (allow_dev and db_name == "hypermart"):
        raise RuntimeError(
            f"Refusing to seed Round 3B demo on DB '{db_name}' (allowed: {_ALLOWED_DBS})"
        )
    return db_name


async def seed_round3b_demo_in_session(db: AsyncSession) -> dict[str, object]:
    # 1. Ensure a maker has slug + FSSAI + verified
    maker = await db.scalar(select(Maker).limit(1))
    if maker is None:
        maker = Maker(
            code="MKR-KONGU-01",
            slug="kongu-ammachi-kitchen",
            name="Kongu Ammachi Kitchen",
            location="RS Puram, Coimbatore",
            city="Coimbatore",
            kitchen_type="home_kitchen",
            verified=True,
            fssai_no="12423003000111",
            story="Traditional hand-rolled murukku and cold-pressed snacks from RS Puram.",
            founded_year=2018,
            certs_json=["FSSAI Registered", "Coimbatore Women Collective"],
            active=True,
        )
        db.add(maker)
        await db.flush()

    # 2. Mark first food product as regional + homemade if none exist
    food_prod = await db.scalar(
        select(Product).where(Product.department == "food", Product.status == "active").limit(1)
    )
    if food_prod is not None:
        food_prod.regional_tag = food_prod.regional_tag or "kongu"
        food_prod.is_homemade = True
        food_prod.maker_id = food_prod.maker_id or maker.id

    # 3. Seed one ready refurbished unit if none exist
    existing_refurb = await db.scalar(select(RefurbUnit).limit(1))
    if existing_refurb is None:
        elec_prod = await db.scalar(
            select(Product)
            .where(Product.department == "electronics", Product.status == "active")
            .limit(1)
        )
        if elec_prod is not None:
            elec_sku = await db.scalar(
                select(Sku).where(Sku.product_id == elec_prod.id, Sku.active.is_(True)).limit(1)
            )
            if elec_sku is not None:
                db.add(
                    RefurbUnit(
                        unit_code="RF-DEMO-0001",
                        product_id=elec_prod.id,
                        sku_id=elec_sku.id,
                        serial_number="SN-RF-DEMO-0001",
                        source_type="exchange",
                        grade="A",
                        grade_notes="Like-new display & battery 94%",
                        inspection_json=[
                            {**pt, "passed": True, "note": "Verified"} for pt in REFURB_12_POINTS
                        ],
                        inspection_passed=True,
                        inspected_by="STF-QC-01",
                        price_paise=2499900,
                        status="ready",
                        warranty_months=4,
                    )
                )

    await db.commit()
    return {"refurbReady": True, "homemadeSeeded": food_prod is not None}


async def run_seed(allow_dev: bool = False) -> dict[str, object]:
    db_name = _check_target_db(allow_dev=allow_dev)
    try:
        factory = get_session_factory()
        async with factory() as db:
            res = await seed_round3b_demo_in_session(db)
        return {"db": db_name, **res}
    finally:
        await close_connections()


if __name__ == "__main__":
    allow_dev_flag = "--allow-dev" in sys.argv
    out = asyncio.run(run_seed(allow_dev=allow_dev_flag))
    print("Round 3B demo seed complete:", out)
