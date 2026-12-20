from datetime import UTC, datetime, timedelta, timezone

from httpx import AsyncClient
from sqlalchemy import delete, select

from app.auth.sessions import STAFF_COOKIE_NAME, create_session
from app.core.config import get_settings
from app.db.session import close_connections, get_redis, get_session_factory
from app.models.catalogue import Offer, Price, Product, ProductImage, Sku
from app.models.governance import Setting
from app.models.identity import Session, Staff
from app.models.locations import DeliveryHoliday
from app.services.pricing_engine import invalidate_settings_cache
from app.services.serviceability import check_pincode_serviceability, require_serviceable


async def _staff_cookie(employee_id: str) -> tuple[str, Session]:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()
    async with factory() as db:
        st = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
        assert st is not None
        raw_sid, sess = await create_session(
            db,
            redis,
            subject_type="staff",
            subject_id=st.id,
            role_code=st.role_code,
            tier=1 if st.role_code == "super_admin" else 2,
            totp_verified=True,
            ip_address="127.0.0.1",
            user_agent="pytest-5a",
            settings=settings,
        )
        await db.commit()
        row = await db.scalar(select(Session).where(Session.id == sess.id))
        assert row is not None
        return raw_sid, row


async def test_public_catalogue_filters_search_sort_and_pagination(client: AsyncClient) -> None:
    res = await client.get(
        "/api/v1/catalogue/products?department=food&limit=2&cursor=0&sort=price_asc"
    )
    assert res.status_code == 200
    body = res.json()["data"]
    assert len(body["items"]) == 2
    assert body["total"] >= 2
    assert (
        body["items"][0]["priceInfo"]["finalPricePaise"]
        <= body["items"][1]["priceInfo"]["finalPricePaise"]
    )

    # Search by SKU code
    first_sku = body["items"][0]["defaultSkuCode"]
    q_res = await client.get(f"/api/v1/catalogue/products?q={first_sku}")
    assert q_res.status_code == 200
    assert any(it["defaultSkuCode"] == first_sku for it in q_res.json()["data"]["items"])

    # Detail by slug
    slug = body["items"][0]["slug"]
    det = await client.get(f"/api/v1/catalogue/products/{slug}")
    assert det.status_code == 200
    assert det.json()["data"]["slug"] == slug
    assert len(det.json()["data"]["skus"]) >= 1

    # Categories, brands, offers
    assert (await client.get("/api/v1/catalogue/categories")).status_code == 200
    assert (await client.get("/api/v1/catalogue/brands")).status_code == 200
    assert (await client.get("/api/v1/catalogue/offers")).status_code == 200


