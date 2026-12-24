from __future__ import annotations

import hmac
from datetime import UTC, datetime, timedelta
from hashlib import sha256

import pytest
from httpx import AsyncClient
from sqlalchemy import select, update

from app.core.config import get_settings
from app.core.time import IST, today_ist
from app.db.session import get_session_factory
from app.models.catalogue import Product, Sku
from app.models.identity import Customer
from app.models.orders import Order, OrderItem
from app.services.cod_protection_service import (
    cancel_unconfirmed_cod_orders_in_session,
    evaluate_cod_gate,
    issue_cod_confirm_token,
    record_trust_event,
)
from app.services.exchange_service import (
    complete_exchange_handover,
    create_exchange_quote,
    customer_decide_revised_exchange,
    luhn_valid_imei,
    rider_inspect_exchange,
)
from app.services.shipment_service import (
    assign_shipment_partner,
    create_shipments_for_order,
    plan_shipments_for_items,
)
from app.services.subscription_service import (
    is_day_locked,
    run_subscription_cutoff_in_session,
)
from app.services.warranty_service import auto_create_warranties_for_order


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
        json={"fullName": "Critical Test", "email": f"{phone}@example.com", "acceptTerms": True},
    )
    return {"X-CSRF-Token": csrf}


async def _create_address(client: AsyncClient, headers: dict[str, str], phone: str) -> str:
    r = await client.post(
        "/api/v1/customer/addresses",
        headers=headers,
        json={
            "label": "Home",
            "recipientName": "Critical Test",
            "phone": phone,
            "line1": "12 RS Puram Main Rd",
            "area": "RS Puram",
            "city": "Coimbatore",
            "state": "Tamil Nadu",
            "pincode": "641004",
        },
    )
    assert r.status_code in (200, 201), r.text
    return str(r.json()["data"]["id"])


def _mock_sig(order_id: str, payment_id: str) -> str:
    secret = get_settings().razorpay_key_secret or "mock_secret"
    return hmac.new(
        secret.encode("utf-8"),
        f"{order_id}|{payment_id}".encode(),
        sha256,
    ).hexdigest()


@pytest.mark.asyncio
async def test_c1_wallet_topup_and_subscription_create(client: AsyncClient) -> None:
    phone = "+919876511001"
    headers = await _login_customer(client, phone)
    addr_id = await _create_address(client, headers, phone)

    # Top up wallet with Rs.500
    t1 = await client.post(
        "/api/v1/me/wallet/topups",
        headers={**headers, "Idempotency-Key": "topup-test-1"},
        json={"amountPaise": 50_000},
    )
    assert t1.status_code == 201, t1.text
    td = t1.json()["data"]
    pay_id = "pay_mock_crit_1"
    sig = _mock_sig(td["gatewayOrderId"], pay_id)
    v1 = await client.post(
        f"/api/v1/me/wallet/topups/{td['topupCode']}/verify",
        headers={**headers, "Idempotency-Key": "topup-verify-1"},
        json={"gatewayOrderId": td["gatewayOrderId"], "gatewayPaymentId": pay_id, "signature": sig},
    )
    assert v1.status_code == 200, v1.text
    assert v1.json()["data"]["balancePaise"] >= 50_000

    async with get_session_factory()() as db:
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Product.subscribable.is_(True), Sku.active.is_(True))
            .limit(1)
        )
        assert sku is not None
        sku_code = sku.sku_code

    s1 = await client.post(
        "/api/v1/me/subscriptions",
        headers=headers,
        json={
            "addressId": addr_id,
            "items": [
                {
                    "skuCode": sku_code,
                    "qtyByWeekday": {
                        "mon": 1,
                        "tue": 1,
                        "wed": 1,
                        "thu": 1,
                        "fri": 1,
                        "sat": 1,
                        "sun": 1,
                    },
                }
            ],
        },
    )
    assert s1.status_code == 201, s1.text
    assert s1.json()["data"]["status"] == "active"

    tom = await client.get("/api/v1/me/subscriptions/tomorrow")
    assert tom.status_code == 200
    assert len(tom.json()["data"]["lines"]) >= 1


@pytest.mark.asyncio
async def test_c1_cutoff_job_builds_or_skips_low_balance(client: AsyncClient) -> None:
    del client
    async with get_session_factory()() as db:
        from app.db.session import get_redis

        res = await run_subscription_cutoff_in_session(db, get_redis())
        await db.commit()
    assert "built" in res and "skipped_low_balance" in res


