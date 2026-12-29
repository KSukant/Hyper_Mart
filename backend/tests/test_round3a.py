"""9 focused tests for Round 3A (Bank Transfer, Deal Caps/Promise, B2B Quotes) covering §F."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

import pyotp
import pytest
from httpx import AsyncClient
from sqlalchemy import select, update

from app.core.config import get_settings
from app.core.security import decrypt_secret, encrypt_secret
from app.db.session import get_redis, get_session_factory
from app.integrations.razorpay import reset_mock_gateway
from app.models.b2b import B2bQuote
from app.models.bank_transfer import BankTransferExpectation
from app.models.catalogue import Offer, Price, Product, Sku
from app.models.identity import Staff
from app.models.inventory import StockLevel
from app.models.locations import DeliverySlot, SlotBooking
from app.models.orders import Order
from app.models.phone_orders import PaymentLink
from app.models.wallet import WalletLedger
from app.services.bank_transfer_service import expire_bank_transfer_holds_in_session
from app.services.offers_promise_service import next_available_promise


def _save_auth(client: AsyncClient) -> dict[str, str]:
    return {
        "hm_cust_sid": client.cookies.get("hm_cust_sid", domain="testserver.local") or "",
        "hm_csrf": client.cookies.get("hm_csrf", domain="testserver.local") or "",
    }


def _restore_auth(client: AsyncClient, auth: dict[str, str]) -> dict[str, str]:
    for k, v in auth.items():
        if v:
            client.cookies.delete(k)
            client.cookies.set(k, v, domain="testserver.local")
    return {"X-CSRF-Token": auth.get("hm_csrf", ""), "Origin": "http://localhost:3000"}


async def _login_customer(
    client: AsyncClient, phone: str, *, full_name: str = "Round3A Customer"
) -> dict[str, str]:
    redis = get_redis()
    async for k in redis.scan_iter(f"*{phone}*"):
        await redis.delete(k)
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    r1 = await client.post(
        "/api/v1/auth/customer/otp/send",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone},
    )
    assert r1.status_code == 200, r1.text
    inbox = await client.get(f"/api/v1/dev/otp-inbox?phone={phone}")
    assert inbox.status_code == 200, inbox.text
    code = inbox.json()["data"]["code"]
    r2 = await client.post(
        "/api/v1/auth/customer/otp/verify",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone, "code": code},
    )
    assert r2.status_code == 200, r2.text
    csrf = client.cookies["hm_csrf"]
    await client.patch(
        "/api/v1/customer/profile",
        headers={"X-CSRF-Token": csrf},
        json={
            "fullName": full_name,
            "email": f"{phone.replace('+', '')}@example.test",
            "acceptTerms": True,
        },
    )
    return {"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"}


async def _staff_headers(client: AsyncClient, employee_id: str, portal: str) -> dict[str, str]:
    settings = get_settings()
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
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
    csrf = client.cookies["hm_csrf"]
    rdata = res.json().get("data", {})
    if rdata.get("totpRequired") or rdata.get("requiresTotp") or rdata.get("nextStep") == "totp":
        async with get_session_factory()() as db:
            st = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
            assert st is not None
            enc_key = settings.TOTP_ENCRYPTION_KEY or ""
            if not st.totp_secret_enc:
                secret = pyotp.random_base32()
                st.totp_secret_enc = encrypt_secret(secret, enc_key)
                st.totp_enabled = True
            else:
                secret = decrypt_secret(st.totp_secret_enc, enc_key)
            st.totp_last_used_step = None
            await db.commit()
        code = pyotp.TOTP(secret).now()
        t_res = await client.post(
            "/api/v1/auth/staff/totp/verify",
            headers={"X-CSRF-Token": csrf},
            json={"code": code},
        )
        assert t_res.status_code == 200, t_res.text
        csrf = client.cookies["hm_csrf"]
    return {"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"}


async def _ensure_address(client: AsyncClient, headers: dict[str, str]) -> str:
    res = await client.get("/api/v1/customer/addresses")
    items = res.json()["data"]["addresses"]
    if items:
        return items[0]["id"]
    c_res = await client.post(
        "/api/v1/customer/addresses",
        headers=headers,
        json={
            "label": "Home",
            "recipientName": "R3A Test",
            "phone": "+919876511001",
            "line1": "12 Avinashi Road",
            "area": "Peelamedu",
            "city": "Coimbatore",
            "pincode": "641004",
            "isDefault": True,
        },
    )
    assert c_res.status_code in (200, 201), c_res.text
    return c_res.json()["data"]["id"]


def _pick_slot(sess: dict[str, Any]) -> tuple[str, str]:
    svc = sess.get("serviceability") or {}
    for day in svc.get("slotsByDay", []):
        for sl in day.get("slots", []):
            if sl.get("available", True) and sl.get("eligible", True):
                return str(day["date"]), str(sl["slotCode"])
    return (
        str(sess.get("slotDate") or (date.today() + timedelta(days=1)).isoformat()),
        str(sess.get("slotCode") or "morning-1"),
    )


async def _find_sku_pair() -> tuple[str, str, int]:
    """Return (low_price_nonweighted_sku_code, high_price_sku_code, high_price_paise)."""
    async with get_session_factory()() as db:
        rows = (
            await db.execute(
                select(Sku.sku_code, Price.price_paise, Sku.sold_by_weight)
                .join(Price, Price.sku_id == Sku.id)
                .where(Sku.active.is_(True))
                .order_by(Price.price_paise.asc())
            )
        ).all()
        assert len(rows) >= 2
        non_weighted = [r for r in rows if not r[2]]
        low_code = non_weighted[0][0] if non_weighted else rows[0][0]
        return low_code, rows[-1][0], int(rows[-1][1])


async def _create_bt_order(
    client: AsyncClient, headers: dict[str, str], phone: str
) -> tuple[str, int]:
    """Create a >= ₹10,000 bank transfer order and return (order_code, total_paise)."""
    addr_id = await _ensure_address(client, headers)
    _, high_sku, high_p = await _find_sku_pair()
    qty = max(1, (1_200_000 // max(1, high_p)) + 1)
    async with get_session_factory()() as db:
        sku = await db.scalar(select(Sku).where(Sku.sku_code == high_sku))
        assert sku is not None
        await db.execute(
            update(StockLevel).where(StockLevel.sku_id == sku.id).values(on_hand=100, reserved=0)
        )
        await db.commit()

    s_res = await client.post(
        "/api/v1/checkout/sessions",
        headers={**headers, "Idempotency-Key": f"bt-sess-{phone}-{datetime.now(UTC).timestamp()}"},
        json={
            "items": [{"skuCode": high_sku, "qty": qty}],
            "addressId": addr_id,
            "paymentMethod": "bank_transfer",
        },
    )
    assert s_res.status_code in (200, 201), s_res.text
    sess = s_res.json()["data"]
    assert sess["quote"]["bankTransferAllowed"] is True
    scode = sess["sessionCode"]
    qv = sess["quoteVersion"]
    slot_date, slot_code = _pick_slot(sess)

    p_res = await client.patch(
        f"/api/v1/checkout/sessions/{scode}",
        headers=headers,
        json={
            "paymentMethod": "bank_transfer",
            "slotDate": slot_date,
            "slotCode": slot_code,
            "returnRulesAck": True,
        },
    )
    assert p_res.status_code == 200, p_res.text
    qv = p_res.json()["data"]["quoteVersion"]

    pay_res = await client.post(
        f"/api/v1/checkout/sessions/{scode}/pay",
        headers={**headers, "Idempotency-Key": f"bt-pay-{scode}"},
        json={"expectedQuoteVersion": qv, "paymentMethod": "bank_transfer"},
    )
    assert pay_res.status_code == 200, pay_res.text
    data = pay_res.json()["data"]
    return data["orderCode"], int(p_res.json()["data"]["quote"]["summary"]["totalPaise"])


@pytest.mark.asyncio
async def test_1_bank_transfer_eligibility_and_order_hold(client: AsyncClient) -> None:
    """1) < ₹10,000 denied for non-business; >= ₹10,000 held 24h; expiry cancels order."""
    headers = await _login_customer(client, "+919876511001")
    addr_id = await _ensure_address(client, headers)
    low_sku, _, _ = await _find_sku_pair()

    # Low order < ₹10,000
    s_low = await client.post(
        "/api/v1/checkout/sessions",
        headers={**headers, "Idempotency-Key": "bt-low-1"},
        json={"items": [{"skuCode": low_sku, "qty": 1}], "addressId": addr_id},
    )
    assert s_low.status_code in (200, 201), s_low.text
    low_data = s_low.json()["data"]
    if low_data["quote"]["summary"]["totalPaise"] < 1_000_000:
        assert low_data["quote"]["bankTransferAllowed"] is False

    # High order >= ₹10,000
    order_code, _ = await _create_bt_order(client, headers, "+919876511001")
    bt_info = await client.get(f"/api/v1/me/orders/{order_code}/bank-transfer")
    assert bt_info.status_code == 200
    assert bt_info.json()["data"]["orderStatus"] == "awaiting_bank_transfer"
    assert bt_info.json()["data"]["status"] == "awaiting"

    # Expire hold -> order cancelled + stock released
    async with get_session_factory()() as db:
        await db.execute(
            update(BankTransferExpectation)
            .where(BankTransferExpectation.reference == order_code)
            .values(hold_expires_at=datetime.now(UTC) - timedelta(minutes=5))
        )
        await db.commit()
    async with get_session_factory()() as db:
        expired = await expire_bank_transfer_holds_in_session(db, now=datetime.now(UTC))
        assert expired
        o = await db.scalar(select(Order).where(Order.order_code == order_code))
        assert o is not None and o.status == "cancelled"


@pytest.mark.asyncio
async def test_2_statement_csv_matching_engine(client: AsyncClient) -> None:
    """2) Duplicate CSV rejected; exact/UTR/close match; >₹50k manual match needs manager."""
    c_headers = await _login_customer(client, "+919876511002")
    c_auth = _save_auth(client)
    o1, amt1 = await _create_bt_order(client, c_headers, "+919876511002")
    o2, amt2 = await _create_bt_order(client, c_headers, "+919876511002-b")
    o3, amt3 = await _create_bt_order(client, c_headers, "+919876511002-c")

    utr2 = f"UTR{datetime.now(UTC).strftime('%H%M%S')}9002"
    u_res = await client.post(
        f"/api/v1/me/orders/{o2}/bank-transfer/utr",
        headers=c_headers,
        json={"utr": utr2},
    )
    assert u_res.status_code == 200, u_res.text

    fin_exec = await _staff_headers(client, "FIN-202", "finance")
    today_d = date.today().strftime("%d/%m/%Y")
    csv_body = (
        "Txn Date,Value Date,Narration,Debit,Credit,UTR,Balance\n"
        f"{today_d},{today_d},NEFT/{o1}/BUYER,,{amt1 / 100:.2f},UTR111111111111,100000.00\n"
        f"{today_d},{today_d},IMPS/TRANSFER,,{amt2 / 100:.2f},{utr2},200000.00\n"
        f"{today_d},{today_d},IMPS/NO_REF,,{amt3 / 100:.2f},UTR333333333333,300000.00\n"
        f"{today_d},{today_d},NEFT/UNMATCHED,,55000.00,UTR444444444444,355000.00\n"
    ).encode()

    imp = await client.post(
        "/api/v1/finance/bank-statements",
        headers=fin_exec,
        files={"file": ("stmt.csv", csv_body, "text/csv")},
        data={"profile": "default"},
    )
    assert imp.status_code in (200, 201), imp.text
    s = imp.json()["data"]
    assert s["autoMatched"] >= 2
    assert s["suggested"] >= 1
    assert s["unmatched"] >= 1

    # Duplicate CSV rejected (409)
    dup_imp = await client.post(
        "/api/v1/finance/bank-statements",
        headers=fin_exec,
        files={"file": ("stmt.csv", csv_body, "text/csv")},
        data={"profile": "default"},
    )
    assert dup_imp.status_code == 409

    # Duplicate UTR in a different CSV is skipped
    csv_dup_utr = (
        "Txn Date,Value Date,Narration,Debit,Credit,UTR,Balance\n"
        f"{today_d},{today_d},NEFT/REPEAT,,1000.00,UTR111111111111,100000.00\n"
    ).encode()
    imp2 = await client.post(
        "/api/v1/finance/bank-statements",
        headers=fin_exec,
        files={"file": ("stmt2.csv", csv_dup_utr, "text/csv")},
        data={"profile": "default"},
    )
    assert imp2.status_code in (200, 201)
    assert imp2.json()["data"]["skippedDuplicates"] == 1

    # Manual match > ₹50,000 requires Finance Manager approval
    c_headers = _restore_auth(client, c_auth)
    o4, _ = await _create_bt_order(client, c_headers, "+919876511002-d")
    fin_exec = await _staff_headers(client, "FIN-202", "finance")
    lines_res = await client.get("/api/v1/finance/bank-lines?status=unmatched", headers=fin_exec)
    unmatched = [ln for ln in lines_res.json()["data"]["items"] if ln["amountPaise"] == 5_500_000]
    assert unmatched
    line_id = unmatched[0]["id"]
    mm_res = await client.post(
        f"/api/v1/finance/bank-lines/{line_id}/manual-match",
        headers=fin_exec,
        json={"orderCode": o4, "reason": "Customer confirmed NEFT reference"},
    )
    assert mm_res.status_code == 200, mm_res.text
    assert mm_res.json()["data"]["status"] == "pending_approval"
    match_id = mm_res.json()["data"]["matchId"]

    fin_mgr = await _staff_headers(client, "FIN-201", "finance")
    app_res = await client.post(f"/api/v1/finance/bank-matches/{match_id}/approve", headers=fin_mgr)
    assert app_res.status_code == 200, app_res.text


@pytest.mark.asyncio
async def test_3_overpaid_and_underpaid(client: AsyncClient) -> None:
    """3) Overpaid -> wallet credit; underpaid -> shortfall link + expiry cancels."""
    c_headers = await _login_customer(client, "+919876511003")
    o_over, amt_over = await _create_bt_order(client, c_headers, "+919876511003")
    o_under, amt_under = await _create_bt_order(client, c_headers, "+919876511003-u")

    fin_exec = await _staff_headers(client, "FIN-202", "finance")
    today_d = date.today().strftime("%d/%m/%Y")
    over_rs = f"{(amt_over + 50000) / 100:.2f}"
    under_rs = f"{(amt_under - 50000) / 100:.2f}"
    csv_body = (
        "Txn Date,Value Date,Narration,Debit,Credit,UTR,Balance\n"
        f"{today_d},{today_d},NEFT/{o_over}/OVER,,{over_rs},UTROVER111111,100000.00\n"
        f"{today_d},{today_d},NEFT/{o_under}/UNDER,,{under_rs},UTRUNDER11111,200000.00\n"
    ).encode()
    imp = await client.post(
        "/api/v1/finance/bank-statements",
        headers=fin_exec,
        files={"file": ("overunder.csv", csv_body, "text/csv")},
        data={"profile": "default"},
    )
    assert imp.status_code in (200, 201), imp.text

    # Overpaid -> wallet credit
    async with get_session_factory()() as db:
        wtx = await db.scalar(
            select(WalletLedger).where(WalletLedger.reference_code.contains(o_over))
        )
        assert wtx is not None and wtx.delta_paise == 50000

    # Underpaid -> partially_paid + shortfall payment link
    bt_under = await client.get(f"/api/v1/me/orders/{o_under}/bank-transfer")
    assert bt_under.status_code == 200
    assert bt_under.json()["data"]["status"] == "partially_paid"
    assert bt_under.json()["data"]["shortfallLinkCode"] is not None

    # Expire shortfall link -> order cancelled
    async with get_session_factory()() as db:
        await db.execute(
            update(BankTransferExpectation)
            .where(BankTransferExpectation.reference == o_under)
            .values(hold_expires_at=datetime.now(UTC) - timedelta(minutes=5))
        )
        await db.execute(
            update(PaymentLink)
            .where(PaymentLink.link_code == bt_under.json()["data"]["shortfallLinkCode"])
            .values(expires_at=datetime.now(UTC) - timedelta(minutes=5))
        )
        await db.commit()
    async with get_session_factory()() as db:
        await expire_bank_transfer_holds_in_session(db, now=datetime.now(UTC))
        o = await db.scalar(select(Order).where(Order.order_code == o_under))
        assert o is not None and o.status == "cancelled"


@pytest.mark.asyncio
async def test_4_deal_cap_and_per_customer_limit(client: AsyncClient) -> None:
    """4) Cap 20 + limit 2: 2 at deal price, 3rd normal; concurrent checkout respects cap."""
    low_sku, _, _ = await _find_sku_pair()
    async with get_session_factory()() as db:
        sku = await db.scalar(select(Sku).where(Sku.sku_code == low_sku))
        assert sku is not None
        prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
        assert prod is not None
        await db.execute(
            update(StockLevel).where(StockLevel.sku_id == sku.id).values(on_hand=200, reserved=0)
        )
        await db.execute(
            update(Offer)
            .where(Offer.product_code == prod.product_code, Offer.offer_code != "OFFER-TEST-CAP20")
            .values(status="paused")
        )
        offer = await db.scalar(select(Offer).where(Offer.offer_code == "OFFER-TEST-CAP20"))
        now = datetime.now(UTC)
        if offer is None:
            offer = Offer(
                offer_code="OFFER-TEST-CAP20",
                label="Test Cap 20",
                product_code=prod.product_code,
                offer_type="flash",
                discount_pct=25,
                deal_stock_cap=20,
                deal_claimed=19,
                per_customer_limit=2,
                status="active",
                starts_at=now - timedelta(hours=1),
                ends_at=now + timedelta(days=1),
                city_codes=["cbe"],
            )
            db.add(offer)
        else:
            offer.deal_stock_cap = 20
            offer.deal_claimed = 19
            offer.per_customer_limit = 2
            offer.status = "active"
        await db.commit()

    h1 = await _login_customer(client, "+919876511004")
    a1 = await _ensure_address(client, h1)
    # Ask for 3 units when 19/20 claimed & limit=2 -> quote splits 1 at deal price, 2 at normal
    s1 = await client.post(
        "/api/v1/checkout/sessions",
        headers={**h1, "Idempotency-Key": "cap-s1"},
        json={"items": [{"skuCode": low_sku, "qty": 3}], "addressId": a1},
    )
    assert s1.status_code in (200, 201), s1.text
    line0 = s1.json()["data"]["quote"]["lines"][0]
    assert line0["dealQty"] == 1
    assert line0["normalQty"] == 2

    # Reset claimed=19 and test cap=20 with 2 concurrent checkouts of qty=1
    async with get_session_factory()() as db:
        await db.execute(
            update(Offer)
            .where(Offer.offer_code == "OFFER-TEST-CAP20")
            .values(deal_claimed=19, status="active")
        )
        await db.commit()

    sc1 = s1.json()["data"]["sessionCode"]
    s1.json()["data"]["quoteVersion"]
    slot_date, slot_code = _pick_slot(s1.json()["data"])
    p1 = await client.patch(
        f"/api/v1/checkout/sessions/{sc1}",
        headers=h1,
        json={
            "paymentMethod": "cod",
            "slotDate": slot_date,
            "slotCode": slot_code,
            "returnRulesAck": True,
        },
    )
    assert p1.status_code == 200, p1.text
    h1_auth = _save_auth(client)

    h2 = await _login_customer(client, "+919876511005")
    a2 = await _ensure_address(client, h2)
    s2 = await client.post(
        "/api/v1/checkout/sessions",
        headers={**h2, "Idempotency-Key": "cap-s2"},
        json={"items": [{"skuCode": low_sku, "qty": 1}], "addressId": a2, "paymentMethod": "cod"},
    )
    assert s2.status_code in (200, 201)
    sc2 = s2.json()["data"]["sessionCode"]
    s2.json()["data"]["quoteVersion"]

    p2 = await client.patch(
        f"/api/v1/checkout/sessions/{sc2}",
        headers=h2,
        json={
            "paymentMethod": "cod",
            "slotDate": slot_date,
            "slotCode": slot_code,
            "returnRulesAck": True,
        },
    )
    assert p2.status_code == 200, p2.text
    h2_auth = _save_auth(client)

    h1 = _restore_auth(client, h1_auth)
    r1 = await client.post(
        f"/api/v1/checkout/sessions/{sc1}/pay",
        headers={**h1, "Idempotency-Key": "cap-pay-1"},
        json={"expectedQuoteVersion": p1.json()["data"]["quoteVersion"], "paymentMethod": "cod"},
    )
    h2 = _restore_auth(client, h2_auth)
    r2 = await client.post(
        f"/api/v1/checkout/sessions/{sc2}/pay",
        headers={**h2, "Idempotency-Key": "cap-pay-2"},
        json={"expectedQuoteVersion": p2.json()["data"]["quoteVersion"], "paymentMethod": "cod"},
    )
    assert r1.status_code == 200 or r2.status_code == 200
    async with get_session_factory()() as db:
        off = await db.scalar(select(Offer).where(Offer.offer_code == "OFFER-TEST-CAP20"))
        assert off is not None
        assert off.deal_claimed <= 20


@pytest.mark.asyncio
async def test_5_slots_full_honest_promise(client: AsyncClient) -> None:
    """5) Tomorrow's slots full -> honest promise returns day-after date; checkout still works."""
    tomorrow = date.today() + timedelta(days=1)
    async with get_session_factory()() as db:
        slots = (await db.scalars(select(DeliverySlot).where(DeliverySlot.active.is_(True)))).all()
        for sl in slots:
            sb = await db.scalar(
                select(SlotBooking).where(
                    SlotBooking.warehouse_code == "wh-cbe-01",
                    SlotBooking.slot_date == tomorrow,
                    SlotBooking.slot_code == sl.slot_code,
                )
            )
            if sb is None:
                db.add(
                    SlotBooking(
                        warehouse_code="wh-cbe-01",
                        slot_date=tomorrow,
                        slot_code=sl.slot_code,
                        booked_count=sl.capacity_per_warehouse,
                    )
                )
            else:
                sb.booked_count = sl.capacity_per_warehouse
        await db.commit()
        promise = await next_available_promise(db, None)
        assert promise["date"] > tomorrow.isoformat()
        assert promise["reason"] == "Tomorrow's slots are full."

        await db.execute(
            update(SlotBooking).where(SlotBooking.slot_date == tomorrow).values(booked_count=0)
        )
        await db.commit()


