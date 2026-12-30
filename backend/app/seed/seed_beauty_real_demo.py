"""Deterministic beauty demo seed for hypermart_test / hypermart_e2e (never dev)."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from sqlalchemy import select

from app.core.config import get_settings
from app.core.time import today_ist
from app.db.session import get_session_factory
from app.models.beauty_real import BatchQcCheck, BeautyActiveConflict, BrandDocument
from app.models.catalogue import Brand, Product, Sku
from app.models.inventory import StockBatch, StockLevel


async def run_seed(*, allow_dev: bool = False) -> dict[str, Any]:
    settings = get_settings()
    if settings.DATABASE_URL.rstrip("/").endswith("/hypermart") and not allow_dev:
        raise RuntimeError("Refusing to run beauty_real demo seed on dev database")

    session_factory = get_session_factory()
    today = today_ist()
    updated_products = 0
    updated_skus = 0
    docs_created = 0
    qc_created = 0

    async with session_factory() as db:
        beauty_prods = (
            await db.scalars(
                select(Product).where(Product.department == "beauty", Product.active.is_(True))
            )
        ).all()

        brand_codes = {p.brand_code for p in beauty_prods if p.brand_code}
        brands_by_code = {
            b.brand_code: b
            for b in (
                await db.scalars(select(Brand).where(Brand.brand_code.in_(brand_codes)))
            ).all()
        }

        for idx, prod in enumerate(beauty_prods):
            attrs = dict(prod.attrs_json or {})
            beauty = dict(attrs.get("beauty") or {})
            is_lip = "lip" in prod.slug or "lipstick" in prod.name.lower()
            is_serum = "serum" in prod.slug or "serum" in prod.name.lower()

            beauty.setdefault(
                "beautyType", "lipstick" if is_lip else ("serum" if is_serum else "skincare")
            )
            beauty.setdefault(
                "ingredients",
                ["Aqua", "Glycerin", "Niacinamide", "Tocopherol"]
                if not is_lip
                else ["Ricinus Communis Seed Oil", "Candelilla Cera", "Shea Butter", "Tocopherol"],
            )
            beauty.setdefault("allergens", [])
            beauty.setdefault("fragranceFree", True)
            beauty.setdefault(
                "actives", ["niacinamide"] if is_serum else (["retinol"] if idx % 3 == 2 else [])
            )
            beauty.setdefault(
                "howToUse",
                "Swipe evenly onto clean lips." if is_lip else "Apply 2–3 drops on clean skin.",
            )
            beauty.setdefault("whoShouldAvoid", "Avoid if sensitive to any listed ingredient.")
            beauty.setdefault("patchTestAdvised", True)
            beauty.setdefault("paoMonths", 12)
            beauty.setdefault("usesPerPack", 90 if is_lip else 60)
            beauty.setdefault("estimatedDaysPerPack", 60 if is_lip else 45)
            beauty.setdefault("routineStep", "Lip colour" if is_lip else "Serum")
            beauty.setdefault("routineTime", "am" if is_lip else "both")
            brand_obj = brands_by_code.get(prod.brand_code)
            b_name = brand_obj.name if brand_obj else prod.brand_code
            beauty.setdefault("manufacturerName", b_name)
            beauty.setdefault("manufacturerAddress", "Mumbai, Maharashtra, India")
            beauty.setdefault("customerCareEmail", "care@hypermart.local")
            beauty.setdefault("customerCarePhone", "+91 422 2500000")
            beauty.setdefault(
                "claims",
                [
                    {
                        "key": "authorised_source",
                        "label": "Authorised brand sourcing",
                        "source": "document",
                    },
                    {
                        "key": "dermatology_tested",
                        "label": "Dermatologically tested",
                        "source": "brand_claim",
                    },
                ],
            )
            attrs["beauty"] = beauty
            prod.attrs_json = attrs
            updated_products += 1

            skus = (
                await db.scalars(select(Sku).where(Sku.product_id == prod.id, Sku.active.is_(True)))
            ).all()
            for s_idx, sk in enumerate(skus):
                s_attrs = dict(sk.attrs_json or {})
                bs = dict(s_attrs.get("beautySku") or {})
                if is_lip:
                    shades = [
                        ("Rose 04", "#C25B6E", "Pinks", "neutral", "matte"),
                        ("Nude 01", "#D4A57E", "Nudes", "warm", "satin"),
                        ("Berry 05", "#6A2A4A", "Reds", "cool", "matte"),
                    ]
                    sh = shades[s_idx % len(shades)]
                    bs.setdefault("shadeName", sh[0])
                    bs.setdefault("shadeHex", sh[1])
                    bs.setdefault("shadeFamily", sh[2])
                    bs.setdefault("undertone", sh[3])
                    bs.setdefault("finish", sh[4])
                bs.setdefault("packSize", 3.5 if is_lip else 30)
                bs.setdefault("packUnit", "g" if is_lip else "ml")
                bs.setdefault("format", "full")
                s_attrs["beautySku"] = bs
                sk.attrs_json = s_attrs
                updated_skus += 1

                # Ensure StockBatch QC check exists if StockBatch exists
                sl = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sk.id))
                if sl is not None:
                    sb = await db.scalar(
                        select(StockBatch).where(
                            StockBatch.stock_level_id == sl.id, StockBatch.qty > 0
                        )
                    )
                    if sb is not None:
                        existing_qc = await db.scalar(
                            select(BatchQcCheck.id).where(BatchQcCheck.stock_batch_id == sb.id)
                        )
                        if existing_qc is None:
                            db.add(
                                BatchQcCheck(
                                    stock_batch_id=sb.id,
                                    seal_ok=True,
                                    packaging_ok=True,
                                    expiry_label_matches=True,
                                    note="Seeded QC verification",
                                    checked_by="EMP-QC-01",
                                )
                            )
                            qc_created += 1

        # Seed verified brand document for the first beauty brand
        for b_code in list(brand_codes)[:3]:
            b_obj = brands_by_code.get(b_code)
            b_name = b_obj.name if b_obj else b_code
            existing_doc = await db.scalar(
                select(BrandDocument.id).where(
                    BrandDocument.brand == b_name, BrandDocument.status == "verified"
                )
            )
            if existing_doc is None:
                db.add(
                    BrandDocument(
                        brand=b_name,
                        doc_type="authorisation_letter",
                        title=f"{b_name} Authorised Seller Certificate",
                        file_key=f"brand-docs/{b_code}-auth.pdf",
                        valid_from=today - timedelta(days=30),
                        valid_until=date(today.year + 1, today.month, min(28, today.day)),
                        covers={"allProducts": True},
                        status="verified",
                        verified_by="EMP-ADMIN-01",
                    )
                )
                docs_created += 1

        # Ensure conflict pairs exist
        existing_conf = await db.scalar(select(BeautyActiveConflict.id))
        if existing_conf is None:
            db.add(
                BeautyActiveConflict(
                    active_a="aha",
                    active_b="retinol",
                    severity="alternate_nights",
                    note="Retinol + AHA can over-exfoliate; use on alternate nights.",
                    source="general_guidance",
                    active=True,
                )
            )

        await db.commit()

    return {
        "updatedProducts": updated_products,
        "updatedSkus": updated_skus,
        "docsCreated": docs_created,
        "qcCreated": qc_created,
    }