async def test_admin_catalogue_lifecycle_price_approval_and_offer_conflicts(
    client: AsyncClient,
) -> None:
    cat_sid, cat_sess = await _staff_cookie("ADM-002")  # catalogue_manager
    factory = get_session_factory()
    redis = get_redis()

    try:
        async with factory() as db:
            sample_prod = await db.scalar(
                select(Product).where(Product.department == "food").limit(1)
            )
            assert sample_prod is not None

        await client.get("/api/v1/auth/csrf")
        csrf = client.cookies["hm_csrf"]

        # Create draft product -> 404 to public
        create_res = await client.post(
            "/api/v1/admin/catalogue/products",
            json={
                "productCode": "TEST-5A-PROD",
                "slug": "test-5a-product",
                "name": "Test 5A Draft Product",
                "department": "food",
                "categoryCode": sample_prod.category_code,
                "brandCode": sample_prod.brand_code,
                "returnPolicyCode": sample_prod.return_policy_code,
                "hsnCode": sample_prod.hsn_code,
                "description": "Test description",
                "unit": "1 kg",
                "gstRatePct": 0,
                "status": "draft",
                "skus": [
                    {
                        "skuCode": "TEST-5A-SKU-1",
                        "variantKey": "1kg",
                        "skuName": "Test 5A 1kg",
                        "barcode": "8909999000015",
                        "pricePaise": 10000,
                        "mrpPaise": 12000,
                        "memberPricePaise": 9500,
                    }
                ],
            },
            cookies={STAFF_COOKIE_NAME: cat_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert create_res.status_code == 201

        assert (await client.get("/api/v1/catalogue/products/test-5a-product")).status_code == 404

        # The Admin list shows the draft (SKU and price too) though the public API hides it
        admin_cookies = {STAFF_COOKIE_NAME: cat_sid}
        draft_list = await client.get(
            "/api/v1/admin/catalogue/products?status=draft&q=TEST-5A", cookies=admin_cookies
        )
        assert draft_list.status_code == 200
        draft_item = next(
            i for i in draft_list.json()["data"]["items"] if i["productCode"] == "TEST-5A-PROD"
        )
        assert draft_item["status"] == "draft"
        assert draft_item["skus"][0]["pricePaise"] == 10000
        assert draft_item["skus"][0]["memberPricePaise"] == 9500
        detail = await client.get(
            "/api/v1/admin/catalogue/products/TEST-5A-PROD", cookies=admin_cookies
        )
        assert detail.status_code == 200
        assert detail.json()["data"]["hsnCode"] == sample_prod.hsn_code
        history = await client.get(
            "/api/v1/admin/catalogue/skus/TEST-5A-SKU-1/price-history", cookies=admin_cookies
        )
        assert history.status_code == 200
        assert [r["pricePaise"] for r in history.json()["data"]["items"]] == [10000]
        policies = await client.get(
            "/api/v1/admin/catalogue/return-policies", cookies=admin_cookies
        )
        assert policies.status_code == 200 and policies.json()["data"]["items"]
        assert (await client.get("/api/v1/admin/catalogue/products")).status_code in (401, 403)

        # Duplicate barcode rejected with 409
        dup_sku = await client.post(
            "/api/v1/admin/catalogue/products/TEST-5A-PROD/skus",
            json={
                "skuCode": "TEST-5A-SKU-2",
                "variantKey": "2kg",
                "skuName": "Test 5A 2kg",
                "barcode": "8909999000015",
                "pricePaise": 18000,
                "mrpPaise": 20000,
            },
            cookies={STAFF_COOKIE_NAME: cat_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert dup_sku.status_code == 409

        # Activate product -> visible to public
        act_res = await client.patch(
            "/api/v1/admin/catalogue/products/TEST-5A-PROD",
            json={"status": "active", "reason": "Publish product"},
            cookies={STAFF_COOKIE_NAME: cat_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert act_res.status_code == 200
        assert (await client.get("/api/v1/catalogue/products/test-5a-product")).status_code == 200

        # Member price > regular rejected with 422
        bad_price = await client.put(
            "/api/v1/admin/catalogue/skus/TEST-5A-SKU-1/price",
            json={
                "pricePaise": 10000,
                "mrpPaise": 12000,
                "memberPricePaise": 11000,
                "reason": "invalid member price",
            },
            cookies={STAFF_COOKIE_NAME: cat_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert bad_price.status_code == 422

        # Enable price approval threshold -> >30% change returns 202 approval_required
        async with factory() as db:
            db.add(
                Setting(
                    key="pricingRules",
                    value_type="dict",
                    value_json={
                        "priceApprovalEnabled": True,
                        "priceChangeApprovalThresholdPct": 30,
                    },
                )
            )
            await db.commit()
        await invalidate_settings_cache(redis)

        big_price = await client.put(
            "/api/v1/admin/catalogue/skus/TEST-5A-SKU-1/price",
            json={
                "pricePaise": 15000,
                "mrpPaise": 16000,
                "reason": "50% jump",
            },
            cookies={STAFF_COOKIE_NAME: cat_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert big_price.status_code == 202
        assert big_price.json()["data"]["status"] == "approval_required"

        # Offer conflict detection
        now = datetime.now(UTC)
        o1 = await client.post(
            "/api/v1/admin/catalogue/offers",
            json={
                "offerCode": "OFR-5A-1",
                "productCode": "TEST-5A-PROD",
                "cityCodes": ["cbe"],
                "offerType": "deal",
                "label": "10% off",
                "discountPct": 10,
                "startsAt": (now - timedelta(hours=1)).isoformat(),
                "endsAt": (now + timedelta(hours=5)).isoformat(),
            },
            cookies={STAFF_COOKIE_NAME: cat_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert o1.status_code == 201
        o2 = await client.post(
            "/api/v1/admin/catalogue/offers",
            json={
                "offerCode": "OFR-5A-2",
                "productCode": "TEST-5A-PROD",
                "cityCodes": ["cbe"],
                "offerType": "flash",
                "label": "20% off",
                "discountPct": 20,
                "startsAt": (now - timedelta(hours=1)).isoformat(),
                "endsAt": (now + timedelta(hours=5)).isoformat(),
            },
            cookies={STAFF_COOKIE_NAME: cat_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert o2.status_code == 201
        conflicts = o2.json()["data"]["conflicts"]
        assert len(conflicts) == 1
        assert conflicts[0]["winnerOfferCode"] == "OFR-5A-2"
    finally:
        async with factory() as db:
            await db.execute(delete(Offer).where(Offer.offer_code.in_(["OFR-5A-1", "OFR-5A-2"])))
            prod = await db.scalar(select(Product).where(Product.product_code == "TEST-5A-PROD"))
            if prod:
                skus = (await db.scalars(select(Sku).where(Sku.product_id == prod.id))).all()
                sku_ids = [s.id for s in skus]
                if sku_ids:
                    await db.execute(delete(Price).where(Price.sku_id.in_(sku_ids)))
                    await db.execute(delete(Sku).where(Sku.id.in_(sku_ids)))
                await db.execute(delete(ProductImage).where(ProductImage.product_id == prod.id))
                await db.execute(delete(Product).where(Product.id == prod.id))
            await db.execute(delete(Setting).where(Setting.key == "pricingRules"))
            await db.execute(delete(Session).where(Session.id == cat_sess.id))
            await db.commit()
        await invalidate_settings_cache(redis)
        await close_connections()


async def test_locations_serviceability_cod_and_slot_cutoff(client: AsyncClient) -> None:
    res = await client.get("/api/v1/locations/check?pincode=641004")
    assert res.status_code == 200
    assert res.json()["data"]["serviceable"] is True

    bad = await client.get("/api/v1/locations/check?pincode=999999")
    assert bad.status_code == 200
    assert bad.json()["data"]["serviceable"] is False

    # Slot availability respects IST cutoff (before 14:00 IST vs after 14:00 IST)
    factory = get_session_factory()
    async with factory() as db:
        morning_utc = datetime(2026, 12, 16, 4, 0, tzinfo=UTC)  # 09:30 IST
        evening_utc = datetime(2026, 12, 16, 10, 0, tzinfo=UTC)  # 15:30 IST (after 14:00 cutoff)
        m_res = await check_pincode_serviceability(db, None, pincode="641004", at=morning_utc)
        e_res = await check_pincode_serviceability(db, None, pincode="641004", at=evening_utc)
        assert any(s["available"] for s in m_res["slotsByDay"][0]["slots"])
        assert all(not s["available"] for s in e_res["slotsByDay"][0]["slots"])

        import pytest

        from app.core.errors import AppError

        with pytest.raises(AppError) as exc:
            await require_serviceable(db, "999999")
        assert exc.value.code == "PINCODE_NOT_SERVICEABLE"
    await close_connections()


async def test_admin_pincodes_slots_and_holidays(client: AsyncClient) -> None:
    adm_sid, adm_sess = await _staff_cookie("ADM-001")
    factory = get_session_factory()
    try:
        await client.get("/api/v1/auth/csrf")
        csrf = client.cookies["hm_csrf"]

        pins = await client.get(
            "/api/v1/admin/locations/pincodes?serviceable=true",
            cookies={STAFF_COOKIE_NAME: adm_sid},
        )
        assert pins.status_code == 200
        assert len(pins.json()["data"]["pincodes"]) >= 1

        slots = await client.get(
            "/api/v1/admin/locations/slots",
            cookies={STAFF_COOKIE_NAME: adm_sid},
        )
        assert slots.status_code == 200

        ist = timezone(timedelta(hours=5, minutes=30))
        hol_date = (datetime.now(ist) + timedelta(days=1)).date()
        hol_date_iso = hol_date.isoformat()
        add_hol = await client.post(
            "/api/v1/admin/locations/holidays",
            json={
                "holidayDate": hol_date_iso,
                "warehouseCode": "wh-cbe-01",
                "reason": "Test holiday",
            },
            cookies={STAFF_COOKIE_NAME: adm_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert add_hol.status_code == 201

        chk = await client.get("/api/v1/locations/check?pincode=641004&days=2")
        assert chk.status_code == 200
        day1_slots = chk.json()["data"]["slotsByDay"][1]["slots"]
        assert all(not s["available"] and "Holiday" in (s["reason"] or "") for s in day1_slots)

        del_hol = await client.delete(
            f"/api/v1/admin/locations/holidays/{hol_date_iso}?warehouseCode=wh-cbe-01",
            cookies={STAFF_COOKIE_NAME: adm_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert del_hol.status_code == 200
    finally:
        async with factory() as db:
            await db.execute(
                delete(DeliveryHoliday).where(
                    DeliveryHoliday.holiday_date == hol_date,
                    DeliveryHoliday.warehouse_code == "wh-cbe-01",
                )
            )
            await db.execute(delete(Session).where(Session.id == adm_sess.id))
            await db.commit()
        await close_connections()


async def test_admin_warehouses_and_public_pricing_rules(client: AsyncClient) -> None:
    adm_sid, adm_sess = await _staff_cookie("ADM-001")
    factory = get_session_factory()
    try:
        whs = await client.get(
            "/api/v1/admin/locations/warehouses", cookies={STAFF_COOKIE_NAME: adm_sid}
        )
        assert whs.status_code == 200
        rows = whs.json()["data"]["warehouses"]
        assert any(w["code"] == "wh-cbe-01" for w in rows)

        # Anyone without settings.manage is refused.
        anon = await client.get("/api/v1/admin/locations/warehouses")
        assert anon.status_code in (401, 403)

        # The customer-visible rules are public and carry no staff-only settings.
        rules = await client.get("/api/v1/pricing/rules")
        assert rules.status_code == 200
        data = rules.json()["data"]
        assert data["deliveryRules"]["freeDeliveryThresholdPaise"] > 0
        assert set(data["codRules"]) == {"enabled", "feePaise", "maxOrderValuePaise"}
        assert "notificationRules" not in data and "pricingRules" not in data
    finally:
        async with factory() as db:
            await db.execute(delete(Session).where(Session.id == adm_sess.id))
            await db.commit()
        await close_connections()


async def test_settings_for_quiet_hours_and_cancel_stages() -> None:
    from app.services.notification_service import _is_quiet_hours_ist
    from app.services.order_service import PRE_RELEASE_CANCEL_STATUSES, customer_cancel_statuses

    # 17:30 UTC is 23:00 IST: inside the default 22-07 window, outside a 23-24 style narrower one.
    at = datetime(2026, 12, 17, 17, 30, tzinfo=UTC)
    assert _is_quiet_hours_ist(at)
    assert not _is_quiet_hours_ist(at, 0, 6)
    assert _is_quiet_hours_ist(at, 23, 5)

    factory = get_session_factory()
    redis = get_redis()
    try:
        async with factory() as db:
            assert await customer_cancel_statuses(db) == PRE_RELEASE_CANCEL_STATUSES
            db.add(
                Setting(
                    key="cancellationRules",
                    value_json={"customerCancelStatuses": ["placed", "picking"]},
                )
            )
            await db.commit()
            await invalidate_settings_cache(redis)
            async with factory() as db2:
                got = await customer_cancel_statuses(db2)
            # Only pre-release stages survive: "picking" is never offered to a customer.
            assert got == ("placed",)
    finally:
        async with factory() as db:
            await db.execute(delete(Setting).where(Setting.key == "cancellationRules"))
            await db.commit()
        await invalidate_settings_cache(redis)
        await close_connections()


async def test_single_warehouse_coimbatore_defaults_and_rejects_other(
    client: AsyncClient,
) -> None:
    adm_sid, adm_sess = await _staff_cookie("ADM-001")
    factory = get_session_factory()
    try:
        await client.get("/api/v1/auth/csrf")
        csrf = client.cookies["hm_csrf"]

        # 1. Admin warehouse list has only Coimbatore DC; no POST endpoint exists.
        whs = await client.get(
            "/api/v1/admin/locations/warehouses", cookies={STAFF_COOKIE_NAME: adm_sid}
        )
        assert whs.status_code == 200
        rows = whs.json()["data"]["warehouses"]
        assert len(rows) == 1
        assert rows[0]["code"] == "wh-cbe-01"

        create_wh = await client.post(
            "/api/v1/admin/locations/warehouses",
            json={"code": "wh-che-01", "name": "Chennai FC"},
            cookies={STAFF_COOKIE_NAME: adm_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert create_wh.status_code == 405

        # 2. Omitting warehouse defaults to wh-cbe-01; any other warehouse code returns 422.
        prod_ok = await client.get("/api/v1/catalogue/products")
        assert prod_ok.status_code == 200
        prod_bad = await client.get("/api/v1/catalogue/products?warehouse=wh-che-01")
        assert prod_bad.status_code == 422

        inv_bad = await client.get(
            "/api/v1/inventory?warehouse=wh-blr-01", cookies={STAFF_COOKIE_NAME: adm_sid}
        )
        assert inv_bad.status_code == 422

        hol_bad = await client.post(
            "/api/v1/admin/locations/holidays",
            json={"holidayDate": "2027-01-15", "warehouseCode": "wh-kochi-01", "reason": "Test"},
            cookies={STAFF_COOKIE_NAME: adm_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert hol_bad.status_code == 422

        staff_bad = await client.post(
            "/api/v1/admin/staff",
            json={
                "employeeId": "WH-999",
                "name": "Test Other WH",
                "roleCode": "picker",
                "portal": "warehouse",
                "warehouseCode": "wh-che-01",
                "initialSecret": "1234",
            },
            cookies={STAFF_COOKIE_NAME: adm_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert staff_bad.status_code == 422
    finally:
        async with factory() as db:
            await db.execute(delete(Session).where(Session.id == adm_sess.id))
            await db.commit()
        await close_connections()
