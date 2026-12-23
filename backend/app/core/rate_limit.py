from __future__ import annotations

import time
from collections.abc import Awaitable, Callable
from typing import Any, cast

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from redis.asyncio import Redis

from app.auth.sessions import CUSTOMER_COOKIE_NAME, SESSION_CACHE_PREFIX, STAFF_COOKIE_NAME
from app.core.config import Settings, get_settings
from app.core.errors import error_payload
from app.core.logging import get_request_id
from app.core.security import hmac_sha256
from app.db.session import get_redis


def get_client_ip(request: Request, settings: Settings) -> str:
    """Resolve client IP, trusting X-Forwarded-For only from configured trusted proxies."""
    peer_ip = request.client.host if request.client else "unknown"
    if settings.TRUSTED_PROXY_IPS and peer_ip in settings.TRUSTED_PROXY_IPS:
        xff = request.headers.get("X-Forwarded-For", "").strip()
        if xff:
            first = xff.split(",")[0].strip()
            if first:
                return first
    return peer_ip


def _classify_route(path: str) -> tuple[str, int]:
    """Return (route_class, limit_per_minute_attr_name_lookup)."""
    if path.startswith("/api/v1/auth/"):
        return ("auth", 0)
    if path.startswith("/api/v1/checkout") or path.startswith("/api/v1/payments/"):
        return ("checkout", 1)
    if (
        path.startswith("/api/v1/catalogue/")
        or path.startswith("/api/v1/locations/")
        or path.startswith("/api/v1/inventory/availability")
        or path.startswith("/api/v1/pricing/")
        or path.startswith("/api/v1/track/")
    ):
        return ("public", 2)
    if (
        path.startswith("/api/v1/admin/")
        or path.startswith("/api/v1/operations/")
        or path.startswith("/api/v1/fulfilment/")
        or path.startswith("/api/v1/delivery/")
        or path.startswith("/api/v1/cod/")
        or path.startswith("/api/v1/refunds")
        or path.startswith("/api/v1/reports/")
    ):
        return ("staff", 3)
    return ("default", 4)


def _limit_for_class(route_class: str, settings: Settings) -> int:
    mapping = {
        "auth": settings.RATE_LIMIT_AUTH_PER_MIN,
        "checkout": settings.RATE_LIMIT_CHECKOUT_PER_MIN,
        "public": settings.RATE_LIMIT_PUBLIC_PER_MIN,
        "staff": settings.RATE_LIMIT_STAFF_PER_MIN,
        "default": settings.RATE_LIMIT_DEFAULT_PER_MIN,
    }
    return max(1, mapping.get(route_class, settings.RATE_LIMIT_DEFAULT_PER_MIN))


async def check_abuse_cap(
    redis: Redis | None,
    *,
    key: str,
    limit: int,
    window_seconds: int,
) -> tuple[bool, int]:
    """Increment a Redis counter and return (allowed, retry_after_seconds)."""
    if redis is None or limit <= 0:
        return True, 0
    cnt = int(await cast(Awaitable[int], redis.incr(key)))
    if cnt == 1:
        await cast(Awaitable[Any], redis.expire(key, window_seconds))
    if cnt > limit:
        ttl = int(await cast(Awaitable[int], redis.ttl(key)))
        return False, max(1, ttl if ttl > 0 else window_seconds)
    return True, 0


async def _live_session_hash(request: Request, redis: Redis, settings: Settings) -> str | None:
    """Return the session token hash if a request cookie names a live session.

    Checks only the Redis session cache (no DB query on every request). A forged
    or expired cookie returns None, so it cannot buy a fresh rate-limit bucket.
    """
    for cookie_name in (STAFF_COOKIE_NAME, CUSTOMER_COOKIE_NAME):
        raw = request.cookies.get(cookie_name)
        if not raw:
            continue
        token_hash = hmac_sha256(raw, settings.SESSION_SECRET)
        if await cast(Awaitable[int], redis.exists(f"{SESSION_CACHE_PREFIX}{token_hash}")):
            return token_hash
    return None


def register_rate_limit_middleware(application: FastAPI) -> None:
    """Register global Redis-backed rate limiting middleware."""

    @application.middleware("http")
    async def rate_limit_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        settings = get_settings()
        if not settings.RATE_LIMIT_ENABLED:
            return await call_next(request)

        path = request.url.path
        if (
            path in ("/api/v1/health", "/api/v1/health/ready", "/docs", "/redoc", "/openapi.json")
            or path.startswith("/api/v1/payments/webhooks/")
            or request.method == "OPTIONS"
        ):
            return await call_next(request)

        route_class, _ = _classify_route(path)
        limit = _limit_for_class(route_class, settings)
        ip = get_client_ip(request, settings)

        bucket = int(time.time() // 60)
        try:
            redis = get_redis()
            # Signed-in traffic gets its own bucket so many users behind one NAT
            # don't throttle each other. Anything else, including a cookie that
            # isn't a live session, counts against the client IP.
            session_hash = await _live_session_hash(request, redis, settings)
            ident = f"s:{session_hash[:16]}" if session_hash else f"ip:{ip}"
            rkey = f"hm:rl:{route_class}:{ident}:{bucket}"
            cnt = int(await cast(Awaitable[int], redis.incr(rkey)))
            if cnt == 1:
                await cast(Awaitable[Any], redis.expire(rkey, 90))
            if cnt > limit:
                retry_after = max(1, 60 - int(time.time() % 60))
                req_id = getattr(request.state, "request_id", None) or get_request_id()
                return JSONResponse(
                    status_code=429,
                    content=error_payload(
                        code="RATE_LIMITED",
                        message="Too many requests. Please slow down and try again.",
                        request_id=req_id,
                    ),
                    headers={"Retry-After": str(retry_after)},
                )
        except Exception:
            # Fail open if Redis is momentarily unreachable so health/core flows don't crash
            pass

        return await call_next(request)