@pytest.mark.asyncio
async def test_c1_cutoff_lock_and_statement_pdf(client: AsyncClient) -> None:
    phone = "+919876511002"
    await _login_customer(client, phone)

    now_after = datetime.combine(today_ist(), datetime.min.time(), tzinfo=IST).replace(
        hour=22, minute=15
    )
    assert is_day_locked(today_ist() + timedelta(days=1), cutoff_time_str="22:00", at=now_after)

    pdf = await client.get("/api/v1/me/subscriptions/statement?format=pdf")
    assert pdf.status_code == 200
    assert pdf.headers["content-type"].startswith("application/pdf")


@pytest.mark.asyncio
async def test_c2_cod_gate_tiers_and_advance_split(client: AsyncClient) -> None:
    phone = "+919876511003"
    await _login_customer(client, phone)
    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).where(Customer.phone_e164 == phone))
        assert cust is not None
        # Default new customer: COD allowed, confirm required, no 20% advance even > Rs.3,000
        g1 = await evaluate_cod_gate(db, customer_id=cust.id, payable_paise=400_000)
        assert g1["allowed"] is True
        assert g1["tier"] == "new"
        assert g1["requireConfirm"] is True
        assert g1["require20PctAdvance"] is False

        # Non-counted failure (no_show) + 3 successful COD deliveries -> trusted (skip confirm)
        await record_trust_event(
            db, customer_id=cust.id, event_type="no_show", reason="Gate locked"
        )
        for _ in range(3):
            await record_trust_event(
                db, customer_id=cust.id, event_type="cod_delivered", reason="Delivered"
            )
        g_trusted = await evaluate_cod_gate(db, customer_id=cust.id, payable_paise=400_000)
        assert g_trusted["tier"] == "trusted"
        assert g_trusted["requireConfirm"] is False

        # 2 counted refusals in 90d -> risky (20% advance)
        await record_trust_event(
            db, customer_id=cust.id, event_type="changed_mind", reason="Changed mind"
        )
        await record_trust_event(
            db, customer_id=cust.id, event_type="fake_address", reason="Fake address"
        )
        g2 = await evaluate_cod_gate(db, customer_id=cust.id, payable_paise=400_000)
        assert g2["allowed"] is True
        assert g2["tier"] == "risky"
        assert g2["require20PctAdvance"] is True
        assert g2["advancePaise"] == 80_000
        await db.commit()


@pytest.mark.asyncio
async def test_c2_cod_confirm_and_autocancel(client: AsyncClient) -> None:
    phone = "+919876511004"
    headers = await _login_customer(client, phone)
    addr_id = await _create_address(client, headers, phone)

    async with get_session_factory()() as db:
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Product.department == "beauty", Sku.active.is_(True))
            .limit(1)
        )
        assert sku is not None
        sku_code = sku.sku_code

    sess = await client.post(
        "/api/v1/checkout/sessions",
        headers=headers,
        json={"source": "buy_now", "items": [{"skuCode": sku_code, "qty": 1}]},
    )
    assert sess.status_code == 201, sess.text
    scode = sess.json()["data"]["sessionCode"]
    slots_r = await client.get("/api/v1/locations/slots?pincode=641004")
    slot_code = slots_r.json()["data"]["slots"][-1]["slotCode"]
    slot_date = (today_ist() + timedelta(days=1)).isoformat()

    p = await client.patch(
        f"/api/v1/checkout/sessions/{scode}",
        headers=headers,
        json={
            "addressId": addr_id,
            "slotDate": slot_date,
            "slotCode": slot_code,
            "paymentMethod": "cod",
        },
    )
    assert p.status_code == 200, p.text
    if p.json()["data"].get("ackRequired"):
        p = await client.patch(
            f"/api/v1/checkout/sessions/{scode}", headers=headers, json={"returnRulesAck": True}
        )
        assert p.status_code == 200, p.text
    qv = p.json()["data"]["quoteVersion"]
    pay = await client.post(
        f"/api/v1/checkout/sessions/{scode}/pay",
        headers={**headers, "Idempotency-Key": "c2-pay-1"},
        json={"expectedQuoteVersion": qv, "paymentMethod": "cod"},
    )
    assert pay.status_code == 200, pay.text
    ocode = pay.json()["data"]["orderCode"]

    async with get_session_factory()() as db:
        ord_row = await db.scalar(select(Order).where(Order.order_code == ocode))
        assert ord_row is not None
        await issue_cod_confirm_token(
            db, order=ord_row, at=datetime.now(UTC) - timedelta(minutes=30)
        )
        ord_row.cod_confirm_deadline = datetime.now(UTC) - timedelta(minutes=1)
        await db.commit()

    async with get_session_factory()() as db:
        cnt = await cancel_unconfirmed_cod_orders_in_session(db)
        await db.commit()
    assert cnt >= 1


