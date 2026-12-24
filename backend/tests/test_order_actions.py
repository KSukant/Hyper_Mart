from __future__ import annotations

import hmac
from datetime import timedelta
from hashlib import sha256

import pytest
from httpx import AsyncClient
from sqlalchemy import select, update

from app.core.config import get_settings
from app.core.time import today_ist
from app.db.session import get_session_factory
from app.models.catalogue import Product, Sku
from app.models.orders import Order


async def _login_customer(client: AsyncClient, phone: str) -> dict[str, str]:
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    r1 = await client.post(
        "/api/v1/auth/customer/otp/send",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone},
    )
    assert r1.status_code == 200, r1.text
    inbox = await client.get(f"/api/v1/dev/otp-inbox?phone={phone}")
    otp = inbox.json()["data"]["code"]
    r2 = await client.post(
        "/api/v1/auth/customer/otp/verify",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone, "code": otp},
    )
    assert r2.status_code == 200, r2.text
    csrf = client.cookies["hm_csrf"]
    await client.patch(
        "/api/v1/customer/profile",
        headers={"X-CSRF-Token": csrf},
        json={
            "fullName": "Order Action User",
            "email": f"{phone}@example.com",
            "acceptTerms": True,
        },
    )
    return {"X-CSRF-Token": csrf}


async def _create_address(client: AsyncClient, headers: dict[str, str], phone: str) -> str:
    r = await client.post(
        "/api/v1/customer/addresses",
        headers=headers,
        json={
            "label": "Home",
            "recipientName": "Order Action User",
            "phone": phone,
            "line1": "99 Avinashi Rd",
            "area": "Peelamedu",
            "city": "Coimbatore",
            "state": "Tamil Nadu",
            "pincode": "641004",
        },
    )
    assert r.status_code in (200, 201), r.text
    return str(r.json()["data"]["id"])


async def _create_paid_order(client: AsyncClient, phone: str) -> tuple[str, dict[str, str], str]:
    headers = await _login_customer(client, phone)
    addr_id = await _create_address(client, headers, phone)
    async with get_session_factory()() as db:
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Sku.active.is_(True), Product.active.is_(True), Sku.sold_by_weight.is_(False))
            .limit(1)
        )
        assert sku is not None
        sku_code = sku.sku_code

    tomorrow = (today_ist() + timedelta(days=1)).isoformat()
    s1 = await client.post(
        "/api/v1/checkout/sessions",
        headers=headers,
        json={
            "source": "buy_now",
            "items": [{"skuCode": sku_code, "qty": 1}],
            "addressId": addr_id,
            "slotDate": tomorrow,
            "slotCode": "s-09",
            "paymentMethod": "upi",
        },
    )
    assert s1.status_code in (200, 201), s1.text
    sess_data = s1.json()["data"]
    sess_code = sess_data["sessionCode"]
    if sess_data.get("ackRequired"):
        ack = await client.patch(
            f"/api/v1/checkout/sessions/{sess_code}", headers=headers, json={"returnRulesAck": True}
        )
        assert ack.status_code == 200, ack.text
        sess_data = ack.json()["data"]
    pay = await client.post(
        f"/api/v1/checkout/sessions/{sess_code}/pay",
        headers={**headers, "Idempotency-Key": f"pay-{sess_code}"},
        json={"paymentMethod": "upi", "expectedQuoteVersion": sess_data["quoteVersion"]},
    )
    assert pay.status_code == 200, pay.text
    pdata = pay.json()["data"]
    order_code = pdata["orderCode"]
    gw_order_id = pdata["payment"]["gatewayOrderId"]
    gw_pay_id = f"pay_mock_{order_code}"
    sig = hmac.new(
        (get_settings().razorpay_key_secret or "mock_secret").encode("utf-8"),
        f"{gw_order_id}|{gw_pay_id}".encode(),
        sha256,
    ).hexdigest()
    ver = await client.post(
        f"/api/v1/checkout/sessions/{sess_code}/verify",
        headers={**headers, "Idempotency-Key": f"ver-{sess_code}"},
        json={"gatewayOrderId": gw_order_id, "gatewayPaymentId": gw_pay_id, "signature": sig},
    )
    assert ver.status_code == 200, ver.text
    return order_code, headers, addr_id


