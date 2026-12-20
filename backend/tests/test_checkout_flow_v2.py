from __future__ import annotations

import time
from datetime import UTC, datetime, timedelta, timezone
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select

from app.db.session import get_session_factory
from app.integrations.razorpay import register_mock_payment, reset_mock_gateway
from app.models.catalogue import Sku
from app.models.checkout_v2 import CheckoutSession
from app.models.orders import Order
from app.services.checkout_v2_service import (
    reconcile_pending_checkout_payments_in_session,
)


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

    factory = get_session_factory()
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
            "items": [{"skuCode": sku_a.sku_code, "qty": 4}],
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

    # 2. Best offer auto-applied (max saving among eligible offers)
    offers = sess["quote"]["otherOffers"]
    eligible_savings = [o["savingPaise"] for o in offers if o["eligible"]]
    if eligible_savings:
        assert sess["quote"]["bestOffer"]["savingPaise"] == max(eligible_savings)

    # 3. PATCH returns changes[] when switching payment method to COD (adds COD fee)
    patch_cod = await client.patch(
        f"/api/v1/checkout/sessions/{sess['sessionCode']}",
        headers=headers1,
        json={"paymentMethod": "cod"},
    )
    assert patch_cod.status_code == 200, patch_cod.text
    patched = patch_cod.json()["data"]
    assert patched["quoteVersion"] > sess["quoteVersion"]
    assert any("COD" in c for c in patched["changes"])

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
    sess = bn.json()["data"]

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

    factory = get_session_factory()
    async with factory() as db:
        cnt = await db.scalar(select(func.count(Order.id)).where(Order.order_code == order_code))
        assert cnt == 1

    # Complete via COD switch on retry (returns 409 QUOTE_CHANGED for ₹25 COD fee -> confirm v2)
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
async def test_checkout_v2_reconciliation_and_expired_hold_rehold(client: AsyncClient) -> None:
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
    sess = bn.json()["data"]

    # Pay to enter payment_pending
    pay = await client.post(
        f"/api/v1/checkout/sessions/{sess['sessionCode']}/pay",
        headers={**headers, "Idempotency-Key": f"idem-rec-{int(time.time() * 1000)}"},
        json={"expectedQuoteVersion": sess["quoteVersion"], "paymentMethod": "upi"},
    )
    assert pay.status_code == 200
    gw_order_id = pay.json()["data"]["payment"]["gatewayOrderId"]
    order_code = pay.json()["data"]["orderCode"]

    # Register captured payment on mock gateway & run reconciliation job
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

    factory = get_session_factory()
    async with factory() as db:
        reconciled = await reconcile_pending_checkout_payments_in_session(
            db, at=datetime.now(UTC) + timedelta(minutes=5)
        )
        await db.commit()
        assert reconciled >= 1
        ord_row = await db.scalar(select(Order).where(Order.order_code == order_code))
        assert ord_row is not None
        assert ord_row.payment_status == "successful"

    # Expired hold re-hold test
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
