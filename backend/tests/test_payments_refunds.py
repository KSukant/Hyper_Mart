from __future__ import annotations

import asyncio
import json
import logging
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy import delete, select

from app.auth.csrf import _CSRF_EXEMPT_PATHS
from app.auth.sessions import CUSTOMER_COOKIE_NAME, create_session
from app.core.config import Settings, get_settings
from app.db.session import close_connections, get_redis, get_session_factory
from app.integrations.razorpay import (
    compute_checkout_signature,
    compute_webhook_signature,
    register_mock_payment,
    reset_mock_gateway,
)
from app.jobs.worker import expire_unpaid_reservations_in_session
from app.models.catalogue import Product, Sku
from app.models.governance import Notification
from app.models.idempotency import IdempotencyKey
from app.models.identity import Customer, CustomerAddress, Session
from app.models.inventory import StockReservation
from app.models.locations import DeliverySlot
from app.models.orders import Order, OrderStatusHistory
from app.models.payments import Payment, WebhookEvent
from app.models.refunds import Refund
from app.models.shopping import CartItem
from app.services.refund_service import create_refund


async def _online_checkout_setup(
    client: AsyncClient, *, customer_code: str = "cu-001"
) -> tuple[dict[str, str], dict[str, object]]:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()

    async with factory() as db:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == customer_code))
        assert cust is not None
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Sku.active.is_(True), Product.active.is_(True))
            .limit(1)
        )
        assert sku is not None
        slot = await db.scalar(select(DeliverySlot).where(DeliverySlot.active.is_(True)).limit(1))
        assert slot is not None
        addr = await db.scalar(
            select(CustomerAddress).where(
                CustomerAddress.customer_id == cust.id,
                CustomerAddress.pincode == "641004",
            )
        )
        if addr is None:
            addr = CustomerAddress(
                customer_id=cust.id,
                address_code=f"ADDR-P6-{datetime.now(UTC).timestamp()}",
                label="Home",
                recipient_name="Phase6 Tester",
                phone_e164="+919876543210",
                line1="15 Avinashi Road",
                area="Peelamedu",
                city="Coimbatore",
                state="Tamil Nadu",
                pincode="641004",
                is_default=True,
            )
            db.add(addr)
            await db.flush()

        raw_sid, _ = await create_session(
            db,
            redis,
            subject_type="customer",
            subject_id=cust.id,
            role_code=None,
            tier=None,
            totp_verified=False,
            ip_address="127.0.0.1",
            user_agent="pytest-6",
            settings=settings,
        )
        await db.commit()
        sku_code = sku.sku_code
        slot_code = slot.slot_code
        addr_id = str(addr.id)

    client.cookies.set(CUSTOMER_COOKIE_NAME, raw_sid)
    csrf_res = await client.get("/api/v1/auth/csrf")
    token = client.cookies.get("hm_csrf") or csrf_res.cookies.get("hm_csrf") or ""
    headers = {"X-CSRF-Token": token}

    await client.delete("/api/v1/cart", headers=headers)
    await client.post(
        "/api/v1/cart/items",
        headers=headers,
        json={"skuCode": sku_code, "qty": 1, "pincode": "641004"},
    )
    slot_date = (datetime.now(UTC) + timedelta(days=2)).date().isoformat()
    co = await client.post(
        "/api/v1/checkout",
        headers={**headers, "Idempotency-Key": f"p6-{datetime.now(UTC).timestamp()}"},
        json={
            "addressId": addr_id,
            "slotDate": slot_date,
            "slotCode": slot_code,
            "paymentMethod": "upi",
        },
    )
    assert co.status_code == 201, co.text
    return headers, co.json()["data"]