@pytest.mark.asyncio
async def test_order_actions_matrix_ics_share_change_cancel_and_help(client: AsyncClient) -> None:
    order_code, headers, _addr_id = await _create_paid_order(client, "+919876540001")

    # 1. Actions matrix in confirmed state
    d1 = await client.get(f"/api/v1/orders/{order_code}")
    assert d1.status_code == 200
    acts = d1.json()["data"]["actions"]
    assert acts["calendar"]["allowed"] is True
    assert acts["share"]["allowed"] is True
    assert acts["change"]["allowed"] is True
    assert acts["cancel"]["allowed"] is True
    assert acts["invoice"]["allowed"] is False
    assert acts["help"]["allowed"] is True

    # 2. ICS has VTIMEZONE, TZID=Asia/Kolkata, VALARM
    ics = await client.get(f"/api/v1/orders/{order_code}/calendar.ics")
    assert ics.status_code == 200
    assert "text/calendar" in ics.headers["content-type"]
    assert "TZID:Asia/Kolkata" in ics.text
    assert "BEGIN:VTIMEZONE" in ics.text
    assert "BEGIN:VALARM" in ics.text
    assert "HyperMart delivery" in ics.text

    # 3. Share tracking: public view hides PII and 410s after revoke
    sh = await client.post(f"/api/v1/me/orders/{order_code}/share-link", headers=headers, json={})
    assert sh.status_code == 200
    token = sh.json()["data"]["token"]
    assert len(token) >= 32

    pub = await client.get(f"/api/v1/track/{token}")
    assert pub.status_code == 200
    pub_data = pub.json()["data"]
    assert pub_data["orderCode"] == order_code
    assert "address" not in pub_data
    assert "phone" not in pub_data
    assert "payablePaise" not in pub_data
    assert "customerName" not in pub_data

    # 4. Another customer gets 404
    saved_cookies = dict(client.cookies)
    saved_headers = dict(headers)
    other_headers = await _login_customer(client, "+919876540002")
    other_res = await client.post(
        f"/api/v1/me/orders/{order_code}/share-link", headers=other_headers, json={}
    )
    assert other_res.status_code == 404

    # Restore first customer session and revoke share link -> 410
    client.cookies.clear()
    client.cookies.update(saved_cookies)
    headers = saved_headers
    rev = await client.delete(f"/api/v1/me/orders/{order_code}/share-link", headers=headers)
    assert rev.status_code == 200
    pub_after = await client.get(f"/api/v1/track/{token}")
    assert pub_after.status_code == 410

    # 5. Need help reuses existing open case
    c1 = await client.post(
        "/api/v1/support/cases",
        headers=headers,
        json={"orderCode": order_code, "category": "other", "message": "First complaint"},
    )
    assert c1.status_code == 201
    case_code = c1.json()["data"]["caseCode"]
    c2 = await client.post(
        "/api/v1/support/cases",
        headers=headers,
        json={"orderCode": order_code, "category": "payment_issue", "message": "Second complaint"},
    )
    assert c2.status_code == 201
    assert c2.json()["data"]["caseCode"] == case_code
    assert c2.json()["data"].get("duplicate") is True

    # 6. Change-slot after packed -> 423 EDIT_WINDOW_CLOSED; the actions matrix agrees
    async with get_session_factory()() as db:
        await db.execute(
            update(Order).where(Order.order_code == order_code).values(status="packing")
        )
        await db.commit()

    d_packed = await client.get(f"/api/v1/orders/{order_code}")
    assert d_packed.json()["data"]["actions"]["change"]["allowed"] is False

    day2 = (today_ist() + timedelta(days=2)).isoformat()
    cs_409 = await client.post(
        f"/api/v1/me/orders/{order_code}/change-slot",
        headers={**headers, "Idempotency-Key": "slot-packed-1"},
        json={"slotDate": day2, "slotCode": "s-09"},
    )
    assert cs_409.status_code == 423

    # 7. Cancel prepaid creates refund + releases stock, and is idempotent
    async with get_session_factory()() as db:
        await db.execute(
            update(Order).where(Order.order_code == order_code).values(status="confirmed")
        )
        await db.commit()

    can1 = await client.post(
        f"/api/v1/me/orders/{order_code}/cancel",
        headers={**headers, "Idempotency-Key": "cancel-idem-1"},
        json={"reason": "Ordered by mistake"},
    )
    assert can1.status_code == 200
    assert can1.json()["data"]["status"] == "cancelled"
    assert can1.json()["data"]["refundPending"] is True
    assert can1.json()["data"]["refundCode"] is not None

    can2 = await client.post(
        f"/api/v1/me/orders/{order_code}/cancel",
        headers={**headers, "Idempotency-Key": "cancel-idem-1"},
        json={"reason": "Ordered by mistake"},
    )
    assert can2.status_code == 200
    assert can2.json()["data"]["refundCode"] == can1.json()["data"]["refundCode"]

    d_canc = await client.get(f"/api/v1/orders/{order_code}")
    assert d_canc.json()["data"]["actions"]["calendar"]["allowed"] is False
    assert d_canc.json()["data"]["actions"]["cancel"]["allowed"] is False
