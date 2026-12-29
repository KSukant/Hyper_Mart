"""7 focused tests for Phone Orders ("Order on call") covering §J."""

from __future__ import annotations

import json
import re
from datetime import UTC, date, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select, update

from app.core.config import get_settings
from app.db.session import get_redis, get_session_factory
from app.models.catalogue import Price, Sku
from app.models.governance import AuditLog
from app.models.inventory import StockLevel
from app.models.orders import Order
from app.models.phone_orders import PaymentLink, PhoneOrderOtp
from app.models.refunds import Refund
from app.seed.seed_phone_orders_demo import seed_phone_orders_demo_in_session
from app.services.phone_orders_service import (
    expire_payment_links_in_session,
    verify_public_payment_link,
)


async def _staff_headers(
    client: AsyncClient, employee_id: str, portal: str = "operations"
) -> dict[str, str]:
    settings = get_settings()
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies.get("hm_csrf") or ""
    res = await client.post(
        "/api/v1/auth/staff/login",
        headers={"X-CSRF-Token": csrf},
        json={
            "employeeId": employee_id,
            "credential": settings.DEV_STAFF_PASSWORD,
            "portal": portal,
        },
    )
    assert res.status_code == 200, res.text
    csrf = client.cookies.get("hm_csrf") or csrf
    return {"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"}


async def _latest_sms_otp() -> str:
    redis = get_redis()
    raw = await redis.lindex("hm:dev:sms_inbox", 0)
    assert raw is not None
    entry = json.loads(raw)
    m = re.search(r"Code (\d{6})\b", entry["message"])
    assert m is not None, entry["message"]
    return m.group(1)


async def _sku_code(idx: int = 0) -> str:
    async with get_session_factory()() as db:
        skus = (
            await db.scalars(select(Sku).where(Sku.active.is_(True)).order_by(Sku.sku_code.asc()))
        ).all()
        assert len(skus) > idx
        return skus[idx].sku_code


@pytest.mark.asyncio
async def test_1_order_assistant_scope_and_isolation(client: AsyncClient) -> None:
    """1) order_assistant cannot access refunds/admin/finance; other's order -> 404."""
    async with get_session_factory()() as db:
        await seed_phone_orders_demo_in_session(db)

    oa1 = await _staff_headers(client, "OA-601")
    for forbidden_path in (
        "/api/v1/refunds",
        "/api/v1/admin/staff",
        "/api/v1/admin/settings",
        "/api/v1/reports/sales",
        "/api/v1/cod/summary",
        "/api/v1/admin/phone-orders",
        "/api/v1/admin/phone-orders/report",
    ):
        assert (await client.get(forbidden_path, headers=oa1)).status_code == 403

    # OA-601 creates a phone order; OA-602 must get 404 on it
    lookup = await client.post(
        "/api/v1/phone-orders/customers/lookup",
        headers=oa1,
        json={"phone": "9876500101"},
    )
    assert lookup.status_code == 200
    cid = lookup.json()["data"]["id"]
    addr_id = lookup.json()["data"]["addresses"][0]["id"]
    sku = await _sku_code(0)

    sess_res = await client.post(
        "/api/v1/phone-orders/sessions", headers=oa1, json={"customerId": cid}
    )
    assert sess_res.status_code == 201
    scode = sess_res.json()["data"]["sessionCode"]
    slot_day = (date.today() + timedelta(days=1)).isoformat()
    patch_res = await client.patch(
        f"/api/v1/phone-orders/sessions/{scode}",
        headers=oa1,
        json={
            "items": [{"skuCode": sku, "qty": 1}],
            "addressId": addr_id,
            "slotDate": slot_day,
            "slotCode": "s-07",
            "paymentMethod": "cod",
            "returnRulesAckLines": ["ack"],
        },
    )
    assert patch_res.status_code == 200
    qver = patch_res.json()["data"]["quoteVersion"]

    send_res = await client.post(f"/api/v1/phone-orders/sessions/{scode}/send-otp", headers=oa1)
    assert send_res.status_code == 200, send_res.text
    otp = await _latest_sms_otp()
    ver_res = await client.post(
        f"/api/v1/phone-orders/sessions/{scode}/verify-otp",
        headers=oa1,
        json={"otp": otp, "quoteVersion": qver},
    )
    assert ver_res.status_code == 200
    ocode = ver_res.json()["data"]["orderCode"]

    assert (await client.get(f"/api/v1/phone-orders/{ocode}", headers=oa1)).status_code == 200
    oa2 = await _staff_headers(client, "OA-602")
    assert (await client.get(f"/api/v1/phone-orders/{ocode}", headers=oa2)).status_code == 404


