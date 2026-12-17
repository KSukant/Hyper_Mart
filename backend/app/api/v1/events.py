from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import StreamingResponse
from redis.asyncio import Redis

from app.auth.csrf import is_allowed_origin
from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_staff
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.rate_limit import get_client_ip
from app.db.session import get_redis
from app.services.realtime_bus import (
    EVENTS_CHANNEL,
    event_visible_to_customer,
    event_visible_to_staff,
)

router = APIRouter(prefix="/events", tags=["realtime"])

_MAX_STREAMS_PER_SESSION = 3
_MAX_STREAMS_PER_IP = 10
_HEARTBEAT_SECONDS = 25


async def _acquire_stream_slot(request: Request, redis: Redis, session_id: str) -> tuple[str, str]:
    settings = get_settings()
    if not is_allowed_origin(request, settings):
        raise AppError(
            code="ORIGIN_MISMATCH",
            message="SSE origin is not allowed",
            http_status=403,
        )
    ip = get_client_ip(request, settings)
    ip_key = f"hm:sse:ip:{ip}"
    ip_cnt = int(await redis.incr(ip_key))
    if ip_cnt == 1:
        await redis.expire(ip_key, 3600)
    if ip_cnt > _MAX_STREAMS_PER_IP:
        await redis.decr(ip_key)
        raise AppError(
            code="TOO_MANY_STREAMS",
            message="Maximum concurrent event streams exceeded for this IP",
            http_status=429,
        )

    key = f"hm:sse:conn:{session_id}"
    cnt = int(await redis.incr(key))
    if cnt == 1:
        await redis.expire(key, 3600)
    if cnt > _MAX_STREAMS_PER_SESSION:
        await redis.decr(key)
        await redis.decr(ip_key)
        raise AppError(
            code="TOO_MANY_STREAMS",
            message="Maximum concurrent event streams exceeded for this session",
            http_status=429,
        )
    return key, ip_key


async def _release_stream_slot(redis: Redis, keys: tuple[str, str]) -> None:
    for key in keys:
        try:
            val = int(await redis.decr(key))
            if val <= 0:
                await redis.delete(key)
        except Exception:
            pass


def _sse_headers() -> dict[str, str]:
    return {
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
    }


@router.get("/customer")
async def customer_events_stream(
    request: Request,
    once: bool = Query(default=False),
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    actor: CustomerActor = require_customer(),
    redis: Redis = Depends(get_redis),
) -> StreamingResponse:
    slot_key = await _acquire_stream_slot(request, redis, str(actor.session.id))
    customer_code = actor.customer.customer_code

    async def event_gen() -> AsyncIterator[str]:
        pubsub = redis.pubsub()
        await pubsub.subscribe(EVENTS_CHANNEL)
        seq = int(last_event_id) if (last_event_id and last_event_id.isdigit()) else 0
        try:
            yield 'event: heartbeat\ndata: {"status":"connected"}\n\n'
            if once:
                return
            while True:
                if await request.is_disconnected():
                    break
                msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                if msg and msg.get("data"):
                    try:
                        payload: dict[str, Any] = json.loads(msg["data"])
                    except ValueError:
                        payload = {}
                    if payload and event_visible_to_customer(payload, customer_code):
                        seq += 1
                        ev_name = payload.get("event", "update")
                        yield f"id: {seq}\nevent: {ev_name}\ndata: {json.dumps(payload)}\n\n"
                    continue
                await asyncio.sleep(0.1)
                # Periodic heartbeat
                if seq == 0 or int(asyncio.get_running_loop().time()) % _HEARTBEAT_SECONDS == 0:
                    yield "event: heartbeat\ndata: {}\n\n"
                    await asyncio.sleep(1.0)
        finally:
            await pubsub.unsubscribe(EVENTS_CHANNEL)
            await pubsub.aclose()  # type: ignore[no-untyped-call]
            await _release_stream_slot(redis, slot_key)

    return StreamingResponse(event_gen(), media_type="text/event-stream", headers=_sse_headers())


@router.get("/staff")
async def staff_events_stream(
    request: Request,
    once: bool = Query(default=False),
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    actor: PermissionActor = require_staff(),
    redis: Redis = Depends(get_redis),
) -> StreamingResponse:
    slot_key = await _acquire_stream_slot(request, redis, str(actor.session.id))

    async def event_gen() -> AsyncIterator[str]:
        pubsub = redis.pubsub()
        await pubsub.subscribe(EVENTS_CHANNEL)
        seq = int(last_event_id) if (last_event_id and last_event_id.isdigit()) else 0
        try:
            yield 'event: heartbeat\ndata: {"status":"connected"}\n\n'
            if once:
                return
            while True:
                if await request.is_disconnected():
                    break
                msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                if msg and msg.get("data"):
                    try:
                        payload: dict[str, Any] = json.loads(msg["data"])
                    except ValueError:
                        payload = {}
                    if payload and event_visible_to_staff(
                        payload,
                        employee_id=actor.employee_id,
                        role_code=actor.role_code,
                        warehouse_code=actor.warehouse_code,
                        permissions=actor.permissions,
                    ):
                        seq += 1
                        ev_name = payload.get("event", "update")
                        yield f"id: {seq}\nevent: {ev_name}\ndata: {json.dumps(payload)}\n\n"
                    continue
                await asyncio.sleep(0.1)
                if int(asyncio.get_running_loop().time()) % _HEARTBEAT_SECONDS == 0:
                    yield "event: heartbeat\ndata: {}\n\n"
                    await asyncio.sleep(1.0)
        finally:
            await pubsub.unsubscribe(EVENTS_CHANNEL)
            await pubsub.aclose()  # type: ignore[no-untyped-call]
            await _release_stream_slot(redis, slot_key)

    return StreamingResponse(event_gen(), media_type="text/event-stream", headers=_sse_headers())
