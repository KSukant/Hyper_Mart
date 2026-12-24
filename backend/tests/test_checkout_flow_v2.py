from __future__ import annotations

import time
from datetime import UTC, datetime, timedelta, timezone
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import delete, func, select, update

from app.db.session import get_session_factory
from app.integrations.razorpay import register_mock_payment, reset_mock_gateway
from app.models.catalogue import Offer, Price, Product, Sku
from app.models.checkout_v2 import CheckoutSession
from app.models.inventory import StockLevel
from app.models.orders import Order
from app.services.checkout_v2_service import reconcile_pending_checkout_payments_in_session


async def _login_customer(
    client: AsyncClient, phone: str, *, full_name: str = "Checkout V2 User"
) -> dict[str, Any]:
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    r1 = await client.post(
        "/api/v1/auth/customer/otp/send",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone},
    )
    assert r1.status_code == 200, r1.text
    inbox_r = await client.get(f"/api/v1/dev/otp-inbox?phone={phone}")
    assert inbox_r.status_code == 200, inbox_r.text
    otp_code = inbox_r.json()["data"]["code"]
    r2 = await client.post(
        "/api/v1/auth/customer/otp/verify",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone, "code": otp_code},
    )
    assert r2.status_code == 200, r2.text
    csrf = client.cookies["hm_csrf"]
    prof = await client.patch(
        "/api/v1/customer/profile",
        headers={"X-CSRF-Token": csrf},
        json={
            "fullName": full_name,
            "email": f"{phone}@example.com",
            "acceptTerms": True,
        },
    )
    assert prof.status_code == 200, prof.text
    return {"X-CSRF-Token": csrf}


async def _create_address(client: AsyncClient, headers: dict[str, str], phone: str) -> str:
    r = await client.post(
        "/api/v1/customer/addresses",
        headers=headers,
        json={
            "label": "Home",
            "recipientName": "Checkout V2",
            "phone": phone,
            "line1": "12 Gandhi St",
            "area": "Race Course",
            "city": "Coimbatore",
            "state": "Tamil Nadu",
            "pincode": "641004",
            "isDefault": True,
        },
    )
    assert r.status_code == 201, r.text
    return str(r.json()["data"]["id"])


async def _ack_rules(
    client: AsyncClient, headers: dict[str, str], sess: dict[str, object]
) -> dict[str, object]:
    """Special-rule items (not returnable, exchange only) need the return-rules tick."""
    if not sess.get("ackRequired"):
        return sess
    r = await client.patch(
        f"/api/v1/checkout/sessions/{sess['sessionCode']}",
        headers=headers,
        json={"returnRulesAck": True},
    )
    assert r.status_code == 200, r.text
    return dict(r.json()["data"])


def _tomorrow_ist() -> str:
    ist = timezone(timedelta(hours=5, minutes=30))
    return (datetime.now(ist) + timedelta(days=1)).date().isoformat()


