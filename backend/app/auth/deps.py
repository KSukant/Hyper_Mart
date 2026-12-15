from __future__ import annotations

from dataclasses import dataclass

from fastapi import Depends, Request
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.sessions import (
    CUSTOMER_COOKIE_NAME,
    STAFF_COOKIE_NAME,
    ActiveSession,
    load_session,
    revoke_session_by_id,
)
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.models.identity import Customer, Staff


@dataclass(slots=True)
class CustomerActor:
    session: ActiveSession
    customer: Customer


@dataclass(slots=True)
class StaffActor:
    session: ActiveSession
    staff: Staff


AuthActor = CustomerActor | StaffActor


async def _load_customer_actor(
    request: Request,
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
) -> CustomerActor | None:
    raw_sid = request.cookies.get(CUSTOMER_COOKIE_NAME)
    if not raw_sid:
        return None
    active = await load_session(db, redis, raw_sid, settings)
    if active is None or active.subject_type != "customer":
        return None
    customer = await db.scalar(select(Customer).where(Customer.id == active.subject_id))
    if customer is None or customer.blocked:
        await revoke_session_by_id(db, redis, active.id, active.token_hash)
        return None
    return CustomerActor(session=active, customer=customer)


async def _load_staff_actor(
    request: Request,
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
) -> StaffActor | None:
    raw_sid = request.cookies.get(STAFF_COOKIE_NAME)
    if not raw_sid:
        return None
    active = await load_session(db, redis, raw_sid, settings)
    if active is None or active.subject_type != "staff":
        return None
    staff = await db.scalar(select(Staff).where(Staff.id == active.subject_id))
    if staff is None or not staff.active:
        await revoke_session_by_id(db, redis, active.id, active.token_hash)
        return None
    return StaffActor(session=active, staff=staff)


async def get_current_customer_optional(
    request: Request,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> CustomerActor | None:
    return await _load_customer_actor(request, db, redis, settings)


async def get_current_customer(
    actor: CustomerActor | None = Depends(get_current_customer_optional),
) -> CustomerActor:
    if actor is None:
        raise AppError(
            code="UNAUTHENTICATED",
            message="Customer authentication required",
            http_status=401,
        )
    return actor


async def get_current_staff_pending_ok(
    request: Request,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> StaffActor:
    actor = await _load_staff_actor(request, db, redis, settings)
    if actor is None:
        raise AppError(
            code="UNAUTHENTICATED",
            message="Staff authentication required",
            http_status=401,
        )
    return actor


async def get_current_staff(
    actor: StaffActor = Depends(get_current_staff_pending_ok),
) -> StaffActor:
    if actor.session.tier == 1 and not actor.session.totp_verified:
        raise AppError(
            code="TOTP_REQUIRED",
            message="Two-factor verification is required for this role",
            http_status=403,
        )
    if actor.staff.must_change_secret:
        raise AppError(
            code="SECRET_CHANGE_REQUIRED",
            message="You must change your password or PIN before continuing",
            http_status=403,
        )
    return actor


async def get_current_staff_optional(
    request: Request,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> StaffActor | None:
    actor = await _load_staff_actor(request, db, redis, settings)
    if actor is None:
        return None
    if actor.session.tier == 1 and not actor.session.totp_verified:
        return None
    if actor.staff.must_change_secret:
        return None
    return actor


async def get_current_actor_optional(
    request: Request,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> AuthActor | None:
    staff_actor = await _load_staff_actor(request, db, redis, settings)
    if staff_actor is not None:
        return staff_actor
    return await _load_customer_actor(request, db, redis, settings)


async def get_current_actor(
    actor: AuthActor | None = Depends(get_current_actor_optional),
) -> AuthActor:
    if actor is None:
        raise AppError(
            code="UNAUTHENTICATED",
            message="Authentication required",
            http_status=401,
        )
    return actor