@pytest.mark.asyncio
async def test_2_lookup_masked_and_reveal_audited(client: AsyncClient) -> None:
    """2) Lookup returns masked PII only (no full address/email); reveal writes an audit entry."""
    async with get_session_factory()() as db:
        await seed_phone_orders_demo_in_session(db)

    oa1 = await _staff_headers(client, "OA-601")
    res = await client.post(
        "/api/v1/phone-orders/customers/lookup",
        headers=oa1,
        json={"phone": "9876500101"},
    )
    assert res.status_code == 200
    body_text = json.dumps(res.json())
    assert "42 Avinashi Road" not in body_text
    assert "ramesh.po@example.test" not in body_text
    assert res.json()["data"]["masked"] is True
    cid = res.json()["data"]["id"]

    rev = await client.post(
        f"/api/v1/phone-orders/customers/{cid}/reveal",
        headers=oa1,
        json={"field": "email", "reason": "Verify delivery email on call"},
    )
    assert rev.status_code == 200
    assert rev.json()["data"]["value"] == "ramesh.po@example.test"

    async with get_session_factory()() as db:
        aud = await db.scalar(
            select(AuditLog)
            .where(AuditLog.action == "customer.contact_revealed", AuditLog.actor_id == "OA-601")
            .order_by(AuditLog.created_at.desc())
        )
        assert aud is not None


@pytest.mark.asyncio
async def test_3_otp_required_lockout_and_hashed(client: AsyncClient) -> None:
    """3) Order requires verified OTP; 3 wrong attempts -> locked (423); OTP never stored plain."""
    async with get_session_factory()() as db:
        await seed_phone_orders_demo_in_session(db)

    oa1 = await _staff_headers(client, "OA-601")
    lookup = await client.post(
        "/api/v1/phone-orders/customers/lookup", headers=oa1, json={"phone": "9876500101"}
    )
    cid = lookup.json()["data"]["id"]
    addr_id = lookup.json()["data"]["addresses"][0]["id"]
    sku = await _sku_code(1)

    scode = (
        await client.post("/api/v1/phone-orders/sessions", headers=oa1, json={"customerId": cid})
    ).json()["data"]["sessionCode"]
    slot_day = (date.today() + timedelta(days=1)).isoformat()
    patch_res = await client.patch(
        f"/api/v1/phone-orders/sessions/{scode}",
        headers=oa1,
        json={
            "items": [{"skuCode": sku, "qty": 1}],
            "addressId": addr_id,
            "slotDate": slot_day,
            "slotCode": "s-07",
            "paymentMethod": "cod",
            "returnRulesAckLines": ["ack"],
        },
    )
    qver = patch_res.json()["data"]["quoteVersion"]

    # Cannot verify before sending
    before_send = await client.post(
        f"/api/v1/phone-orders/sessions/{scode}/verify-otp",
        headers=oa1,
        json={"otp": "000000", "quoteVersion": qver},
    )
    assert before_send.status_code == 422

    await client.post(f"/api/v1/phone-orders/sessions/{scode}/send-otp", headers=oa1)
    real_otp = await _latest_sms_otp()

    async with get_session_factory()() as db:
        otp_row = await db.scalar(select(PhoneOrderOtp).order_by(PhoneOrderOtp.created_at.desc()))
        assert otp_row is not None
        assert real_otp not in otp_row.code_hash

    wrong = "000000" if real_otp != "000000" else "111111"
    for _ in range(2):
        r = await client.post(
            f"/api/v1/phone-orders/sessions/{scode}/verify-otp",
            headers=oa1,
            json={"otp": wrong, "quoteVersion": qver},
        )
        assert r.status_code == 422
    locked = await client.post(
        f"/api/v1/phone-orders/sessions/{scode}/verify-otp",
        headers=oa1,
        json={"otp": wrong, "quoteVersion": qver},
    )
    assert locked.status_code == 423