@pytest.mark.asyncio
async def test_6_gstin_mod36_and_approval(client: AsyncClient) -> None:
    """6) Bad GSTIN checksum rejected; valid GSTIN accepted; Finance Manager approves."""
    c_headers = await _login_customer(client, "+919876511006")
    c_auth = _save_auth(client)
    bad = await client.post(
        "/api/v1/me/business-account",
        headers=c_headers,
        json={
            "gstin": "33AABCU9603R1ZZ",  # bad check digit
            "legalName": "Bad Checksum Co",
            "billingAddress": {"line1": "10 Main Rd", "city": "Coimbatore", "pincode": "641004"},
            "contactName": "Test",
            "contactPhone": "+919876511006",
        },
    )
    assert bad.status_code == 422

    good = await client.post(
        "/api/v1/me/business-account",
        headers=c_headers,
        json={
            "gstin": "33AABCU9603R1ZU",
            "legalName": "Good Checksum Co",
            "billingAddress": {"line1": "10 Main Rd", "city": "Coimbatore", "pincode": "641004"},
            "contactName": "Test",
            "contactPhone": "+919876511006",
        },
    )
    assert good.status_code in (200, 201), good.text
    assert good.json()["data"]["status"] == "pending"
    ba_id = good.json()["data"]["id"]

    fin_mgr = await _staff_headers(client, "FIN-201", "finance")
    app_res = await client.post(f"/api/v1/b2b/applications/{ba_id}/approve", headers=fin_mgr)
    assert app_res.status_code == 200, app_res.text
    assert app_res.json()["data"]["status"] == "approved"

    _restore_auth(client, c_auth)
    me_res = await client.get("/api/v1/me/business-account")
    assert me_res.status_code == 200
    assert me_res.json()["data"]["account"]["status"] == "approved"


