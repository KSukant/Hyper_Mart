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

logger = logging.getLogger("hypermart.integrations.resend")

_RESEND_EMAIL_URL = "https://api.resend.com/emails"
DEV_EMAIL_OUTBOX_KEY = "hm:dev:email_outbox"


def mask_email(email: str) -> str:
    if "@" not in email:
        return "***"
    local, domain = email.split("@", 1)
    if len(local) <= 2:
        return f"**@{domain}"
    return f"{local[:2]}***@{domain}"


async def send_email(
    to_email: str,
    *,
    subject: str,
    text_body: str,
    template_key: str,
    settings: Settings,
    redis: Redis | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> None:
    """Send an email via dev_outbox (Redis) in dev or Resend API in staging/prod."""
    if settings.EMAIL_DELIVERY_MODE == "dev_outbox":
        if settings.APP_ENV in ("staging", "production"):
            raise RuntimeError("dev_outbox email mode is forbidden in staging/production")
        if redis is not None:
            entry = {
                "toMasked": mask_email(to_email),
                "from": settings.RESEND_FROM_EMAIL,
                "templateKey": template_key,
                "subject": subject,
                "text": text_body,
                "at": datetime.now(UTC).isoformat(),
            }
            await cast(Awaitable[Any], redis.lpush(DEV_EMAIL_OUTBOX_KEY, json.dumps(entry)))
            await cast(Awaitable[Any], redis.ltrim(DEV_EMAIL_OUTBOX_KEY, 0, 99))
        logger.info("Dev email recorded for %s (template=%s)", mask_email(to_email), template_key)
        return

    if not settings.RESEND_API_KEY:
        raise AppError(
            code="EMAIL_NOT_CONFIGURED",
            message="Email delivery is not configured",
            http_status=503,
        )

    payload = {
        "from": settings.RESEND_FROM_EMAIL,
        "to": [to_email],
        "subject": subject,
        "text": text_body,
    }
    headers = {
        "Authorization": f"Bearer {settings.RESEND_API_KEY.get_secret_value()}",
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(5.0, connect=2.0),
        transport=transport,
    ) as client:
        resp = await client.post(_RESEND_EMAIL_URL, json=payload, headers=headers)
        if 200 <= resp.status_code < 300:
            logger.info("Resend email sent to %s (template=%s)", mask_email(to_email), template_key)
            return

    raise AppError(
        code="EMAIL_DELIVERY_FAILED",
        message="Unable to send email right now",
        http_status=502,
    )