@pytest.mark.asyncio
async def test_4_quote_change_between_send_and_verify_returns_409(client: AsyncClient) -> None:
    """4) Quote change between send-otp and verify -> 409 QUOTE_CHANGED and no order created."""
    async with get_session_factory()() as db:
        await seed_phone_orders_demo_in_session(db)

    oa1 = await _staff_headers(client, "OA-601")
    lookup = await client.post(
        "/api/v1/phone-orders/customers/lookup", headers=oa1, json={"phone": "9876500101"}
    )
    cid = lookup.json()["data"]["id"]
    addr_id = lookup.json()["data"]["addresses"][0]["id"]
    sku = await _sku_code(2)

    scode = (
        await client.post("/api/v1/phone-orders/sessions", headers=oa1, json={"customerId": cid})
    ).json()["data"]["sessionCode"]
    slot_day = (date.today() + timedelta(days=1)).isoformat()
    patch_res = await client.patch(
        f"/api/v1/phone-orders/sessions/{scode}",
        headers=oa1,
        json={
            "items": [{"skuCode": sku, "qty": 1}],
            "addressId": addr_id,
            "slotDate": slot_day,
            "slotCode": "s-07",
            "paymentMethod": "cod",
            "returnRulesAckLines": ["ack"],
        },
    )
    qver = patch_res.json()["data"]["quoteVersion"]
    await client.post(f"/api/v1/phone-orders/sessions/{scode}/send-otp", headers=oa1)
    otp = await _latest_sms_otp()

    async with get_session_factory()() as db:
        sku_row = await db.scalar(select(Sku).where(Sku.sku_code == sku))
        assert sku_row is not None
        pr = await db.scalar(
            select(Price).where(Price.sku_id == sku_row.id, Price.city_code == "cbe")
        )
        assert pr is not None
        orig_price = pr.price_paise
        pr.price_paise = orig_price + 5000
        pr.mrp_paise = max(pr.mrp_paise, pr.price_paise)
        await db.commit()

    try:
        res = await client.post(
            f"/api/v1/phone-orders/sessions/{scode}/verify-otp",
            headers=oa1,
            json={"otp": otp, "quoteVersion": qver},
        )
        assert res.status_code == 409
    finally:
        async with get_session_factory()() as db:
            sku_row = await db.scalar(select(Sku).where(Sku.sku_code == sku))
            assert sku_row is not None
            await db.execute(
                update(Price).where(Price.sku_id == sku_row.id).values(price_paise=orig_price)
            )
            await db.commit()


@pytest.mark.asyncio
async def test_5_risky_vs_trusted_cod_phone_orders(client: AsyncClient) -> None:
    """5) Risky COD creates advance payment link & awaits payment; trusted COD confirms at once."""
    async with get_session_factory()() as db:
        await seed_phone_orders_demo_in_session(db)

    oa1 = await _staff_headers(client, "OA-601")
    sku = await _sku_code(3)
    slot_day = (date.today() + timedelta(days=1)).isoformat()

    # Trusted customer -> confirmed immediately, no extra COD confirm step
    tr_lookup = await client.post(
        "/api/v1/phone-orders/customers/lookup", headers=oa1, json={"phone": "9876500101"}
    )
    tr_cid = tr_lookup.json()["data"]["id"]
    tr_addr = tr_lookup.json()["data"]["addresses"][0]["id"]
    tr_s = (
        await client.post("/api/v1/phone-orders/sessions", headers=oa1, json={"customerId": tr_cid})
    ).json()["data"]["sessionCode"]
    tr_p = await client.patch(
        f"/api/v1/phone-orders/sessions/{tr_s}",
        headers=oa1,
        json={
            "items": [{"skuCode": sku, "qty": 1}],
            "addressId": tr_addr,
            "slotDate": slot_day,
            "slotCode": "s-07",
            "paymentMethod": "cod",
            "returnRulesAckLines": ["ack"],
        },
    )
    await client.post(f"/api/v1/phone-orders/sessions/{tr_s}/send-otp", headers=oa1)
    tr_otp = await _latest_sms_otp()
    tr_v = await client.post(
        f"/api/v1/phone-orders/sessions/{tr_s}/verify-otp",
        headers=oa1,
        json={"otp": tr_otp, "quoteVersion": tr_p.json()["data"]["quoteVersion"]},
    )
    assert tr_v.status_code == 200
    assert tr_v.json()["data"]["status"] == "confirmed"
    assert tr_v.json()["data"]["paymentLink"] is None

    # Risky customer -> awaiting_payment + 20% advance link
    rk_lookup = await client.post(
        "/api/v1/phone-orders/customers/lookup", headers=oa1, json={"phone": "9876500102"}
    )
    rk_cid = rk_lookup.json()["data"]["id"]
    rk_addr = rk_lookup.json()["data"]["addresses"][0]["id"]
    rk_s = (
        await client.post("/api/v1/phone-orders/sessions", headers=oa1, json={"customerId": rk_cid})
    ).json()["data"]["sessionCode"]
    rk_p = await client.patch(
        f"/api/v1/phone-orders/sessions/{rk_s}",
        headers=oa1,
        json={
            "items": [{"skuCode": sku, "qty": 1}],
            "addressId": rk_addr,
            "slotDate": slot_day,
            "slotCode": "s-07",
            "paymentMethod": "cod",
            "returnRulesAckLines": ["ack"],
        },
    )
    await client.post(f"/api/v1/phone-orders/sessions/{rk_s}/send-otp", headers=oa1)
    rk_otp = await _latest_sms_otp()
    rk_v = await client.post(
        f"/api/v1/phone-orders/sessions/{rk_s}/verify-otp",
        headers=oa1,
        json={"otp": rk_otp, "quoteVersion": rk_p.json()["data"]["quoteVersion"]},
    )
    assert rk_v.status_code == 200
    assert rk_v.json()["data"]["status"] == "awaiting_payment"
    assert rk_v.json()["data"]["paymentLink"]["purpose"] == "cod_advance"