@pytest.mark.asyncio
async def test_checkout_v2_buy_now_isolation_ownership_best_offer_changes_and_stale_quote(
    client: AsyncClient,
) -> None:
    phone1 = f"9{int(time.time() * 1000) % 10**9:09d}"
    headers1 = await _login_customer(client, phone1, full_name="Buyer One")
    addr_id = await _create_address(client, headers1, phone1)

    orig_price_paise: int | None = None
    orig_mrp_paise: int | None = None

    factory = get_session_factory()
    try:
        async with factory() as db:
            skus = list(
                (
                    await db.scalars(
                        select(Sku)
                        .where(Sku.active.is_(True), Sku.sold_by_weight.is_(False))
                        .order_by(Sku.sku_code)
                        .limit(2)
                    )
                ).all()
            )
            assert len(skus) == 2
            sku_a, sku_b = skus[0], skus[1]
            prod_a = await db.scalar(select(Product).where(Product.id == sku_a.product_id))
            assert prod_a is not None
            now = datetime.now(UTC)
            db.add_all(
                [
                    Offer(
                        offer_code="OF-CV2-10",
                        product_code=prod_a.product_code,
                        city_codes=["cbe"],
                        offer_type="deal",
                        label="10% Deal",
                        discount_pct=10,
                        member_extra_pct=0,
                        starts_at=now - timedelta(hours=1),
                        ends_at=now + timedelta(days=2),
                        active=True,
                    ),
                    Offer(
                        offer_code="OF-CV2-25",
                        product_code=prod_a.product_code,
                        city_codes=["cbe"],
                        offer_type="deal",
                        label="25% Best Deal",
                        discount_pct=25,
                        member_extra_pct=0,
                        starts_at=now - timedelta(hours=1),
                        ends_at=now + timedelta(days=2),
                        active=True,
                    ),
                ]
            )
            await db.commit()

        # Put sku_b in cart
        c_res = await client.post(
            "/api/v1/cart/items",
            headers=headers1,
            json={"skuCode": sku_b.sku_code, "qty": 1, "pincode": "641004"},
        )
        assert c_res.status_code == 201, c_res.text

        # 1. Buy Now session has ONLY sku_a; cart stays untouched
        bn_res = await client.post(
            "/api/v1/checkout/sessions",
            headers=headers1,
            json={
                "source": "buy_now",
                "items": [{"skuCode": sku_a.sku_code, "qty": 2}],
                "addressId": addr_id,
                "slotDate": _tomorrow_ist(),
                "slotCode": "s-15",
                "paymentMethod": "upi",
            },
        )
        assert bn_res.status_code == 201, bn_res.text
        sess = bn_res.json()["data"]
        assert len(sess["items"]) == 1
        assert sess["items"][0]["skuCode"] == sku_a.sku_code

        cart_after = await client.get("/api/v1/cart")
        assert cart_after.status_code == 200
        cart_lines = (
            cart_after.json()["data"].get("lines") or cart_after.json()["data"].get("items") or []
        )
        assert len(cart_lines) == 1
        assert cart_lines[0]["skuCode"] == sku_b.sku_code

        # 2. Best offer picks max saving from real offers table
        offers = sess["quote"]["otherOffers"]
        eligible_savings = [o["savingPaise"] for o in offers if o["eligible"]]
        assert eligible_savings
        assert sess["quote"]["bestOffer"]["code"] == "OF-CV2-25"
        assert sess["quote"]["bestOffer"]["savingPaise"] == max(eligible_savings)

        # 3. PATCH returns changes[] when price changes in DB
        async with factory() as db:
            pr = await db.scalar(
                select(Price).where(Price.sku_id == sku_a.id, Price.city_code == "cbe")
            )
            assert pr is not None
            orig_price_paise = pr.price_paise
            orig_mrp_paise = pr.mrp_paise
            pr.price_paise = pr.price_paise + 1000
            pr.mrp_paise = max(pr.mrp_paise, pr.price_paise)
            await db.commit()

        patch_price = await client.patch(
            f"/api/v1/checkout/sessions/{sess['sessionCode']}",
            headers=headers1,
            json={"paymentMethod": "cod"},
        )
        assert patch_price.status_code == 200, patch_price.text
        patched = patch_price.json()["data"]
        assert patched["quoteVersion"] > sess["quoteVersion"]
        assert any("price updated" in c for c in patched["changes"])

        # 4. Pay with stale quoteVersion -> 409 QUOTE_CHANGED
        stale_pay = await client.post(
            f"/api/v1/checkout/sessions/{sess['sessionCode']}/pay",
            headers={**headers1, "Idempotency-Key": f"idem-stale-{int(time.time() * 1000)}"},
            json={"expectedQuoteVersion": sess["quoteVersion"], "paymentMethod": "cod"},
        )
        assert stale_pay.status_code == 409
        assert stale_pay.json()["error"]["code"] == "QUOTE_CHANGED"

        # 5. Another customer gets 404 for this session
        phone2 = f"9{(int(time.time() * 1000) + 77) % 10**9:09d}"
        await _login_customer(client, phone2, full_name="Buyer Two")
        other_get = await client.get(f"/api/v1/checkout/sessions/{sess['sessionCode']}")
        assert other_get.status_code == 404
    finally:
        async with factory() as db:
            await db.execute(delete(Offer).where(Offer.offer_code.in_(["OF-CV2-10", "OF-CV2-25"])))
            if orig_price_paise is not None and orig_mrp_paise is not None:
                await db.execute(
                    update(Price)
                    .where(Price.sku_id == sku_a.id, Price.city_code == "cbe")
                    .values(price_paise=orig_price_paise, mrp_paise=orig_mrp_paise)
                )
            await db.commit()


