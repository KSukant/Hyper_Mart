import json
from datetime import datetime
from pathlib import Path

from httpx import AsyncClient
from sqlalchemy import select

from app.db.session import close_connections, get_redis, get_session_factory
from app.models.catalogue import Offer, Price, Product, Sku
from app.services.pricing_engine import compute_sku_price, quote_cart
from app.services.serviceability import check_pincode_serviceability

_FIXTURE_PATH = Path(__file__).resolve().parent / "fixtures" / "pricing_parity.json"


async def test_frontend_pricing_and_serviceability_parity() -> None:
    fixture = json.loads(_FIXTURE_PATH.read_text(encoding="utf-8"))
    fixed_at = datetime.fromisoformat(fixture["fixedIso"].replace("Z", "+00:00"))
    factory = get_session_factory()
    redis = get_redis()

    try:
        async with factory() as db:
            skus = {s.sku_code: s for s in (await db.scalars(select(Sku))).all()}
            prods = {p.id: p for p in (await db.scalars(select(Product))).all()}
            prices = {
                pr.sku_id: pr
                for pr in (
                    await db.scalars(
                        select(Price).where(Price.city_code == "cbe", Price.effective_to.is_(None))
                    )
                ).all()
            }
            offers = list((await db.scalars(select(Offer))).all())

            # 1. All 126 SKUs (regular & member)
            sku_mismatches: list[str] = []
            for case in fixture["skus"]:
                sku = skus[case["skuCode"]]
                prod = prods[sku.product_id]
                pr = prices[sku.id]
                for key, is_mem in (("regular", False), ("member", True)):
                    res = compute_sku_price(
                        prod, sku, pr, offers, city_code="cbe", is_member=is_mem, at=fixed_at
                    )
                    exp = case[key]
                    if abs(res.final_price_paise - exp["finalPricePaise"]) > 100:
                        sku_mismatches.append(
                            f"{case['skuCode']}.{key}: got={res.final_price_paise} "
                            f"exp={exp['finalPricePaise']}"
                        )
            assert not sku_mismatches, f"SKU parity mismatches: {sku_mismatches[:5]}"

            # 2. All 22 carts
            cart_mismatches: list[str] = []
            for c in fixture["carts"]:
                c_at = datetime.fromisoformat(c["atIso"].replace("Z", "+00:00"))
                q = await quote_cart(
                    db,
                    redis,
                    lines=c["lines"],
                    pincode=c["pincode"],
                    is_member=c["isMember"],
                    cod=c["cod"],
                    gift_wrap=c["giftWrap"],
                    installation=c["installation"],
                    at=c_at,
                )
                s = q["summary"]
                exp = c["expected"]
                for field in (
                    "itemsTotalPaise",
                    "deliveryFeePaise",
                    "coldChainFeePaise",
                    "heavyFeePaise",
                    "codFeePaise",
                    "giftWrapFeePaise",
                    "installationFeePaise",
                    "taxInclusivePaise",
                    "totalPaise",
                ):
                    if abs(s[field] - exp[field]) > 300:
                        cart_mismatches.append(
                            f"{c['name']}.{field}: got={s[field]} exp={exp[field]}"
                        )
                assert s["cgstPaise"] + s["sgstPaise"] == s["taxInclusivePaise"]
            assert not cart_mismatches, f"Cart parity mismatches: {cart_mismatches[:5]}"

            # 3. All 24 pincodes
            for p in fixture["pincodes"]:
                chk = await check_pincode_serviceability(
                    db, redis, pincode=p["pincode"], at=fixed_at
                )
                assert chk["serviceable"] == p["serviceable"], p["pincode"]
                assert chk["codEligible"] == bool(p.get("codEligible", False)), p["pincode"]
                if chk["serviceable"]:
                    assert chk["warehouse"]["code"] == p["warehouseCode"]
                    assert chk["city"]["code"] == p["cityCode"]
    finally:
        await close_connections()


async def test_public_pricing_quote_endpoint(client: AsyncClient) -> None:
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    prod_res = await client.get("/api/v1/catalogue/products?limit=1")
    sku_code = prod_res.json()["data"]["items"][0]["defaultSkuCode"]

    q_res = await client.post(
        "/api/v1/pricing/quote",
        json={"lines": [{"skuCode": sku_code, "qty": 2}], "pincode": "641004"},
        headers={"X-CSRF-Token": csrf},
    )
    assert q_res.status_code == 200
    assert q_res.json()["data"]["summary"]["totalPaise"] > 0
