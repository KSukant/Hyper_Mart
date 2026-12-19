from __future__ import annotations

import json
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient

from app.core.config import Settings
from app.integrations.razorpay import (
    RazorpayGateway,
    compute_checkout_signature,
    compute_webhook_signature,
)
from app.services.payment_service import handle_razorpay_webhook


class _MockResponse:
    def __init__(self, status_code: int, payload: dict[str, Any]) -> None:
        self.status_code = status_code
        self._payload = payload

    def json(self) -> dict[str, Any]:
        return self._payload


@pytest.mark.asyncio
async def test_razorpay_gateway_live_mode_create_and_fetch_mocked_http() -> None:
    cfg = Settings(
        DATABASE_URL="postgresql+asyncpg://hypermart:hypermart@127.0.0.1:5433/hypermart_test",
        REDIS_URL="redis://127.0.0.1:6379/0",
        SESSION_SECRET="x" * 32,
        PAYMENT_MODE="razorpay",
        RAZORPAY_KEY_ID="rzp_test_dummy",
        RAZORPAY_KEY_SECRET="rzp_secret_dummy",
        RAZORPAY_WEBHOOK_SECRET="rzp_wh_dummy",
    )
    gw = RazorpayGateway(cfg)

    with patch("app.integrations.razorpay.httpx.AsyncClient") as client_cls:
        inst = client_cls.return_value.__aenter__.return_value
        inst.request = AsyncMock(
            side_effect=[
                _MockResponse(
                    200,
                    {
                        "id": "order_RzpLive123",
                        "entity": "order",
                        "amount": 25000,
                        "currency": "INR",
                        "receipt": "HM-261219-0001",
                        "status": "created",
                    },
                ),
                _MockResponse(
                    200,
                    {
                        "id": "pay_RzpLive456",
                        "entity": "payment",
                        "order_id": "order_RzpLive123",
                        "amount": 25000,
                        "currency": "INR",
                        "status": "captured",
                    },
                ),
            ]
        )
        created = await gw.create_order(amount_paise=25000, receipt="HM-261219-0001")
        assert created["id"] == "order_RzpLive123"
        fetched = await gw.fetch_payment("pay_RzpLive456")
        assert fetched["status"] == "captured"
        assert inst.request.call_count == 2


@pytest.mark.asyncio
async def test_checkout_signature_and_webhook_signature(client: AsyncClient) -> None:
    sig = compute_checkout_signature("order_ABC", "pay_XYZ", "test_secret_123")
    assert len(sig) == 64

    # Bad browser signature rejected
    bad = await client.post(
        "/api/v1/payments/verify",
        json={
            "gatewayOrderId": "order_ABC",
            "gatewayPaymentId": "pay_XYZ",
            "signature": "0" * 64,
        },
    )
    assert bad.status_code in (400, 401, 403)

    # Webhook: invalid signature rejected, valid signature accepted
    payload = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_wh_1",
                        "order_id": "order_nonexistent",
                        "amount": 1000,
                    }
                }
            },
        }
    ).encode("utf-8")
    bad_wh = await client.post(
        "/api/v1/payments/webhooks/razorpay",
        content=payload,
        headers={
            "X-Razorpay-Signature": "invalid_sig",
            "X-Razorpay-Event-Id": "evt_bad_1",
        },
    )
    assert bad_wh.status_code == 400

    cfg = Settings(
        DATABASE_URL="postgresql+asyncpg://hypermart:hypermart@127.0.0.1:5433/hypermart_test",
        REDIS_URL="redis://127.0.0.1:6379/0",
        SESSION_SECRET="x" * 32,
        RAZORPAY_WEBHOOK_SECRET="whsec_unit_test",
    )
    good_sig = compute_webhook_signature(payload, cfg.razorpay_webhook_secret)
    from app.db.session import get_session_factory

    async with get_session_factory()() as db:
        res = await handle_razorpay_webhook(
            db,
            raw_body=payload,
            signature=good_sig,
            event_id_header="evt_good_1",
            client_ip="127.0.0.1",
            settings=cfg,
        )
        await db.commit()
        assert res["result"] in ("processed", "ignored")


@pytest.mark.asyncio
async def test_dev_and_sample_endpoints_blocked_over_tunnel_host(client: AsyncClient) -> None:
    r_dev = await client.get(
        "/api/v1/dev/otp-inbox?phone=9876543210",
        headers={"Host": "scorpion-shopping-crabmeat.ngrok-free.dev"},
    )
    assert r_dev.status_code == 404

    r_fwd = await client.get(
        "/api/v1/dev/otp-inbox?phone=9876543210",
        headers={
            "Host": "127.0.0.1:8000",
            "X-Forwarded-Host": "scorpion-shopping-crabmeat.ngrok-free.dev",
        },
    )
    assert r_fwd.status_code == 404

    r_samples = await client.post(
        "/api/v1/admin/samples/load",
        headers={"X-Forwarded-Host": "scorpion-shopping-crabmeat.ngrok-free.dev"},
    )
    assert r_samples.status_code == 404