@pytest.mark.asyncio
async def test_checkout_v2_verify_bad_signature_retry_reuses_order_and_ics_owner_only(
    client: AsyncClient,
) -> None:
    reset_mock_gateway()
    phone1 = f"9{(int(time.time() * 1000) + 123) % 10**9:09d}"
    headers1 = await _login_customer(client, phone1, full_name="Retry Buyer")
    addr_id = await _create_address(client, headers1, phone1)

    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(
            select(Sku).where(Sku.active.is_(True), Sku.sold_by_weight.is_(False)).limit(1)
        )
        assert sku is not None

    bn = await client.post(
        "/api/v1/checkout/sessions",
        headers=headers1,
        json={
            "source": "buy_now",
            "items": [{"skuCode": sku.sku_code, "qty": 1}],
            "addressId": addr_id,
            "slotDate": _tomorrow_ist(),
            "slotCode": "s-15",
            "paymentMethod": "upi",
        },
    )
    assert bn.status_code == 201, bn.text
    sess = await _ack_rules(client, headers1, bn.json()["data"])

    pay1 = await client.post(
        f"/api/v1/checkout/sessions/{sess['sessionCode']}/pay",
        headers={**headers1, "Idempotency-Key": f"idem-r1-{int(time.time() * 1000)}"},
        json={"expectedQuoteVersion": sess["quoteVersion"], "paymentMethod": "upi"},
    )
    assert pay1.status_code == 200, pay1.text
    order_code = pay1.json()["data"]["orderCode"]
    gw_order_1 = pay1.json()["data"]["payment"]["gatewayOrderId"]

    # Bad signature rejected
    bad_ver = await client.post(
        f"/api/v1/checkout/sessions/{sess['sessionCode']}/verify",
        headers=headers1,
        json={
            "gatewayOrderId": gw_order_1,
            "gatewayPaymentId": "pay_mock_bad_1",
            "signature": "invalid_signature_0000",
        },
    )
    assert bad_ver.status_code == 400

    # Retry with another method reuses the SAME order (no duplicate order created)
    pay2 = await client.post(
        f"/api/v1/checkout/sessions/{sess['sessionCode']}/pay",
        headers={**headers1, "Idempotency-Key": f"idem-r2-{int(time.time() * 1000)}"},
        json={"expectedQuoteVersion": sess["quoteVersion"], "paymentMethod": "card"},
    )
    assert pay2.status_code == 200, pay2.text
    assert pay2.json()["data"]["orderCode"] == order_code

    async with factory() as db:
        cnt = await db.scalar(select(func.count(Order.id)).where(Order.order_code == order_code))
        assert cnt == 1

    # Complete via COD switch on retry (409 QUOTE_CHANGED for COD fee -> confirm v2)
    pay_cod_409 = await client.post(
        f"/api/v1/checkout/sessions/{sess['sessionCode']}/pay",
        headers={**headers1, "Idempotency-Key": f"idem-cod1-{int(time.time() * 1000)}"},
        json={"expectedQuoteVersion": sess["quoteVersion"], "paymentMethod": "cod"},
    )
    assert pay_cod_409.status_code == 409
    new_qv = pay_cod_409.json()["error"]["details"]["quoteVersion"]
    pay_cod = await client.post(
        f"/api/v1/checkout/sessions/{sess['sessionCode']}/pay",
        headers={**headers1, "Idempotency-Key": f"idem-cod2-{int(time.time() * 1000)}"},
        json={"expectedQuoteVersion": new_qv, "paymentMethod": "cod"},
    )
    assert pay_cod.status_code == 200, pay_cod.text
    assert pay_cod.json()["data"]["status"] == "converted"

    ics_ok = await client.get(f"/api/v1/orders/{order_code}/calendar.ics")
    assert ics_ok.status_code == 200
    assert "BEGIN:VCALENDAR" in ics_ok.text
    assert order_code in ics_ok.text

    # Another customer cannot download .ics
    phone2 = f"9{(int(time.time() * 1000) + 456) % 10**9:09d}"
    await _login_customer(client, phone2, full_name="Other User")
    ics_404 = await client.get(f"/api/v1/orders/{order_code}/calendar.ics")
    assert ics_404.status_code == 404