async def test_verify_signature_tamper_and_idempotency(
    client: AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    reset_mock_gateway()
    settings = get_settings()
    factory = get_session_factory()
    order_code: str | None = None

    try:
        with caplog.at_level(logging.WARNING):
            headers, co = await _online_checkout_setup(client)
            order_code = str(co["orderCode"])
            pay = co["payment"]
            assert isinstance(pay, dict)
            gw_order_id = str(pay["gatewayOrderId"])
            amount = int(pay["amountPaise"])
            assert pay["keyId"] == settings.razorpay_key_id

            # 1. Wrong signature -> 400 INVALID_SIGNATURE, secret/sig not logged
            bad_sig = "deadbeef" * 8
            r_bad = await client.post(
                "/api/v1/payments/verify",
                headers=headers,
                json={
                    "gatewayOrderId": gw_order_id,
                    "gatewayPaymentId": "pay_mock_bad1",
                    "signature": bad_sig,
                },
            )
            assert r_bad.status_code == 400
            assert r_bad.json()["error"]["code"] == "INVALID_SIGNATURE"
            assert bad_sig not in caplog.text
            assert settings.razorpay_key_secret not in caplog.text

            # 2. Tampered amount on gateway -> 400 PAYMENT_MISMATCH
            gw_pay_tamper = "pay_mock_tamper1"
            register_mock_payment(
                gw_pay_tamper,
                {
                    "id": gw_pay_tamper,
                    "order_id": gw_order_id,
                    "amount": amount - 100,
                    "currency": "INR",
                    "status": "captured",
                },
            )
            sig_tamper = compute_checkout_signature(
                gw_order_id, gw_pay_tamper, settings.razorpay_key_secret
            )
            r_tamper = await client.post(
                "/api/v1/payments/verify",
                headers=headers,
                json={
                    "gatewayOrderId": gw_order_id,
                    "gatewayPaymentId": gw_pay_tamper,
                    "signature": sig_tamper,
                },
            )
            assert r_tamper.status_code == 400
            assert r_tamper.json()["error"]["code"] == "PAYMENT_MISMATCH"

            # 3. Valid authorized payment -> captured + order confirmed
            gw_pay_ok = "pay_mock_ok1"
            register_mock_payment(
                gw_pay_ok,
                {
                    "id": gw_pay_ok,
                    "order_id": gw_order_id,
                    "amount": amount,
                    "currency": "INR",
                    "status": "authorized",
                },
            )
            sig_ok = compute_checkout_signature(
                gw_order_id, gw_pay_ok, settings.razorpay_key_secret
            )
            r_ok1 = await client.post(
                "/api/v1/payments/verify",
                headers=headers,
                json={
                    "gatewayOrderId": gw_order_id,
                    "gatewayPaymentId": gw_pay_ok,
                    "signature": sig_ok,
                },
            )
            assert r_ok1.status_code == 200
            assert r_ok1.json()["data"]["status"] == "confirmed"
            assert r_ok1.json()["data"]["paymentStatus"] == "successful"
            assert r_ok1.json()["data"]["idempotent"] is False

            # 4. Verify twice -> idempotent, only one confirmed transition
            r_ok2 = await client.post(
                "/api/v1/payments/verify",
                headers=headers,
                json={
                    "gatewayOrderId": gw_order_id,
                    "gatewayPaymentId": gw_pay_ok,
                    "signature": sig_ok,
                },
            )
            assert r_ok2.status_code == 200
            assert r_ok2.json()["data"]["idempotent"] is True

            async with factory() as db:
                ord_row = await db.scalar(select(Order).where(Order.order_code == order_code))
                assert ord_row is not None
                hist = list(
                    (
                        await db.execute(
                            select(OrderStatusHistory).where(
                                OrderStatusHistory.order_id == ord_row.id,
                                OrderStatusHistory.to_status == "confirmed",
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                assert len(hist) == 1

            # 5. Customer cancel of paid pre-release order -> automatic full refund
            can = await client.post(
                f"/api/v1/orders/{order_code}/cancel",
                headers=headers,
                json={"reason": "Changed my mind"},
            )
            assert can.status_code == 200
            assert can.json()["data"]["refundPending"] is True
            assert can.json()["data"]["refundStatus"] == "successful"
            assert str(can.json()["data"]["refundCode"]).startswith("REF-")
    finally:
        reset_mock_gateway()
        async with factory() as db:
            if order_code:
                await db.execute(
                    delete(StockReservation).where(StockReservation.order_code == order_code)
                )
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


async def test_webhook_dedup_fail_retry_and_concurrent_verify(client: AsyncClient) -> None:
    reset_mock_gateway()
    settings = get_settings()
    factory = get_session_factory()
    order_code: str | None = None

    try:
        headers, co = await _online_checkout_setup(client)
        order_code = str(co["orderCode"])
        pay = co["payment"]
        assert isinstance(pay, dict)
        gw_order_id = str(pay["gatewayOrderId"])
        amount = int(pay["amountPaise"])

        # 1. Wrong webhook signature -> 400
        bad_body = json.dumps({"event": "payment.captured"}).encode()
        r_bad = await client.post(
            "/api/v1/payments/webhooks/razorpay",
            content=bad_body,
            headers={"X-Razorpay-Signature": "wrongsig1234", "Content-Type": "application/json"},
        )
        assert r_bad.status_code == 400

        # 2. payment.failed webhook -> order stays placed, customer can retry
        fail_ev_id = f"evt_fail_{datetime.now(UTC).timestamp()}"
        fail_body = json.dumps(
            {
                "event": "payment.failed",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_mock_fail1",
                            "order_id": gw_order_id,
                            "amount": amount,
                            "error_code": "BAD_REQUEST_ERROR",
                            "error_description": "Insufficient funds",
                        }
                    }
                },
            }
        ).encode()
        fail_sig = compute_webhook_signature(fail_body, settings.razorpay_webhook_secret)
        r_fail = await client.post(
            "/api/v1/payments/webhooks/razorpay",
            content=fail_body,
            headers={
                "X-Razorpay-Signature": fail_sig,
                "X-Razorpay-Event-Id": fail_ev_id,
                "Content-Type": "application/json",
            },
        )
        assert r_fail.status_code == 200
        assert r_fail.json()["data"]["result"] == "processed"

        # Retry creates a new gateway order
        retry_res = await client.post(f"/api/v1/payments/{order_code}/retry", headers=headers)
        assert retry_res.status_code == 200
        new_gw_order_id = retry_res.json()["data"]["gatewayOrderId"]
        assert new_gw_order_id != gw_order_id

        # Duplicate event ignored
        r_dup = await client.post(
            "/api/v1/payments/webhooks/razorpay",
            content=fail_body,
            headers={
                "X-Razorpay-Signature": fail_sig,
                "X-Razorpay-Event-Id": fail_ev_id,
                "Content-Type": "application/json",
            },
        )
        assert r_dup.status_code == 200
        assert r_dup.json()["data"]["duplicate"] is True

        # 3. Webhook + browser verify arriving together -> one success
        gw_pay_id = "pay_mock_race1"
        register_mock_payment(
            gw_pay_id,
            {
                "id": gw_pay_id,
                "order_id": new_gw_order_id,
                "amount": amount,
                "currency": "INR",
                "status": "captured",
            },
        )
        cap_body = json.dumps(
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": gw_pay_id,
                            "order_id": new_gw_order_id,
                            "amount": amount,
                            "currency": "INR",
                            "status": "captured",
                        }
                    }
                },
            }
        ).encode()
        cap_sig = compute_webhook_signature(cap_body, settings.razorpay_webhook_secret)
        cb_sig = compute_checkout_signature(
            new_gw_order_id, gw_pay_id, settings.razorpay_key_secret
        )

        async def _call_verify() -> int:
            r = await client.post(
                "/api/v1/payments/verify",
                headers=headers,
                json={
                    "gatewayOrderId": new_gw_order_id,
                    "gatewayPaymentId": gw_pay_id,
                    "signature": cb_sig,
                },
            )
            return r.status_code

        async def _call_webhook() -> int:
            r = await client.post(
                "/api/v1/payments/webhooks/razorpay",
                content=cap_body,
                headers={
                    "X-Razorpay-Signature": cap_sig,
                    "X-Razorpay-Event-Id": f"evt_cap_{datetime.now(UTC).timestamp()}",
                    "Content-Type": "application/json",
                },
            )
            return r.status_code

        s1, s2 = await asyncio.gather(_call_verify(), _call_webhook())
        assert (s1, s2) == (200, 200)

        async with factory() as db:
            ord_row = await db.scalar(select(Order).where(Order.order_code == order_code))
            assert ord_row is not None
            assert ord_row.status == "confirmed"
            assert ord_row.payment_status == "successful"
    finally:
        reset_mock_gateway()
        async with factory() as db:
            if order_code:
                await db.execute(
                    delete(StockReservation).where(StockReservation.order_code == order_code)
                )
            await db.execute(delete(WebhookEvent))
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