@pytest.mark.asyncio
async def test_6_expired_payment_link_cancels_and_late_payment_refunds(client: AsyncClient) -> None:
    """6) Expired payment link job cancels order & releases stock; late payment creates refund."""
    async with get_session_factory()() as db:
        await seed_phone_orders_demo_in_session(db)

    oa1 = await _staff_headers(client, "OA-601")
    sku = await _sku_code(4)
    slot_day = (date.today() + timedelta(days=1)).isoformat()
    lookup = await client.post(
        "/api/v1/phone-orders/customers/lookup", headers=oa1, json={"phone": "9876500101"}
    )
    cid = lookup.json()["data"]["id"]
    addr_id = lookup.json()["data"]["addresses"][0]["id"]

    async with get_session_factory()() as db:
        sku_row = await db.scalar(select(Sku).where(Sku.sku_code == sku))
        assert sku_row is not None
        sl_before = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == sku_row.id, StockLevel.warehouse_code == "wh-cbe-01"
            )
        )
        assert sl_before is not None
        reserved_before = sl_before.reserved

    scode = (
        await client.post("/api/v1/phone-orders/sessions", headers=oa1, json={"customerId": cid})
    ).json()["data"]["sessionCode"]
    p_res = await client.patch(
        f"/api/v1/phone-orders/sessions/{scode}",
        headers=oa1,
        json={
            "items": [{"skuCode": sku, "qty": 1}],
            "addressId": addr_id,
            "slotDate": slot_day,
            "slotCode": "s-07",
            "paymentMethod": "upi",
            "returnRulesAckLines": ["ack"],
        },
    )
    await client.post(f"/api/v1/phone-orders/sessions/{scode}/send-otp", headers=oa1)
    otp = await _latest_sms_otp()
    v_res = await client.post(
        f"/api/v1/phone-orders/sessions/{scode}/verify-otp",
        headers=oa1,
        json={"otp": otp, "quoteVersion": p_res.json()["data"]["quoteVersion"]},
    )
    assert v_res.status_code == 200
    ocode = v_res.json()["data"]["orderCode"]
    token = v_res.json()["data"]["paymentLink"]["token"]

    # Start payment before expiry so Payment row exists, then expire link
    start = await client.post(f"/api/v1/pay/{token}/start", headers=oa1)
    assert start.status_code == 200
    gw_order_id = start.json()["data"]["gatewayOrderId"]

    async with get_session_factory()() as db:
        await db.execute(
            update(PaymentLink)
            .where(PaymentLink.link_code == v_res.json()["data"]["paymentLink"]["linkCode"])
            .values(expires_at=datetime.now(UTC) - timedelta(minutes=5))
        )
        await db.commit()
        expired_cnt = await expire_payment_links_in_session(db)
        assert expired_cnt >= 1

        ord_after = await db.scalar(select(Order).where(Order.order_code == ocode))
        assert ord_after is not None and ord_after.status == "cancelled"
        sl_after = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == sku_row.id, StockLevel.warehouse_code == "wh-cbe-01"
            )
        )
        assert sl_after is not None and sl_after.reserved == reserved_before

    # Late payment -> refund created
    from app.integrations.razorpay import compute_checkout_signature

    cfg = get_settings()
    gw_pay_id = f"pay_late_{ocode}"
    sig = compute_checkout_signature(gw_order_id, gw_pay_id, cfg.razorpay_key_secret or "mock")
    async with get_session_factory()() as db:
        late_res = await verify_public_payment_link(
            db,
            get_redis(),
            token=token,
            gateway_order_id=gw_order_id,
            gateway_payment_id=gw_pay_id,
            signature=sig,
            settings=cfg,
        )
        assert late_res.get("refundCreated") is True
        ref = await db.scalar(select(Refund).where(Refund.refund_code == late_res["refundCode"]))
        assert ref is not None and ref.refund_source == "cancellation"


