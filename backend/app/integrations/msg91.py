from __future__ import annotations

import logging

import httpx

from app.core.config import Settings
from app.core.errors import AppError
from app.core.security import mask_phone

logger = logging.getLogger("hypermart.integrations.msg91")

_MSG91_OTP_URL = "https://control.msg91.com/api/v5/otp"


async def send_otp_sms(
    phone_e164: str,
    otp: str,
    settings: Settings,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> None:
    """Send a DLT-approved OTP SMS via MSG91 v5 API with retries and masked logging."""
    if not settings.MSG91_AUTH_KEY or not settings.MSG91_TEMPLATE_ID:
        raise AppError(
            code="SMS_NOT_CONFIGURED",
            message="SMS OTP delivery is not configured",
            http_status=503,
        )

    mobile_no = phone_e164.lstrip("+")
    payload = {
        "template_id": settings.MSG91_TEMPLATE_ID,
        "mobile": mobile_no,
        "otp": otp,
        "sender": settings.MSG91_SENDER_ID,
    }
    headers = {
        "authkey": settings.MSG91_AUTH_KEY,
        "Content-Type": "application/json",
    }

    last_exc: Exception | None = None
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(5.0, connect=2.0),
        transport=transport,
    ) as client:
        for attempt in range(1, 4):
            try:
                resp = await client.post(_MSG91_OTP_URL, json=payload, headers=headers)
                if 200 <= resp.status_code < 300:
                    logger.info(
                        "MSG91 OTP sent to %s (status=%s)",
                        mask_phone(phone_e164),
                        resp.status_code,
                    )
                    return
                logger.warning(
                    "MSG91 OTP non-2xx for %s (attempt=%s status=%s)",
                    mask_phone(phone_e164),
                    attempt,
                    resp.status_code,
                )
                if resp.status_code < 500:
                    break
            except httpx.HTTPError as exc:
                last_exc = exc
                logger.warning(
                    "MSG91 OTP transport error for %s (attempt=%s): %s",
                    mask_phone(phone_e164),
                    attempt,
                    type(exc).__name__,
                )

    raise AppError(
        code="SMS_DELIVERY_FAILED",
        message="Unable to send OTP right now. Please try again shortly.",
        http_status=502,
    ) from last_exc
