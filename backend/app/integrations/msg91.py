from __future__ import annotations

import json
import logging
from collections.abc import Awaitable
from datetime import UTC, datetime
from typing import Any, cast

import httpx
from redis.asyncio import Redis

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


_MSG91_FLOW_URL = "https://control.msg91.com/api/v5/flow"
_DEV_SMS_INBOX_KEY = "hm:dev:sms_inbox"


async def send_transactional_sms(
    phone_e164: str,
    *,
    template_key: str,
    message: str,
    variables: dict[str, Any],
    settings: Settings,
    redis: Redis | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> None:
    """Send a transactional SMS via dev_inbox (Redis) or MSG91 Flow API."""
    if settings.OTP_DELIVERY_MODE == "dev_inbox":
        if settings.APP_ENV in ("staging", "production"):
            raise RuntimeError("dev_inbox SMS mode is forbidden in staging/production")
        if redis is not None:
            entry = {
                "toMasked": mask_phone(phone_e164),
                "templateKey": template_key,
                "message": message,
                "at": datetime.now(UTC).isoformat(),
            }
            await cast(Awaitable[Any], redis.lpush(_DEV_SMS_INBOX_KEY, json.dumps(entry)))
            await cast(Awaitable[Any], redis.ltrim(_DEV_SMS_INBOX_KEY, 0, 99))
        logger.info("Dev SMS queued for %s (template=%s)", mask_phone(phone_e164), template_key)
        return

    tpl_map: dict[str, str] = {}
    try:
        tpl_map = json.loads(settings.MSG91_TEMPLATE_MAP_JSON or "{}")
    except ValueError:
        tpl_map = {}
    template_id = tpl_map.get(template_key) or settings.MSG91_TEMPLATE_ID
    if not settings.MSG91_AUTH_KEY or not template_id:
        raise AppError(
            code="SMS_NOT_CONFIGURED",
            message="Transactional SMS delivery is not configured",
            http_status=503,
        )

    payload = {
        "template_id": template_id,
        "short_url": "0",
        "recipients": [{"mobiles": phone_e164.lstrip("+"), **variables}],
    }
    headers = {"authkey": settings.MSG91_AUTH_KEY, "Content-Type": "application/json"}
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(5.0, connect=2.0),
        transport=transport,
    ) as client:
        resp = await client.post(_MSG91_FLOW_URL, json=payload, headers=headers)
        if 200 <= resp.status_code < 300:
            logger.info("MSG91 transactional SMS sent to %s", mask_phone(phone_e164))
            return
    raise AppError(
        code="SMS_DELIVERY_FAILED",
        message="Unable to send SMS right now",
        http_status=502,
    )