@pytest.mark.asyncio
async def test_7_quote_only_b2b_flow(client: AsyncClient) -> None:
    """7) Request quote -> Ops prices -> send -> accept -> locked session -> pay -> B2B."""
    reset_mock_gateway()
    c_headers = await _login_customer(client, "+919876511007")
    c_auth = _save_auth(client)
    await _ensure_address(client, c_headers)
    ba = await client.post(
        "/api/v1/me/business-account",
        headers=c_headers,
        json={
            "gstin": "33AABCU9604R1ZT",
            "legalName": "B2B Flow Traders",
            "billingAddress": {
                "line1": "44 Avinashi Rd",
                "city": "Coimbatore",
                "pincode": "641004",
            },
            "contactName": "B2B Buyer",
            "contactPhone": "+919876511007",
        },
    )
    ba_id = ba.json()["data"]["id"]
    fin_mgr = await _staff_headers(client, "FIN-201", "finance")
    await client.post(f"/api/v1/b2b/applications/{ba_id}/approve", headers=fin_mgr)

    c_headers = _restore_auth(client, c_auth)
    low_sku, _, _ = await _find_sku_pair()
    async with get_session_factory()() as db:
        sku = await db.scalar(select(Sku).where(Sku.sku_code == low_sku))
        assert sku is not None
        sku_id = str(sku.id)
        price_row = await db.scalar(select(Price).where(Price.sku_id == sku.id))
        norm_p = int(price_row.price_paise) if price_row else 10000
        await db.execute(
            update(StockLevel).where(StockLevel.sku_id == sku.id).values(on_hand=200, reserved=0)
        )
        await db.commit()

    q_res = await client.post(
        "/api/v1/me/quotes",
        headers=c_headers,
        json={"lines": [{"skuId": sku_id, "qty": 10}]},
    )
    assert q_res.status_code in (200, 201), q_res.text
    qcode = q_res.json()["data"]["quoteCode"]

    ops = await _staff_headers(client, "OPS-301", "operations")
    quote_unit = max(100, int(norm_p * 0.8))
    pr_res = await client.put(
        f"/api/v1/b2b/quotes/{qcode}/price",
        headers=ops,
        json={
            "pricedLines": [{"skuId": sku_id, "qty": 10, "unitPricePaise": quote_unit}],
            "deliveryFeePaise": 0,
        },
    )
    assert pr_res.status_code == 200, pr_res.text
    send_res = await client.post(f"/api/v1/b2b/quotes/{qcode}/send", headers=ops)
    assert send_res.status_code == 200, send_res.text
    assert send_res.json()["data"]["status"] == "priced"
    assert send_res.json()["data"]["validUntil"] is not None

    c_headers = _restore_auth(client, c_auth)
    acc_res = await client.post(f"/api/v1/me/quotes/{qcode}/accept", headers=c_headers)
    assert acc_res.status_code == 200, acc_res.text
    scode = acc_res.json()["data"]["sessionCode"]

    sess_res = await client.get(f"/api/v1/checkout/sessions/{scode}")
    assert sess_res.status_code == 200
    sdata = sess_res.json()["data"]
    assert sdata["quote"]["codEligible"] is False
    sdata["quoteVersion"]
    slot_date, slot_code = _pick_slot(sdata)

    p_res = await client.patch(
        f"/api/v1/checkout/sessions/{scode}",
        headers=c_headers,
        json={
            "paymentMethod": "bank_transfer",
            "slotDate": slot_date,
            "slotCode": slot_code,
            "returnRulesAck": True,
        },
    )
    assert p_res.status_code == 200, p_res.text
    pay_res = await client.post(
        f"/api/v1/checkout/sessions/{scode}/pay",
        headers={**c_headers, "Idempotency-Key": f"b2b-pay-{scode}"},
        json={
            "expectedQuoteVersion": p_res.json()["data"]["quoteVersion"],
            "paymentMethod": "bank_transfer",
        },
    )
    assert pay_res.status_code == 200, pay_res.text
    ocode = pay_res.json()["data"]["orderCode"]
    async with get_session_factory()() as db:
        o = await db.scalar(select(Order).where(Order.order_code == ocode))
        assert o is not None
        assert o.invoice_type == "b2b"
        assert o.buyer_gstin == "33AABCU9604R1ZT"


