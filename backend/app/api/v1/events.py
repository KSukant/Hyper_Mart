from __future__ import annotations

import asyncio
import contextlib
import json
import time
from collections.abc import AsyncIterator, Callable
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import StreamingResponse
from redis.asyncio import Redis
from redis.exceptions import RedisError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.csrf import is_allowed_origin
from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_staff
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.rate_limit import get_client_ip
from app.db.session import get_redis, get_session
from app.services.realtime_bus import (
    EVENTS_CHANNEL,
    event_visible_to_customer,
    event_visible_to_staff,
)

router = APIRouter(prefix="/events", tags=["realtime"])

_MAX_STREAMS_PER_SESSION = 10
_MAX_STREAMS_PER_IP = 50
_HEARTBEAT_SECONDS = 25
_STREAM_TTL_SECONDS = 45


async def _acquire_stream_slot(
    request: Request, redis: Redis, session_id: str
) -> tuple[tuple[str, str], str]:
    """Lease one stream slot per IP and per session.

    Each open stream is a member of a sorted set scored by its lease expiry. Stale
    members (a stream whose release never ran) are pruned on every acquire, so a
    missed release heals itself after ``_STREAM_TTL_SECONDS``. A rejected attempt
    adds nothing and extends nothing.
    """
    settings = get_settings()
    if not is_allowed_origin(request, settings):
        raise AppError(
            code="ORIGIN_MISMATCH",
            message="SSE origin is not allowed",
            http_status=403,
        )
    ip = get_client_ip(request, settings)
    ip_key = f"hm:sse:ip:{ip}"
    session_key = f"hm:sse:conn:{session_id}"
    now = time.time()
    try:
        for key, limit, scope in (
            (ip_key, _MAX_STREAMS_PER_IP, "IP"),
            (session_key, _MAX_STREAMS_PER_SESSION, "session"),
        ):
            if await redis.type(key) not in (b"zset", "zset", b"none", "none"):
                # Counter left by the previous INCR/DECR scheme: discard it.
                await redis.delete(key)
            await redis.zremrangebyscore(key, "-inf", now)
            if int(await redis.zcard(key)) >= limit:
                raise AppError(
                    code="TOO_MANY_STREAMS",
                    message=f"Maximum concurrent event streams exceeded for this {scope}",
                    http_status=429,
                )
        conn_id = uuid4().hex
        keys = (ip_key, session_key)
        await _refresh_stream_slot(redis, keys, conn_id)
        return keys, conn_id
    except RedisError:
        return ("", ""), ""


async def _refresh_stream_slot(redis: Redis, keys: tuple[str, str], conn_id: str) -> None:
    if not conn_id:
        return
    expires_at = time.time() + _STREAM_TTL_SECONDS
    for key in keys:
        if not key:
            continue
        try:
            await redis.zadd(key, {conn_id: expires_at})
            await redis.expire(key, _STREAM_TTL_SECONDS)
        except Exception:
            pass


async def _release_stream_slot(redis: Redis, keys: tuple[str, str], conn_id: str) -> None:
    if not conn_id:
        return
    for key in keys:
        if not key:
            continue
        with contextlib.suppress(Exception):
            await redis.zrem(key, conn_id)


async def _end_auth_transaction(db: AsyncSession) -> None:
    """Commit the auth lookup before streaming.

    Authentication may refresh the session row (sliding expiry). A stream keeps its
    request-scoped DB session open for its whole life, so without this commit that
    transaction would sit idle holding the session row's lock and block the same
    user's other requests until the stream closed. Committing also returns the
    connection to the pool for the stream's duration.
    """
    await db.commit()


def _sse_headers() -> dict[str, str]:
    return {
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
    }


def _stream_events(
    *,
    request: Request,
    redis: Redis,
    slot_key: tuple[tuple[str, str], str],
    once: bool,
    last_event_id: str | None,
    is_visible: Callable[[dict[str, Any]], bool],
) -> StreamingResponse:
    async def event_gen() -> AsyncIterator[str]:
        pubsub: Any = None
        redis_ok = True
        try:
            pubsub = redis.pubsub()
            await pubsub.subscribe(EVENTS_CHANNEL)
        except RedisError:
            redis_ok = False
        seq = int(last_event_id) if (last_event_id and last_event_id.isdigit()) else 0
        last_hb = time.monotonic()
        try:
            status_str = "connected" if redis_ok else "degraded"
            yield f'event: heartbeat\ndata: {{"status":"{status_str}"}}\n\n'
            if once:
                return
            while True:
                if await request.is_disconnected():
                    break
                if redis_ok and pubsub is not None:
                    try:
                        msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                    except RedisError:
                        redis_ok = False
                        msg = None
                    if msg and msg.get("data"):
                        try:
                            payload: dict[str, Any] = json.loads(msg["data"])
                        except ValueError:
                            payload = {}
                        if payload and is_visible(payload):
                            seq += 1
                            ev_name = payload.get("event", "update")
                            yield f"id: {seq}\nevent: {ev_name}\ndata: {json.dumps(payload)}\n\n"
                        continue
                else:
                    await asyncio.sleep(1.0)
                await asyncio.sleep(0.1)
                now_mono = time.monotonic()
                if now_mono - last_hb >= _HEARTBEAT_SECONDS:
                    last_hb = now_mono
                    await _refresh_stream_slot(redis, *slot_key)
                    yield "event: heartbeat\ndata: {}\n\n"
        finally:
            if pubsub is not None:
                with contextlib.suppress(Exception):
                    await pubsub.unsubscribe(EVENTS_CHANNEL)
                with contextlib.suppress(Exception):
                    await pubsub.aclose()  # type: ignore[no-untyped-call]
            await _release_stream_slot(redis, *slot_key)

    return StreamingResponse(event_gen(), media_type="text/event-stream", headers=_sse_headers())


@router.get("/customer")
async def customer_events_stream(
    request: Request,
    once: bool = Query(default=False),
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    actor: CustomerActor = require_customer(),
    redis: Redis = Depends(get_redis),
    db: AsyncSession = Depends(get_session),
) -> StreamingResponse:
    await _end_auth_transaction(db)
    slot_key = await _acquire_stream_slot(request, redis, str(actor.session.id))
    customer_code = actor.customer.customer_code
    return _stream_events(
        request=request,
        redis=redis,
        slot_key=slot_key,
        once=once,
        last_event_id=last_event_id,
        is_visible=lambda payload: event_visible_to_customer(payload, customer_code),
    )


@router.get("/staff")
async def staff_events_stream(
    request: Request,
    once: bool = Query(default=False),
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    actor: PermissionActor = require_staff(),
    redis: Redis = Depends(get_redis),
    db: AsyncSession = Depends(get_session),
) -> StreamingResponse:
    await _end_auth_transaction(db)
    slot_key = await _acquire_stream_slot(request, redis, str(actor.session.id))
    return _stream_events(
        request=request,
        redis=redis,
        slot_key=slot_key,
        once=once,
        last_event_id=last_event_id,
        is_visible=lambda payload: event_visible_to_staff(
            payload,
            employee_id=actor.employee_id,
            role_code=actor.role_code,
            warehouse_code=actor.warehouse_code,
            permissions=actor.permissions,
        ),
    )
