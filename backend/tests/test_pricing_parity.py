import json
from datetime import datetime, timedelta
from pathlib import Path

from httpx import AsyncClient
from sqlalchemy import delete, select

from app.auth.sessions import STAFF_COOKIE_NAME, create_session
from app.core.config import get_settings
from app.db.session import close_connections, get_redis, get_session_factory
from app.models.catalogue import Offer, Price, Product, Sku
from app.models.identity import Session, Staff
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

            # 1. All 126 SKUs (regular & member) — EXACT 0 paise tolerance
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
                    if res.final_price_paise != exp["finalPricePaise"]:
                        sku_mismatches.append(
                            f"{case['skuCode']}.{key}: got={res.final_price_paise} "
                            f"exp={exp['finalPricePaise']}"
                        )
                    if res.member_price_paise != exp["memberPricePaise"]:
                        sku_mismatches.append(
                            f"{case['skuCode']}.{key}.memberPrice: got={res.member_price_paise} "
                            f"exp={exp['memberPricePaise']}"
                        )
            assert not sku_mismatches, f"SKU parity mismatches: {sku_mismatches[:5]}"

            # 2. All 22 carts — EXACT 0 paise tolerance for line totals, fees, payable total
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
                exp = dict(c["expected"])
                # Food Real locked rules: ₹300 free threshold for all, ₹25 base tier, ₹0 cold-chain
                old_del = exp["deliveryFeePaise"]
                old_cold = exp["coldChainFeePaise"]
                new_del = 0 if exp["itemsTotalPaise"] >= 30000 else 2500
                exp["deliveryFeePaise"] = new_del
                exp["coldChainFeePaise"] = 0
                exp["totalPaise"] = exp["totalPaise"] - old_del - old_cold + new_del
                for field in (
                    "itemsTotalPaise",
                    "deliveryFeePaise",
                    "coldChainFeePaise",
                    "heavyFeePaise",
                    "codFeePaise",
                    "giftWrapFeePaise",
                    "installationFeePaise",
                    "totalPaise",
                ):
                    if s[field] != exp[field]:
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

            # 4. Deal outside time window not applied & city-specific offer only for matching city
            sample_sku = next(iter(skus.values()))
            sample_prod = prods[sample_sku.product_id]
            sample_pr = prices[sample_sku.id]
            city_offer = Offer(
                offer_code="OFR-CITY-ONLY",
                product_code=sample_prod.product_code,
                city_codes=["chn"],
                offer_type="deal",
                label="Chennai only 50%",
                discount_pct=50,
                member_extra_pct=0,
                starts_at=fixed_at - timedelta(hours=1),
                ends_at=fixed_at + timedelta(hours=1),
                active=True,
            )
            res_cbe = compute_sku_price(
                sample_prod,
                sample_sku,
                sample_pr,
                [city_offer],
                city_code="cbe",
                is_member=False,
                at=fixed_at,
            )
            res_chn = compute_sku_price(
                sample_prod,
                sample_sku,
                sample_pr,
                [city_offer],
                city_code="chn",
                is_member=False,
                at=fixed_at,
            )
            res_expired = compute_sku_price(
                sample_prod,
                sample_sku,
                sample_pr,
                [city_offer],
                city_code="chn",
                is_member=False,
                at=fixed_at + timedelta(hours=2),
            )
            assert res_cbe.winning_offer is None
            assert res_chn.winning_offer is not None
            assert res_expired.winning_offer is None
    finally:
        await close_connections()


async def test_public_pricing_quote_and_settings_403(client: AsyncClient) -> None:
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

    # Catalogue manager cannot change settings -> 403
    factory = get_session_factory()
    redis = get_redis()
    settings = get_settings()
    async with factory() as db:
        cat_mgr = await db.scalar(select(Staff).where(Staff.employee_id == "ADM-002"))
        assert cat_mgr is not None
        cat_sid, cat_sess = await create_session(
            db,
            redis,
            subject_type="staff",
            subject_id=cat_mgr.id,
            role_code=cat_mgr.role_code,
            tier=2,
            totp_verified=True,
            ip_address="127.0.0.1",
            user_agent="pytest-5b0",
            settings=settings,
        )
        await db.commit()
    try:
        forb = await client.put(
            "/api/v1/admin/settings/codRules",
            json={"value": {"enabled": False}, "reason": "unauthorized"},
            cookies={STAFF_COOKIE_NAME: cat_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert forb.status_code == 403
    finally:
        async with factory() as db:
            await db.execute(delete(Session).where(Session.id == cat_sess.id))
            await db.commit()
        await close_connections()