@pytest.mark.asyncio
async def test_c3_pack_proof_and_damage_serial_mismatch(client: AsyncClient) -> None:
    from app.services.custody_service import (
        decide_damage_case,
        submit_customer_damage_claim,
        submit_pack_custody_proof,
    )

    phone = "+919876511005"
    await _login_customer(client, phone)
    async with get_session_factory()() as db:
        from app.db.session import get_redis

        cust = await db.scalar(select(Customer).where(Customer.phone_e164 == phone))
        sku = await db.scalar(select(Sku).where(Sku.active.is_(True)).limit(1))
        assert cust is not None and sku is not None
        ord_row = Order(
            order_code="HM-TEST-C3-01",
            source="real",
            customer_id=cust.id,
            customer_name="C3",
            customer_phone=phone,
            address_snapshot={"pincode": "641004"},
            city_code="cbe",
            warehouse_code="wh-cbe-01",
            slot_date=today_ist(),
            slot_code="s-07",
            payment_method="upi",
            payment_status="successful",
            status="delivered",
            items_total_paise=10000,
            payable_paise=10000,
            final_payable_paise=10000,
        )
        db.add(ord_row)
        await db.flush()
        oi = OrderItem(
            source="real",
            order_id=ord_row.id,
            line_code="HM-TEST-C3-01-L01",
            sku_id=sku.id,
            department="electronics",
            name="Test Gadget",
            bin_code="B-01",
            return_policy_code="rp-elec-01",
            qty_ordered=1,
            unit_price_paise=10000,
            line_total_paise=10000,
            serial_tracked=True,
            serial_numbers=["SN-PACKED-999"],
        )
        db.add(oi)
        await db.commit()

        await submit_pack_custody_proof(
            db,
            get_redis(),
            order_code="HM-TEST-C3-01",
            actor_id="WH-421",
            photo_keys=["pack1.jpg", "pack2.jpg"],
            seal_code="SEAL-01",
            serials_by_line={"HM-TEST-C3-01-L01": "SN-PACKED-999"},
        )
        claim = await submit_customer_damage_claim(
            db,
            get_redis(),
            customer_id=cust.id,
            order_code="HM-TEST-C3-01",
            order_item_id=oi.id,
            reason="Screen cracked in transit",
            claimed_serial="SN-DIFFERENT-111",
            photo_keys=["dmg.jpg"],
        )
        assert claim["serialMismatch"] is True
        dec = await decide_damage_case(
            db,
            damage_code=claim["damageCode"],
            fault_stage="customer_swap",
            resolution="reject_mismatch",
            actor_id="SUP-101",
        )
        assert dec["resolution"] == "reject_mismatch"
        await db.commit()


@pytest.mark.asyncio
async def test_c4_auto_warranty_and_claim_pack_pdf(client: AsyncClient) -> None:
    phone = "+919876511006"
    headers = await _login_customer(client, phone)
    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).where(Customer.phone_e164 == phone))
        prod = await db.scalar(select(Product).where(Product.department == "electronics").limit(1))
        assert cust is not None and prod is not None
        sku = await db.scalar(select(Sku).where(Sku.product_id == prod.id).limit(1))
        assert sku is not None
        ord_row = Order(
            order_code="HM-TEST-C4-01",
            source="real",
            customer_id=cust.id,
            customer_name="C4",
            customer_phone=phone,
            address_snapshot={"pincode": "641004"},
            city_code="cbe",
            warehouse_code="wh-cbe-01",
            slot_date=today_ist(),
            slot_code="s-07",
            payment_method="upi",
            payment_status="successful",
            status="delivered",
            items_total_paise=50000,
            payable_paise=50000,
            final_payable_paise=50000,
        )
        db.add(ord_row)
        await db.flush()
        db.add(
            OrderItem(
                source="real",
                order_id=ord_row.id,
                line_code="HM-TEST-C4-01-L01",
                sku_id=sku.id,
                department="electronics",
                name=prod.name,
                bin_code="B-01",
                return_policy_code=prod.return_policy_code,
                qty_ordered=1,
                unit_price_paise=50000,
                line_total_paise=50000,
                serial_numbers=["SN-WARR-001"],
            )
        )
        await db.flush()
        created = await auto_create_warranties_for_order(db, order=ord_row)
        await db.commit()
        assert len(created) == 1
        w_code = created[0]

    w_list = await client.get("/api/v1/me/warranties")
    assert w_list.status_code == 200
    assert any(x["warrantyCode"] == w_code for x in w_list.json()["data"]["items"])

    cl = await client.post(
        f"/api/v1/me/warranties/{w_code}/claims",
        headers=headers,
        json={"issueSummary": "Device does not power on out of the box"},
    )
    assert cl.status_code == 201, cl.text
    assert cl.json()["data"]["claimType"] == "doa_exchange"
    c_code = cl.json()["data"]["claimCode"]

    pdf = await client.get(f"/api/v1/me/claims/{c_code}/pack.pdf")
    assert pdf.status_code == 200
    assert pdf.headers["content-type"].startswith("application/pdf")


