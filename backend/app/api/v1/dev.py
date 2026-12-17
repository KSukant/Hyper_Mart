from __future__ import annotations

import json
from collections.abc import Awaitable
from typing import Any, cast

from fastapi import APIRouter, Depends, Query
from redis.asyncio import Redis

from app.auth.permissions import public
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.db.session import get_redis
from app.integrations.email_resend import DEV_EMAIL_OUTBOX_KEY
from app.schemas.common import ok_response
from app.services.customer_auth import read_dev_otp_inbox

router = APIRouter(prefix="/dev", tags=["dev"])


def _ensure_dev(settings: Settings) -> None:
    if settings.APP_ENV != "development":
        raise AppError(code="NOT_FOUND", message="Not found", http_status=404)


@router.get("/otp-inbox")
async def get_dev_otp_inbox(
    phone: str = Query(..., min_length=10, max_length=16),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    """Development-only endpoint to retrieve the latest encrypted OTP for a phone."""
    _ensure_dev(settings)
    data = await read_dev_otp_inbox(redis, settings, raw_phone=phone)
    return ok_response(data)


@router.get("/sms-inbox")
async def get_dev_sms_inbox(
    limit: int = Query(default=25, ge=1, le=100),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    """Development-only endpoint to inspect transactional dev SMS messages."""
    _ensure_dev(settings)
    raw = await cast(Awaitable[list[Any]], redis.lrange("hm:dev:sms_inbox", 0, limit - 1))
    items = [json.loads(x) for x in raw]
    return ok_response({"items": items})


@router.get("/email-outbox")
async def get_dev_email_outbox(
    limit: int = Query(default=25, ge=1, le=100),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    """Development-only endpoint to inspect dev email outbox messages."""
    _ensure_dev(settings)
    raw = await cast(Awaitable[list[Any]], redis.lrange(DEV_EMAIL_OUTBOX_KEY, 0, limit - 1))
    items = [json.loads(x) for x in raw]
    return ok_response({"items": items})