async def test_late_payment_after_timeout_refunds_and_flags_support(client: AsyncClient) -> None:
    reset_mock_gateway()
    settings = get_settings()
    factory = get_session_factory()
    order_code: str | None = None

    try:
        headers, co = await _online_checkout_setup(client)
        order_code = str(co["orderCode"])
        pay = co["payment"]
        assert isinstance(pay, dict)
        gw_order_id = str(pay["gatewayOrderId"])
        amount = int(pay["amountPaise"])

        # Timer cancels the unpaid order after 16 minutes
        async with factory() as db, db.begin():
            expired = await expire_unpaid_reservations_in_session(
                db, at=datetime.now(UTC) + timedelta(minutes=16)
            )
            assert expired >= 1

        # Late payment arrives via webhook
        gw_pay_id = "pay_mock_late1"
        late_body = json.dumps(
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": gw_pay_id,
                            "order_id": gw_order_id,
                            "amount": amount,
                            "currency": "INR",
                            "status": "captured",
                        }
                    }
                },
            }
        ).encode()
        late_sig = compute_webhook_signature(late_body, settings.razorpay_webhook_secret)
        r_late = await client.post(
            "/api/v1/payments/webhooks/razorpay",
            content=late_body,
            headers={
                "X-Razorpay-Signature": late_sig,
                "X-Razorpay-Event-Id": f"evt_late_{datetime.now(UTC).timestamp()}",
                "Content-Type": "application/json",
            },
        )
        assert r_late.status_code == 200

        async with factory() as db:
            ord_row = await db.scalar(select(Order).where(Order.order_code == order_code))
            assert ord_row is not None
            assert ord_row.status == "cancelled"
            assert "late_payment_refund_flagged" in (ord_row.notes or [])

            ref = await db.scalar(select(Refund).where(Refund.order_id == ord_row.id))
            assert ref is not None
            assert ref.status == "successful"
            assert ref.amount_paise == amount
            assert ref.needs_support_review is True

            notif = await db.scalar(
                select(Notification).where(
                    Notification.target_role == "support_agent",
                    Notification.link == f"/support/orders/{order_code}",
                )
            )
            assert notif is not None

            # Non-automatic staff refund is NOT auto-released, and cannot exceed captured amount
            pay_row = await db.scalar(select(Payment).where(Payment.order_id == ord_row.id))
            assert pay_row is not None
            with pytest.raises(Exception, match="exceed"):
                await create_refund(
                    db,
                    order=ord_row,
                    payment=pay_row,
                    amount_paise=100,
                    reason="Over-refund check",
                    refund_source="shortage",
                    initiated_by="FIN-201",
                    auto_release=False,
                )

            # Reset payment_id check with a standalone non-auto refund on a fresh payment
            ord_row2 = ord_row
            ref_manual = await create_refund(
                db,
                order=ord_row2,
                payment=None,
                amount_paise=500,
                reason="Manual finance review refund",
                refund_source="shortage",
                initiated_by="FIN-201",
                auto_release=False,
            )
            assert ref_manual.status == "requested"
            assert ref_manual.released_at is None
    finally:
        reset_mock_gateway()
        async with factory() as db:
            if order_code:
                await db.execute(
                    delete(StockReservation).where(StockReservation.order_code == order_code)
                )
            await db.execute(delete(WebhookEvent))
            await db.execute(delete(CartItem))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


