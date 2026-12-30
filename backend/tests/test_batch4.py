from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.auth.sessions import CUSTOMER_COOKIE_NAME, STAFF_COOKIE_NAME, create_session
from app.core.config import get_settings
from app.db.session import get_redis, get_session_factory
from app.models.batch4 import PartnerEarningEntry, ProductFeedback
from app.models.catalogue import Product, Sku
from app.models.delivery import DeliveryAssignment
from app.models.identity import Customer, CustomerAddress, Staff
from app.models.locations import DeliverySlot
from app.models.orders import Order, OrderItem


async def _cust_headers(client: AsyncClient, code: str = "cu-001") -> dict[str, str]:
    factory = get_session_factory()
    redis = get_redis()
    settings = get_settings()
    async with factory() as db:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == code))
        assert cust is not None
        raw_sid, _ = await create_session(
            db,
            redis,
            subject_type="customer",
            subject_id=cust.id,
            role_code=None,
            tier=None,
            totp_verified=False,
            ip_address="127.0.0.1",
            user_agent="pytest-batch4",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(STAFF_COOKIE_NAME)
    client.cookies.set(CUSTOMER_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def _staff_headers(client: AsyncClient, emp_id: str) -> dict[str, str]:
    factory = get_session_factory()
    redis = get_redis()
    settings = get_settings()
    async with factory() as db:
        staff = await db.scalar(select(Staff).where(Staff.employee_id == emp_id))
        assert staff is not None
        tier = 1 if staff.role_code in ("super_admin", "finance_manager") else 2
        raw_sid, _ = await create_session(
            db,
            redis,
            subject_type="staff",
            subject_id=staff.id,
            role_code=staff.role_code,
            tier=tier,
            totp_verified=True,
            ip_address="127.0.0.1",
            user_agent="pytest-batch4",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(CUSTOMER_COOKIE_NAME)
    client.cookies.set(STAFF_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def _make_order_for_cu001(
    *,
    status: str = "delivered",
    department: str = "beauty",
    payment_method: str = "cod",
    delivered_hours_ago: int = 2,
    assign_partner: str | None = None,
) -> tuple[str, str]:
    factory = get_session_factory()
    now = datetime.now(UTC)
    async with factory() as db:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == "cu-001"))
        assert cust is not None
        prod = await db.scalar(
            select(Product)
            .where(Product.department == department, Product.active.is_(True))
            .limit(1)
        )
        if prod is None:
            prod = await db.scalar(select(Product).where(Product.active.is_(True)).limit(1))
        assert prod is not None
        sku = await db.scalar(select(Sku).where(Sku.product_id == prod.id).limit(1))
        assert sku is not None
        slot_code = await db.scalar(select(DeliverySlot.slot_code).limit(1))
        assert slot_code is not None

        order_code = f"HM-B4-{uuid4().hex[:6].upper()}"
        order = Order(
            order_code=order_code,
            source="real",
            customer_id=cust.id,
            customer_name="Asha Test",
            customer_phone=cust.phone_e164 or "+919876543210",
            address_snapshot={"area": "RS Puram", "pincode": "641002"},
            city_code="cbe",
            warehouse_code="wh-cbe-01",
            slot_date=now.date(),
            slot_code=slot_code,
            payment_method=payment_method,
            payment_status="paid" if payment_method != "cod" else "initiated",
            status=status,
            items_total_paise=49900,
            payable_paise=49900,
            final_payable_paise=49900,
            heavy_fee_paise=5000,
            assigned_partner_id=assign_partner,
            updated_at=now - timedelta(hours=delivered_hours_ago),
        )
        db.add(order)
        await db.flush()
        oi = OrderItem(
            source="real",
            order_id=order.id,
            line_code=f"LI-{uuid4().hex[:8].upper()}",
            sku_id=sku.id,
            department=prod.department,
            name=prod.name,
            bin_code="A-01-01",
            return_policy_code="RP-7D",
            return_policy_version=1,
            qty_ordered=1,
            unit_price_paise=49900,
            line_total_paise=49900,
        )
        db.add(oi)
        if assign_partner:
            db.add(
                DeliveryAssignment(
                    assignment_code=f"ASG-{uuid4().hex[:6].upper()}",
                    source="real",
                    order_id=order.id,
                    partner_id=assign_partner,
                    package_codes=["PK-001"],
                    status="out_for_delivery" if status == "out_for_delivery" else "assigned",
                )
            )
        await db.commit()
        return order_code, str(oi.id)


@pytest.mark.asyncio
async def test_me_profile_and_strength(client: AsyncClient) -> None:
    hdrs = await _cust_headers(client)
    res = await client.put(
        "/api/v1/me/profile",
        headers=hdrs,
        json={
            "fit": {"height_cm": 170, "usual_sizes": {"tops": "M"}, "fit_preference": "regular"},
            "beauty": {"skin_type": "oily", "my_shade": {"undertone": "warm"}},
            "device_use": {"uses": ["office", "study"], "hours_per_day": 6},
        },
    )
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["strengthPct"] >= 60
    assert data["beauty"]["skin_type"] == "oily"

    got = await client.get("/api/v1/me/profile")
    assert got.status_code == 200
    assert got.json()["data"]["fit"]["height_cm"] == 170


@pytest.mark.asyncio
async def test_feedback_batch_and_insights(client: AsyncClient) -> None:
    order_code, item_id = await _make_order_for_cu001(status="delivered", department="beauty")
    hdrs = await _cust_headers(client)

    pend = await client.get(f"/api/v1/me/feedback/pending?order={order_code}")
    assert pend.status_code == 200
    items = pend.json()["data"]["items"]
    assert any(i["orderItemId"] == item_id for i in items)
    slug = items[0]["slug"]

    sub = await client.post(
        "/api/v1/me/feedback",
        headers=hdrs,
        json={
            "items": [{"orderItemId": item_id, "tags": {"suited": "yes", "reasons": ["gentle"]}}]
        },
    )
    assert sub.status_code == 201
    assert sub.json()["data"]["saved"] == 1

    ins = await client.get(f"/api/v1/products/{slug}/insights")
    assert ins.status_code == 200
    assert ins.json()["data"]["n"] >= 1

    # Verify 30-day edit rule rejects stale edits
    factory = get_session_factory()
    async with factory() as db:
        fb = await db.scalar(
            select(ProductFeedback).where(ProductFeedback.order_item_id == item_id)
        )
        assert fb is not None
        fb.created_at = datetime.now(UTC) - timedelta(days=35)
        await db.commit()

    expired = await client.post(
        "/api/v1/me/feedback",
        headers=hdrs,
        json={"items": [{"orderItemId": item_id, "tags": {"suited": "no"}}]},
    )
    assert expired.status_code == 422
    assert expired.json()["error"]["code"] == "FEEDBACK_EDIT_EXPIRED"


@pytest.mark.asyncio
async def test_makers_media_and_product_qa(client: AsyncClient) -> None:
    adm_hdrs = await _staff_headers(client, "ADM-001")
    mk_res = await client.post(
        "/api/v1/admin/makers",
        headers=adm_hdrs,
        json={
            "code": f"MK-{uuid4().hex[:5].upper()}",
            "name": "Coimbatore Roasters",
            "location": "RS Puram, Coimbatore",
            "story": "Small batch coffee",
            "certs": ["FSSAI"],
        },
    )
    assert mk_res.status_code == 201
    maker_id = mk_res.json()["data"]["id"]

    factory = get_session_factory()
    async with factory() as db:
        prod = await db.scalar(select(Product).where(Product.active.is_(True)).limit(1))
        assert prod is not None
        slug = prod.slug

    assign = await client.patch(
        f"/api/v1/admin/products/{slug}/maker",
        headers=adm_hdrs,
        json={"makerId": maker_id},
    )
    assert assign.status_code == 200

    cust_hdrs = await _cust_headers(client)
    q_res = await client.post(
        f"/api/v1/products/{slug}/questions",
        headers=cust_hdrs,
        json={"question": "Is this packed fresh daily in Coimbatore?"},
    )
    assert q_res.status_code == 201
    qid = q_res.json()["data"]["id"]

    adm_hdrs = await _staff_headers(client, "ADM-001")
    ans_res = await client.patch(
        f"/api/v1/admin/questions/{qid}/answer",
        headers=adm_hdrs,
        json={"answer": "Yes, packed fresh every morning at Coimbatore DC.", "isPublic": True},
    )
    assert ans_res.status_code == 200

    listed = await client.get(f"/api/v1/products/{slug}/questions?q=Coimbatore")
    assert listed.status_code == 200
    assert any(q["id"] == qid for q in listed.json()["data"]["items"])


@pytest.mark.asyncio
async def test_electronics_fit_and_ownership(client: AsyncClient) -> None:
    factory = get_session_factory()
    async with factory() as db:
        prod = await db.scalar(
            select(Product)
            .where(Product.department == "electronics", Product.active.is_(True))
            .limit(1)
        )
        assert prod is not None
        slug = prod.slug

    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    fit_res = await client.post(
        "/api/v1/electronics/fit",
        headers={"X-CSRF-Token": tok},
        json={"slugs": [slug], "uses": ["study", "office"]},
    )
    assert fit_res.status_code == 200
    assert fit_res.json()["data"]["items"][0]["verdict"] in ("great", "ok", "not_ideal", "unknown")

    own_res = await client.get(f"/api/v1/products/{slug}/ownership?years=3&hours=4")
    assert own_res.status_code == 200
    assert own_res.json()["data"]["totalOwnershipPaise"] >= own_res.json()["data"]["purchasePaise"]


@pytest.mark.asyncio
async def test_beauty_routine_and_clashes(client: AsyncClient) -> None:
    hdrs = await _cust_headers(client)
    res = await client.put(
        "/api/v1/me/routine",
        headers=hdrs,
        json={
            "amSteps": [
                {
                    "slot": "Serum",
                    "productSlug": "vitamin-c-serum",
                    "productName": "Vitamin C Serum",
                    "activeIngredients": ["Vitamin C"],
                    "estDays": 45,
                },
                {
                    "slot": "Exfoliant",
                    "productSlug": "aha-toner",
                    "productName": "AHA Toner",
                    "activeIngredients": ["AHA"],
                    "estDays": 45,
                },
            ],
            "pmSteps": [],
            "autoOrder": True,
        },
    )
    assert res.status_code == 200
    assert len(res.json()["data"]["clashes"]) >= 1


@pytest.mark.asyncio
async def test_freshness_grade_photo_and_claim(client: AsyncClient) -> None:
    order_code, item_id = await _make_order_for_cu001(status="delivered", department="food")
    pack_hdrs = await _staff_headers(client, "WH-421")
    gp_res = await client.post(
        f"/api/v1/fulfilment/orders/{order_code}/items/{item_id}/grade-photo",
        headers=pack_hdrs,
        json={
            "photoKey": "grade_photo/sample.webp",
            "packedGrade": "A",
            "packedRipeness": "ready_to_eat",
        },
    )
    assert gp_res.status_code == 200
    assert gp_res.json()["data"]["packedGrade"] == "A"

    cust_hdrs = await _cust_headers(client)
    clm = await client.post(
        f"/api/v1/me/orders/{order_code}/items/{item_id}/freshness-claim",
        headers=cust_hdrs,
        json={"reason": "Tomatoes arrived bruised", "photoKey": "support/test.jpg"},
    )
    assert clm.status_code == 201
    assert clm.json()["data"]["caseCode"].startswith("CASE-")


@pytest.mark.asyncio
async def test_arrival_handshake_guard_pass_and_map_pin(client: AsyncClient) -> None:
    order_code, _ = await _make_order_for_cu001(
        status="out_for_delivery", department="food", assign_partner="DL-501"
    )
    del_hdrs = await _staff_headers(client, "DL-501")
    arr = await client.post(
        f"/api/v1/delivery/{order_code}/arrived",
        headers=del_hdrs,
        json={"note": "At main gate"},
    )
    assert arr.status_code == 200
    token = arr.json()["data"]["guardPassToken"]

    pub = await client.get(f"/api/v1/pass/{token}")
    assert pub.status_code == 200
    assert pub.json()["data"]["valid"] is True
    assert pub.json()["data"]["orderCode"] == order_code

    cust_hdrs = await _cust_headers(client)
    resp = await client.post(
        f"/api/v1/me/orders/{order_code}/arrival-response",
        headers=cust_hdrs,
        json={"response": "leave_at_guard"},
    )
    assert resp.status_code == 200
    assert resp.json()["data"]["customerResponse"] == "leave_at_guard"

    # Map pin validation
    factory = get_session_factory()
    async with factory() as db:
        addr = await db.scalar(select(CustomerAddress).limit(1))
        assert addr is not None
        addr_id = str(addr.id)
    ok_pin = await client.put(
        f"/api/v1/me/addresses/{addr_id}/pin",
        headers=cust_hdrs,
        json={"lat": 11.0168, "lng": 76.9558},
    )
    assert ok_pin.status_code == 200

    bad_pin = await client.put(
        f"/api/v1/me/addresses/{addr_id}/pin",
        headers=cust_hdrs,
        json={"lat": 28.6139, "lng": 77.2090},
    )
    assert bad_pin.status_code == 422


@pytest.mark.asyncio
async def test_slot_nudge_cod_to_upi_and_heavy_load_earnings(client: AsyncClient) -> None:
    order_code, _ = await _make_order_for_cu001(
        status="assigned_to_partner",
        department="electronics",
        payment_method="cod",
        assign_partner="DL-501",
    )
    cust_hdrs = await _cust_headers(client)
    slot_res = await client.post(
        f"/api/v1/me/orders/{order_code}/slot-action",
        headers=cust_hdrs,
        json={"action": "confirm"},
    )
    assert slot_res.status_code == 200
    assert slot_res.json()["data"]["slotConfirmation"] == "confirmed"

    pay1 = await client.post(f"/api/v1/me/orders/{order_code}/pay-online", headers=cust_hdrs)
    pay2 = await client.post(f"/api/v1/me/orders/{order_code}/pay-online", headers=cust_hdrs)
    assert pay1.status_code == 200
    assert pay1.json()["data"]["paymentCode"] == pay2.json()["data"]["paymentCode"]

    del_hdrs = await _staff_headers(client, "DL-501")
    load_res = await client.get(f"/api/v1/delivery/assignments/{order_code}/load", headers=del_hdrs)
    assert load_res.status_code == 200
    assert load_res.json()["data"]["isHeavy"] is True
    assert load_res.json()["data"]["heavyBonusPaise"] == 5000

    dec_res = await client.post(
        f"/api/v1/delivery/assignments/{order_code}/load-decision",
        headers=del_hdrs,
        json={"accept": True},
    )
    assert dec_res.status_code == 200

    # Verify earnings endpoint
    earn = await client.get("/api/v1/delivery/partner/earnings", headers=del_hdrs)
    assert earn.status_code == 200
    assert "totalEarnedPaise" in earn.json()["data"]
    assert PartnerEarningEntry is not None