@pytest.mark.asyncio
async def test_c5_luhn_imei_and_exchange_quote_flow(client: AsyncClient) -> None:
    assert luhn_valid_imei("490154203237518") is True
    assert luhn_valid_imei("490154203237519") is False

    phone = "+919876511007"
    headers = await _login_customer(client, phone)
    cards = await client.get("/api/v1/exchange/rate-cards")
    assert cards.status_code == 200
    assert len(cards.json()["data"]["rateCards"]) >= 1

    q = await client.post(
        "/api/v1/me/exchange/quotes",
        headers=headers,
        json={
            "brand": "Apple",
            "model": "iPhone 13",
            "storage": "128GB",
            "imei": "490154203237518",
            "answers": {"screen": "flawless", "body": "clean"},
        },
    )
    assert q.status_code == 201, q.text
    assert q.json()["data"]["quotedPaise"] == 2_400_000


@pytest.mark.asyncio
async def test_c5_rider_revise_and_handover_receipt(client: AsyncClient) -> None:
    phone = "+919876511008"
    await _login_customer(client, phone)
    async with get_session_factory()() as db:
        from app.db.session import get_redis

        cust = await db.scalar(select(Customer).where(Customer.phone_e164 == phone))
        assert cust is not None
        q = await create_exchange_quote(
            db,
            customer_id=cust.id,
            brand="Samsung",
            model="Galaxy S22",
            storage="128GB",
            imei="490154203237518",
            answers={"screen": "flawless"},
        )
        from app.models.exchange import ExchangeQuote

        await db.execute(
            update(ExchangeQuote)
            .where(ExchangeQuote.quote_code == q["quoteCode"])
            .values(order_code="HM-TEST-C5-01", status="applied")
        )
        rev = await rider_inspect_exchange(
            db,
            get_redis(),
            order_code="HM-TEST-C5-01",
            actor_id="DL-501",
            condition_match=False,
            revised_paise=1_200_000,
            reason="Minor corner dent",
            imei_last4="7518",
        )
        assert rev["status"] == "revised_pending"
        dec = await customer_decide_revised_exchange(
            db, customer_id=cust.id, quote_code=q["quoteCode"], accept=True
        )
        assert dec["status"] == "customer_accepted"
        rc = await complete_exchange_handover(
            db,
            order_code="HM-TEST-C5-01",
            actor_id="DL-501",
            reset_checklist={"factoryReset": True, "findMyOff": True, "simRemoved": True},
            photo_keys=["handover.jpg"],
        )
        assert rc["status"] == "handed_over"
        await db.commit()


@pytest.mark.asyncio
async def test_c6_split_shipments_and_vehicle_check(client: AsyncClient) -> None:
    del client
    async with get_session_factory()() as db:
        plan = await plan_shipments_for_items(
            db,
            items_snapshot=[
                {"skuCode": "SKU-BIKE", "handling": ["standard"]},
                {"skuCode": "SKU-VAN", "handling": ["heavy", "restricted_flammable"]},
            ],
        )
        assert plan["splitRequired"] is True
        assert plan["separateBagRequired"] is True
        assert len(plan["shipments"]) == 2


@pytest.mark.asyncio
async def test_c6_vehicle_mismatch_blocked(client: AsyncClient) -> None:
    del client
    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).limit(1))
        assert cust is not None
        ord_row = Order(
            order_code="HM-TEST-C6-01",
            source="real",
            customer_id=cust.id,
            customer_name="C6",
            customer_phone="+919876511009",
            address_snapshot={"pincode": "641004"},
            city_code="cbe",
            warehouse_code="wh-cbe-01",
            slot_date=today_ist(),
            slot_code="s-07",
            payment_method="upi",
            payment_status="successful",
            status="confirmed",
            items_total_paise=10000,
            payable_paise=10000,
            final_payable_paise=10000,
        )
        db.add(ord_row)
        await db.flush()
        shps = await create_shipments_for_order(
            db,
            order=ord_row,
            items_snapshot=[{"skuCode": "SKU-VAN", "handling": ["heavy"]}],
        )
        assert len(shps) == 1
        with pytest.raises(Exception) as exc:
            await assign_shipment_partner(
                db,
                shipment_code=shps[0].shipment_code,
                partner_id="DL-501",
                actor_id="OPS-301",
            )
        assert exc.value.code == "VEHICLE_MISMATCH"
        await db.rollback()