def test_payment_mode_startup_guards_and_csrf_exempt_list() -> None:
    assert frozenset({"/api/v1/payments/webhooks/razorpay"}) == _CSRF_EXEMPT_PATHS

    with pytest.raises(ValidationError, match="PAYMENT_MODE cannot be mock in production"):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            APP_ENV="production",
            DATABASE_URL="postgresql+asyncpg://u:p@localhost:5433/hypermart",
            REDIS_URL="redis://127.0.0.1:6379/0",
            SESSION_SECRET="x" * 40,
            OTP_HMAC_SECRET="y" * 40,
            TOTP_ENCRYPTION_KEY="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            OTP_DELIVERY_MODE="msg91",
            CORS_ALLOWED_ORIGINS=["https://hypermart.in"],
            ENABLE_SAMPLE_ENDPOINTS=False,
            PAYMENT_MODE="mock",
        )

    with pytest.raises(ValidationError, match="Missing required Razorpay settings"):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            APP_ENV="development",
            DATABASE_URL="postgresql+asyncpg://u:p@localhost:5433/hypermart",
            REDIS_URL="redis://127.0.0.1:6379/0",
            SESSION_SECRET="x" * 40,
            PAYMENT_MODE="razorpay",
        )


async def test_dev_mock_payment_endpoint_and_prod_404(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from httpx import ASGITransport

    from app.main import create_app

    try:
        headers, co = await _online_checkout_setup(client)
        oc = str(co["orderCode"])

        # Simulate failure -> order stays placed, payment becomes failed
        fail_res = await client.post(
            f"/api/v1/dev/mock-payment/{oc}",
            headers=headers,
            json={"outcome": "failure"},
        )
        assert fail_res.status_code == 200
        assert fail_res.json()["data"]["paymentStatus"] == "failed"
        assert fail_res.json()["data"]["orderStatus"] == "placed"

        # Retry then simulate success -> order confirmed
        ret_res = await client.post(f"/api/v1/payments/{oc}/retry", headers=headers, json={})
        assert ret_res.status_code == 200
        ok_res = await client.post(
            f"/api/v1/dev/mock-payment/{oc}",
            headers=headers,
            json={"outcome": "success"},
        )
        assert ok_res.status_code == 200
        assert ok_res.json()["data"]["outcome"] == "success"
        assert ok_res.json()["data"]["orderStatus"] == "confirmed"
        # The confirmation must be committed, not only visible inside the request
        saved = await client.get(f"/api/v1/orders/{oc}", headers=headers)
        assert saved.json()["data"]["status"] == "confirmed"

        # 404 in production
        monkeypatch.setenv("APP_ENV", "production")
        monkeypatch.setenv(
            "DATABASE_URL",
            "postgresql+asyncpg://hm_prod:StrongProdPass#99@127.0.0.1:5433/hypermart_test",
        )
        monkeypatch.setenv(
            "MIGRATION_DATABASE_URL",
            "postgresql+asyncpg://hm_mig:StrongMigPass#99@127.0.0.1:5433/hypermart_test",
        )
        monkeypatch.setenv("OTP_DELIVERY_MODE", "msg91")
        monkeypatch.setenv("PAYMENT_MODE", "razorpay")
        monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_live_dummy_id")
        monkeypatch.setenv("STORAGE_BACKEND", "s3")
        monkeypatch.setenv("S3_BUCKET", "hm-prod")
        monkeypatch.setenv("S3_ACCESS_KEY_ID", "dummy_access_key")
        monkeypatch.setenv("S3_SECRET_ACCESS_KEY", "dummy_secret_key")
        monkeypatch.setenv("S3_PUBLIC_BASE_URL", "https://cdn.example.test")
        monkeypatch.setenv("RAZORPAY_KEY_SECRET", "dummy_key_secret_for_prod_test")
        monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", "dummy_wh_secret_for_prod_test")
        monkeypatch.setenv("EMAIL_DELIVERY_MODE", "resend")
        monkeypatch.setenv("RESEND_API_KEY", "re_test_dummy_key")
        monkeypatch.setenv("ENABLE_SAMPLE_ENDPOINTS", "false")
        monkeypatch.setenv("CORS_ALLOWED_ORIGINS", '["https://hypermart.in"]')
        monkeypatch.setenv("SESSION_SECRET", "x" * 64)
        get_settings.cache_clear()
        prod_app = create_app()
        async with AsyncClient(
            transport=ASGITransport(app=prod_app), base_url="https://test"
        ) as pc:
            await pc.get("/api/v1/auth/csrf")
            ptok = pc.cookies.get("hm_csrf") or ""
            prod_res = await pc.post(
                f"/api/v1/dev/mock-payment/{oc}",
                headers={"X-CSRF-Token": ptok, "Origin": "https://hypermart.in"},
                json={"outcome": "success"},
            )
            assert prod_res.status_code == 404
    finally:
        get_settings.cache_clear()
        await close_connections()


async def test_dev_mock_success_concurrent_with_retry_confirms_order(client: AsyncClient) -> None:
    """A simulated success sent while a retry is in flight must not read the old gateway order."""
    import asyncio

    headers, co = await _online_checkout_setup(client)
    oc = str(co["orderCode"])
    fail_res = await client.post(
        f"/api/v1/dev/mock-payment/{oc}", headers=headers, json={"outcome": "failure"}
    )
    assert fail_res.status_code == 200

    retry_res, sim_res = await asyncio.gather(
        client.post(f"/api/v1/payments/{oc}/retry", headers=headers, json={}),
        client.post(f"/api/v1/dev/mock-payment/{oc}", headers=headers, json={"outcome": "success"}),
    )
    # Either order of the two is valid, but the payment must not be lost: the
    # simulation either confirms the order, or the retry finds it already paid.
    assert sim_res.status_code == 200, sim_res.text
    assert sim_res.json()["data"]["orderStatus"] == "confirmed"
    assert retry_res.status_code in (200, 409), retry_res.text
    detail = await client.get(f"/api/v1/orders/{oc}", headers=headers)
    assert detail.json()["data"]["status"] == "confirmed"