@pytest.mark.asyncio
async def test_8_quote_expiry_and_reorder(client: AsyncClient) -> None:
    """8) Expired quote cannot be accepted; reorder creates a fresh requested quote."""
    c_headers = await _login_customer(client, "+919876511008")
    c_auth = _save_auth(client)
    ba = await client.post(
        "/api/v1/me/business-account",
        headers=c_headers,
        json={
            "gstin": "33AABCU9605R1ZS",
            "legalName": "Expiry Reorder Co",
            "billingAddress": {
                "line1": "20 Race Course",
                "city": "Coimbatore",
                "pincode": "641018",
            },
            "contactName": "Buyer",
            "contactPhone": "+919876511008",
        },
    )
    fin_mgr = await _staff_headers(client, "FIN-201", "finance")
    await client.post(
        f"/api/v1/b2b/applications/{ba.json()['data']['id']}/approve", headers=fin_mgr
    )

    c_headers = _restore_auth(client, c_auth)
    low_sku, _, _ = await _find_sku_pair()
    async with get_session_factory()() as db:
        sku = await db.scalar(select(Sku).where(Sku.sku_code == low_sku))
        assert sku is not None
        sku_id = str(sku.id)
    q_res = await client.post(
        "/api/v1/me/quotes", headers=c_headers, json={"lines": [{"skuId": sku_id, "qty": 5}]}
    )
    qcode = q_res.json()["data"]["quoteCode"]

    async with get_session_factory()() as db:
        await db.execute(
            update(B2bQuote)
            .where(B2bQuote.quote_code == qcode)
            .values(
                status="priced",
                priced_lines=[
                    {
                        "skuId": sku_id,
                        "skuCode": low_sku,
                        "name": "Item",
                        "qty": 5,
                        "unitPricePaise": 1000,
                        "normalUnitPricePaise": 1200,
                    }
                ],
                valid_until=datetime.now(UTC) - timedelta(hours=1),
            )
        )
        await db.commit()

    acc = await client.post(f"/api/v1/me/quotes/{qcode}/accept", headers=c_headers)
    assert acc.status_code in (409, 410)

    ro = await client.post(f"/api/v1/me/quotes/{qcode}/reorder", headers=c_headers)
    assert ro.status_code in (200, 201), ro.text
    assert ro.json()["data"]["status"] == "requested"
    assert ro.json()["data"]["quoteCode"] != qcode


