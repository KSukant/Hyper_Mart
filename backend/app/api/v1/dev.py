from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from redis.asyncio import Redis

from app.auth.permissions import public
from app.core.config import Settings, get_settings
from app.db.session import get_redis
from app.schemas.common import ok_response
from app.services.customer_auth import read_dev_otp_inbox

router = APIRouter(prefix="/dev", tags=["dev"])


@router.get("/otp-inbox")
async def get_dev_otp_inbox(
    phone: str = Query(..., min_length=10, max_length=16),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    """Development-only endpoint to retrieve the latest encrypted OTP for a phone."""
    data = await read_dev_otp_inbox(redis, settings, raw_phone=phone)
    return ok_response(data)