@pytest.mark.asyncio
async def test_7_duplicate_detection_requires_confirmation_tick(client: AsyncClient) -> None:
    """7) Duplicate detection flags similar order within 2h and blocks verify without tick."""
    async with get_session_factory()() as db:
        await seed_phone_orders_demo_in_session(db)

    oa1 = await _staff_headers(client, "OA-601")
    sku = await _sku_code(5)
    slot_day = (date.today() + timedelta(days=1)).isoformat()
    lookup = await client.post(
        "/api/v1/phone-orders/customers/lookup", headers=oa1, json={"phone": "9876500101"}
    )
    cid = lookup.json()["data"]["id"]
    addr_id = lookup.json()["data"]["addresses"][0]["id"]

    # First order
    s1 = (
        await client.post("/api/v1/phone-orders/sessions", headers=oa1, json={"customerId": cid})
    ).json()["data"]["sessionCode"]
    p1 = await client.patch(
        f"/api/v1/phone-orders/sessions/{s1}",
        headers=oa1,
        json={
            "items": [{"skuCode": sku, "qty": 1}],
            "addressId": addr_id,
            "slotDate": slot_day,
            "slotCode": "s-07",
            "paymentMethod": "cod",
            "returnRulesAckLines": ["ack"],
        },
    )
    await client.post(f"/api/v1/phone-orders/sessions/{s1}/send-otp", headers=oa1)
    otp1 = await _latest_sms_otp()
    v1 = await client.post(
        f"/api/v1/phone-orders/sessions/{s1}/verify-otp",
        headers=oa1,
        json={"otp": otp1, "quoteVersion": p1.json()["data"]["quoteVersion"]},
    )
    assert v1.status_code == 200

    # Second similar order within 2h -> flagged, blocked without tick, succeeds with tick
    s2 = (
        await client.post("/api/v1/phone-orders/sessions", headers=oa1, json={"customerId": cid})
    ).json()["data"]["sessionCode"]
    p2 = await client.patch(
        f"/api/v1/phone-orders/sessions/{s2}",
        headers=oa1,
        json={
            "items": [{"skuCode": sku, "qty": 1}],
            "addressId": addr_id,
            "slotDate": slot_day,
            "slotCode": "s-07",
            "paymentMethod": "cod",
            "returnRulesAckLines": ["ack"],
        },
    )
    assert p2.json()["data"]["duplicateWarning"] is not None
    await client.post(f"/api/v1/phone-orders/sessions/{s2}/send-otp", headers=oa1)
    otp2 = await _latest_sms_otp()

    blocked = await client.post(
        f"/api/v1/phone-orders/sessions/{s2}/verify-otp",
        headers=oa1,
        json={"otp": otp2, "quoteVersion": p2.json()["data"]["quoteVersion"]},
    )
    assert blocked.status_code == 422

    p2_tick = await client.patch(
        f"/api/v1/phone-orders/sessions/{s2}",
        headers=oa1,
        json={"verbalNotes": {"duplicateConfirmed": True}},
    )
    ok_res = await client.post(
        f"/api/v1/phone-orders/sessions/{s2}/verify-otp",
        headers=oa1,
        json={"otp": otp2, "quoteVersion": p2_tick.json()["data"]["quoteVersion"]},
    )
    assert ok_res.status_code == 200