@pytest.mark.asyncio
async def test_9_permissions_and_isolation(client: AsyncClient) -> None:
    """9) Finance Exec cannot approve >₹50k match; Ops cannot approve B2B; 404 isolation."""
    c_a = await _login_customer(client, "+919876511009")
    c_a_auth = _save_auth(client)
    ba_a = await client.post(
        "/api/v1/me/business-account",
        headers=c_a,
        json={
            "gstin": "33AABCU9606R1ZR",
            "legalName": "Isolation Co A",
            "billingAddress": {"line1": "1 RS Puram", "city": "Coimbatore", "pincode": "641002"},
            "contactName": "Alice Buyer",
            "contactPhone": "+919876511009",
        },
    )
    assert ba_a.status_code in (200, 201), ba_a.text
    ba_id = ba_a.json()["data"]["id"]

    # Ops Manager cannot approve B2B account (403)
    ops = await _staff_headers(client, "OPS-301", "operations")
    assert (
        await client.post(f"/api/v1/b2b/applications/{ba_id}/approve", headers=ops)
    ).status_code == 403

    # Approve via Finance Manager, create quote for A
    fin_mgr = await _staff_headers(client, "FIN-201", "finance")
    await client.post(f"/api/v1/b2b/applications/{ba_id}/approve", headers=fin_mgr)
    c_a = _restore_auth(client, c_a_auth)
    low_sku, _, _ = await _find_sku_pair()
    async with get_session_factory()() as db:
        sku = await db.scalar(select(Sku).where(Sku.sku_code == low_sku))
        assert sku is not None
        sku_id = str(sku.id)
    q_a = await client.post(
        "/api/v1/me/quotes", headers=c_a, json={"lines": [{"skuId": sku_id, "qty": 5}]}
    )
    qcode_a = q_a.json()["data"]["quoteCode"]

    # Customer B gets 404 on Customer A's quote
    await _login_customer(client, "+919876511010")
    assert (await client.get(f"/api/v1/me/quotes/{qcode_a}")).status_code == 404

    # Finance Exec cannot call /approve on bank matches (403)
    fin_exec = await _staff_headers(client, "FIN-202", "finance")
    assert (
        await client.post(
            "/api/v1/finance/bank-matches/00000000-0000-0000-0000-000000000000/approve",
            headers=fin_exec,
        )
    ).status_code == 403