@pytest.mark.asyncio
async def test_checkout_v2_reconciliation_and_expired_hold_rehold_or_unavailable(
    client: AsyncClient,
) -> None:
    reset_mock_gateway()
    phone = f"9{(int(time.time() * 1000) + 789) % 10**9:09d}"
    headers = await _login_customer(client, phone, full_name="Reconcile Buyer")
    addr_id = await _create_address(client, headers, phone)

    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(
            select(Sku).where(Sku.active.is_(True), Sku.sold_by_weight.is_(False)).limit(1)
        )
        assert sku is not None
        sl = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == sku.id, StockLevel.warehouse_code == "wh-cbe-01"
            )
        )
        assert sl is not None
        orig_on_hand = sl.on_hand
        orig_reserved = sl.reserved

    try:
        bn = await client.post(
            "/api/v1/checkout/sessions",
            headers=headers,
            json={
                "source": "buy_now",
                "items": [{"skuCode": sku.sku_code, "qty": 1}],
                "addressId": addr_id,
                "slotDate": _tomorrow_ist(),
                "slotCode": "s-15",
                "paymentMethod": "upi",
            },
        )
        assert bn.status_code == 201, bn.text
        sess = await _ack_rules(client, headers, bn.json()["data"])

        pay = await client.post(
            f"/api/v1/checkout/sessions/{sess['sessionCode']}/pay",
            headers={**headers, "Idempotency-Key": f"idem-rec-{int(time.time() * 1000)}"},
            json={"expectedQuoteVersion": sess["quoteVersion"], "paymentMethod": "upi"},
        )
        assert pay.status_code == 200
        gw_order_id = pay.json()["data"]["payment"]["gatewayOrderId"]
        order_code = pay.json()["data"]["orderCode"]

        register_mock_payment(
            "pay_mock_reconcile_1",
            {
                "id": "pay_mock_reconcile_1",
                "order_id": gw_order_id,
                "status": "captured",
                "captured": True,
                "amount": sess["quote"]["summary"]["totalPaise"],
            },
        )

        async with factory() as db:
            reconciled = await reconcile_pending_checkout_payments_in_session(
                db, at=datetime.now(UTC) + timedelta(minutes=5)
            )
            await db.commit()
            assert reconciled >= 1
            ord_row = await db.scalar(select(Order).where(Order.order_code == order_code))
            assert ord_row is not None
            assert ord_row.payment_status == "successful"

        # Expired hold re-hold when stock is free
        bn2 = await client.post(
            "/api/v1/checkout/sessions",
            headers=headers,
            json={
                "source": "buy_now",
                "items": [{"skuCode": sku.sku_code, "qty": 1}],
                "addressId": addr_id,
                "slotDate": _tomorrow_ist(),
                "slotCode": "s-15",
                "paymentMethod": "cod",
            },
        )
        assert bn2.status_code == 201
        code2 = bn2.json()["data"]["sessionCode"]
        async with factory() as db:
            s_row = await db.scalar(
                select(CheckoutSession).where(CheckoutSession.session_code == code2)
            )
            assert s_row is not None
            s_row.status = "expired"
            s_row.hold_expires_at = None
            await db.commit()

        rehold = await client.patch(
            f"/api/v1/checkout/sessions/{code2}",
            headers=headers,
            json={"rehold": True},
        )
        assert rehold.status_code == 200
        assert rehold.json()["data"]["status"] == "open"
        assert rehold.json()["data"]["holdExpiresAt"] is not None

        # Expired hold reports unavailable when stock is exhausted
        async with factory() as db:
            s_row = await db.scalar(
                select(CheckoutSession).where(CheckoutSession.session_code == code2)
            )
            assert s_row is not None
            s_row.status = "expired"
            s_row.hold_expires_at = None
            await db.execute(
                update(StockLevel)
                .where(StockLevel.sku_id == sku.id, StockLevel.warehouse_code == "wh-cbe-01")
                .values(on_hand=0, reserved=0)
            )
            await db.commit()

        rehold_unavail = await client.patch(
            f"/api/v1/checkout/sessions/{code2}",
            headers=headers,
            json={"rehold": True},
        )
        assert rehold_unavail.status_code == 200
        assert rehold_unavail.json()["data"]["holdExpiresAt"] is None
        assert len(rehold_unavail.json()["data"]["stockIssues"]) == 1
    finally:
        async with factory() as db:
            await db.execute(
                update(StockLevel)
                .where(StockLevel.sku_id == sku.id, StockLevel.warehouse_code == "wh-cbe-01")
                .values(on_hand=orig_on_hand, reserved=orig_reserved)
            )
            await db.commit()
