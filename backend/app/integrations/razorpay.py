from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
from typing import Any

import httpx

from app.core.config import Settings, get_settings
from app.core.errors import AppError

logger = logging.getLogger("hypermart.payments")

# In-memory mock registry used only when PAYMENT_MODE == "mock"
_MOCK_ORDERS: dict[str, dict[str, Any]] = {}
_MOCK_PAYMENTS: dict[str, dict[str, Any]] = {}
_MOCK_REFUNDS: dict[str, dict[str, Any]] = {}


def reset_mock_gateway() -> None:
    """Clear in-memory mock gateway state (for tests)."""
    _MOCK_ORDERS.clear()
    _MOCK_PAYMENTS.clear()
    _MOCK_REFUNDS.clear()


def register_mock_payment(payment_id: str, payload: dict[str, Any]) -> None:
    """Seed or override a mock gateway payment response (for tests)."""
    _MOCK_PAYMENTS[payment_id] = dict(payload)


def compute_checkout_signature(order_id: str, payment_id: str, key_secret: str) -> str:
    """Compute Razorpay checkout callback HMAC-SHA256 signature."""
    msg = f"{order_id}|{payment_id}".encode()
    return hmac.new(key_secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def verify_checkout_signature(
    order_id: str, payment_id: str, signature: str, key_secret: str
) -> bool:
    """Verify Razorpay checkout callback signature in constant time."""
    if not order_id or not payment_id or not signature:
        return False
    expected = compute_checkout_signature(order_id, payment_id, key_secret)
    return hmac.compare_digest(expected, signature.strip())


def compute_webhook_signature(raw_body: bytes, webhook_secret: str) -> str:
    """Compute Razorpay webhook HMAC-SHA256 signature over raw request bytes."""
    return hmac.new(webhook_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()


def verify_webhook_signature(raw_body: bytes, signature: str, webhook_secret: str) -> bool:
    """Verify X-Razorpay-Signature in constant time."""
    if not signature:
        return False
    expected = compute_webhook_signature(raw_body, webhook_secret)
    return hmac.compare_digest(expected, signature.strip())


class RazorpayGateway:
    """Async Razorpay client supporting mock mode (default) and live Razorpay REST API."""

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self._mode = self._settings.PAYMENT_MODE

    async def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        extra_headers: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        auth = (self._settings.razorpay_key_id, self._settings.razorpay_key_secret)
        last_exc: Exception | None = None
        for attempt in range(3):
            try:
                async with httpx.AsyncClient(
                    base_url="https://api.razorpay.com/v1",
                    auth=auth,
                    timeout=10.0,
                ) as client:
                    resp = await client.request(
                        method,
                        path,
                        json=json_body,
                        headers=extra_headers,
                    )
                if resp.status_code >= 500:
                    logger.warning(
                        "Razorpay gateway 5xx status=%d path=%s attempt=%d",
                        resp.status_code,
                        path,
                        attempt + 1,
                    )
                    if attempt < 2:
                        continue
                    raise AppError(
                        "GATEWAY_ERROR",
                        "Payment gateway temporarily unavailable",
                        http_status=502,
                    )
                if resp.status_code >= 400:
                    logger.warning(
                        "Razorpay gateway 4xx status=%d path=%s",
                        resp.status_code,
                        path,
                    )
                    raise AppError(
                        "GATEWAY_REJECTED",
                        "Payment gateway rejected the request",
                        http_status=502,
                    )
                data: dict[str, Any] = resp.json()
                return data
            except httpx.TransportError as exc:
                last_exc = exc
                logger.warning(
                    "Razorpay network error path=%s attempt=%d err=%s",
                    path,
                    attempt + 1,
                    type(exc).__name__,
                )
        raise AppError(
            "GATEWAY_UNAVAILABLE",
            f"Payment gateway network error: {type(last_exc).__name__ if last_exc else 'unknown'}",
            http_status=502,
        )

    async def create_order(
        self,
        *,
        amount_paise: int,
        receipt: str,
        notes: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        if self._mode == "mock":
            gw_order_id = f"order_mock_{secrets.token_hex(7)}"
            order_obj = {
                "id": gw_order_id,
                "entity": "order",
                "amount": amount_paise,
                "amount_paid": 0,
                "amount_due": amount_paise,
                "currency": "INR",
                "receipt": receipt,
                "status": "created",
                "notes": notes or {},
            }
            _MOCK_ORDERS[gw_order_id] = order_obj
            return dict(order_obj)

        return await self._request(
            "POST",
            "/orders",
            json_body={
                "amount": amount_paise,
                "currency": "INR",
                "receipt": receipt,
                "notes": notes or {},
            },
        )

    async def fetch_payment(self, payment_id: str) -> dict[str, Any]:
        if self._mode == "mock":
            if payment_id in _MOCK_PAYMENTS:
                return dict(_MOCK_PAYMENTS[payment_id])
            # Default mock response for locally created mock payment IDs
            return {
                "id": payment_id,
                "entity": "payment",
                "amount": None,
                "currency": "INR",
                "status": "captured",
                "order_id": None,
                "captured": True,
            }

        return await self._request("GET", f"/payments/{payment_id}")

    async def capture_payment(
        self, payment_id: str, *, amount_paise: int, currency: str = "INR"
    ) -> dict[str, Any]:
        if self._mode == "mock":
            existing = _MOCK_PAYMENTS.get(payment_id, {"id": payment_id})
            existing.update({"status": "captured", "captured": True, "amount": amount_paise})
            _MOCK_PAYMENTS[payment_id] = existing
            return dict(existing)

        return await self._request(
            "POST",
            f"/payments/{payment_id}/capture",
            json_body={"amount": amount_paise, "currency": currency},
        )

    async def fetch_order_payments(self, order_id: str) -> list[dict[str, Any]]:
        if self._mode == "mock":
            return [dict(p) for p in _MOCK_PAYMENTS.values() if p.get("order_id") == order_id]

        res = await self._request("GET", f"/orders/{order_id}/payments")
        items = res.get("items", [])
        return list(items) if isinstance(items, list) else []

    async def create_refund(
        self,
        *,
        payment_id: str,
        amount_paise: int,
        notes: dict[str, str] | None = None,
        receipt: str | None = None,
    ) -> dict[str, Any]:
        if self._mode == "mock":
            rfnd_id = f"rfnd_mock_{secrets.token_hex(7)}"
            rfnd_obj = {
                "id": rfnd_id,
                "entity": "refund",
                "amount": amount_paise,
                "currency": "INR",
                "payment_id": payment_id,
                "receipt": receipt,
                "status": "processed",
                "notes": notes or {},
            }
            _MOCK_REFUNDS[rfnd_id] = rfnd_obj
            return dict(rfnd_obj)

        headers = {"X-Razorpay-Idempotency": receipt} if receipt else None
        payload: dict[str, Any] = {"amount": amount_paise, "notes": notes or {}}
        if receipt:
            payload["receipt"] = receipt
        return await self._request(
            "POST",
            f"/payments/{payment_id}/refund",
            json_body=payload,
            extra_headers=headers,
        )

    async def fetch_refund(self, refund_id: str) -> dict[str, Any]:
        if self._mode == "mock":
            if refund_id in _MOCK_REFUNDS:
                return dict(_MOCK_REFUNDS[refund_id])
            return {
                "id": refund_id,
                "entity": "refund",
                "status": "processed",
                "currency": "INR",
            }

        return await self._request("GET", f"/refunds/{refund_id}")
