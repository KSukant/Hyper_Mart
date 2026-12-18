from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import Response
from redis.asyncio import Redis
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.tiers import get_staff_timeouts
from app.core.config import Settings
from app.core.security import generate_session_id, hmac_sha256
from app.models.identity import Session

CUSTOMER_COOKIE_NAME = "hm_cust_sid"
STAFF_COOKIE_NAME = "hm_staff_sid"
CSRF_COOKIE_NAME = "hm_csrf"
SESSION_CACHE_PREFIX = "hm:sess:"
_SESSION_CACHE_PREFIX = SESSION_CACHE_PREFIX

SubjectType = Literal["customer", "staff"]


@dataclass(slots=True)
class ActiveSession:
    id: UUID
    token_hash: str
    subject_type: SubjectType
    subject_id: UUID
    role_code: str | None
    tier: int | None
    totp_verified: bool
    last_seen_at: datetime
    idle_expires_at: datetime
    expires_at: datetime

    def to_cache_json(self) -> str:
        return json.dumps(
            {
                "id": str(self.id),
                "token_hash": self.token_hash,
                "subject_type": self.subject_type,
                "subject_id": str(self.subject_id),
                "role_code": self.role_code,
                "tier": self.tier,
                "totp_verified": self.totp_verified,
                "last_seen_at": self.last_seen_at.isoformat(),
                "idle_expires_at": self.idle_expires_at.isoformat(),
                "expires_at": self.expires_at.isoformat(),
            }
        )

    @classmethod
    def from_cache_json(cls, raw: str) -> ActiveSession:
        data = json.loads(raw)
        return cls(
            id=UUID(data["id"]),
            token_hash=data["token_hash"],
            subject_type=data["subject_type"],
            subject_id=UUID(data["subject_id"]),
            role_code=data["role_code"],
            tier=data["tier"],
            totp_verified=bool(data["totp_verified"]),
            last_seen_at=datetime.fromisoformat(data["last_seen_at"]),
            idle_expires_at=datetime.fromisoformat(data["idle_expires_at"]),
            expires_at=datetime.fromisoformat(data["expires_at"]),
        )


def _session_timeouts(
    subject_type: SubjectType,
    tier: int | None,
    settings: Settings,
) -> tuple[int, int]:
    if subject_type == "customer":
        return settings.CUSTOMER_SESSION_IDLE_SECONDS, settings.CUSTOMER_SESSION_ABS_SECONDS
    return get_staff_timeouts(tier or 3, settings)


def _cookie_name(subject_type: SubjectType) -> str:
    return CUSTOMER_COOKIE_NAME if subject_type == "customer" else STAFF_COOKIE_NAME


def set_session_cookie(
    response: Response,
    subject_type: SubjectType,
    raw_sid: str,
    max_age: int,
    settings: Settings,
) -> None:
    secure = settings.APP_ENV in ("staging", "production")
    response.set_cookie(
        key=_cookie_name(subject_type),
        value=raw_sid,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        secure=secure,
        path="/",
    )


def clear_session_cookie(
    response: Response,
    subject_type: SubjectType,
    settings: Settings,
) -> None:
    secure = settings.APP_ENV in ("staging", "production")
    response.delete_cookie(
        key=_cookie_name(subject_type),
        httponly=True,
        samesite="lax",
        secure=secure,
        path="/",
    )


async def _cache_session(redis: Redis, active: ActiveSession) -> None:
    now = datetime.now(UTC)
    effective_end = min(active.idle_expires_at, active.expires_at)
    ttl = max(1, int((effective_end - now).total_seconds()))
    await redis.set(f"{_SESSION_CACHE_PREFIX}{active.token_hash}", active.to_cache_json(), ex=ttl)


async def create_session(
    db: AsyncSession,
    redis: Redis,
    *,
    subject_type: SubjectType,
    subject_id: UUID,
    role_code: str | None,
    tier: int | None,
    totp_verified: bool,
    ip_address: str | None,
    user_agent: str | None,
    settings: Settings,
) -> tuple[str, ActiveSession]:
    now = datetime.now(UTC)
    idle_sec, abs_sec = _session_timeouts(subject_type, tier, settings)
    idle_expires_at = now + timedelta(seconds=idle_sec)
    expires_at = now + timedelta(seconds=abs_sec)

    raw_sid = generate_session_id()
    token_hash = hmac_sha256(raw_sid, settings.SESSION_SECRET)
    ip_hash = hmac_sha256(ip_address, settings.SESSION_SECRET) if ip_address else None

    row = Session(
        token_hash=token_hash,
        subject_type=subject_type,
        subject_id=subject_id,
        role_code=role_code,
        tier=tier,
        totp_verified=totp_verified,
        ip_hash=ip_hash,
        user_agent=user_agent[:512] if user_agent else None,
        last_seen_at=now,
        idle_expires_at=idle_expires_at,
        expires_at=expires_at,
    )
    db.add(row)
    await db.flush()

    active = ActiveSession(
        id=row.id,
        token_hash=token_hash,
        subject_type=subject_type,
        subject_id=subject_id,
        role_code=role_code,
        tier=tier,
        totp_verified=totp_verified,
        last_seen_at=now,
        idle_expires_at=idle_expires_at,
        expires_at=expires_at,
    )
    await _cache_session(redis, active)
    return raw_sid, active


async def load_session(
    db: AsyncSession,
    redis: Redis,
    raw_sid: str,
    settings: Settings,
) -> ActiveSession | None:
    if not raw_sid:
        return None
    token_hash = hmac_sha256(raw_sid, settings.SESSION_SECRET)
    cache_key = f"{_SESSION_CACHE_PREFIX}{token_hash}"
    now = datetime.now(UTC)

    cached = await redis.get(cache_key)
    active: ActiveSession | None = None
    if cached:
        try:
            active = ActiveSession.from_cache_json(cached)
        except Exception:
            active = None

    if active is None:
        row = await db.scalar(select(Session).where(Session.token_hash == token_hash))
        if row is None or row.revoked_at is not None:
            await redis.delete(cache_key)
            return None
        subj: SubjectType = "customer" if row.subject_type == "customer" else "staff"
        active = ActiveSession(
            id=row.id,
            token_hash=row.token_hash,
            subject_type=subj,
            subject_id=row.subject_id,
            role_code=row.role_code,
            tier=row.tier,
            totp_verified=row.totp_verified,
            last_seen_at=row.last_seen_at,
            idle_expires_at=row.idle_expires_at,
            expires_at=row.expires_at,
        )

    if now >= active.expires_at or now >= active.idle_expires_at:
        await redis.delete(cache_key)
        return None

    # Sliding idle expiry updated at most once per minute
    if (now - active.last_seen_at).total_seconds() >= settings.SESSION_SLIDING_REFRESH_SECONDS:
        idle_sec, _ = _session_timeouts(active.subject_type, active.tier, settings)
        new_idle = min(active.expires_at, now + timedelta(seconds=idle_sec))
        await db.execute(
            update(Session)
            .where(Session.id == active.id, Session.revoked_at.is_(None))
            .values(last_seen_at=now, idle_expires_at=new_idle)
        )
        await db.flush()
        active.last_seen_at = now
        active.idle_expires_at = new_idle
        await _cache_session(redis, active)
    elif cached is None:
        await _cache_session(redis, active)

    return active


async def rotate_session(
    db: AsyncSession,
    redis: Redis,
    old_session: ActiveSession,
    *,
    totp_verified: bool,
    ip_address: str | None,
    user_agent: str | None,
    settings: Settings,
) -> tuple[str, ActiveSession]:
    now = datetime.now(UTC)
    await db.execute(
        update(Session)
        .where(Session.id == old_session.id, Session.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    await db.flush()
    await redis.delete(f"{_SESSION_CACHE_PREFIX}{old_session.token_hash}")

    return await create_session(
        db,
        redis,
        subject_type=old_session.subject_type,
        subject_id=old_session.subject_id,
        role_code=old_session.role_code,
        tier=old_session.tier,
        totp_verified=totp_verified,
        ip_address=ip_address,
        user_agent=user_agent,
        settings=settings,
    )


async def revoke_session_by_id(
    db: AsyncSession,
    redis: Redis,
    session_id: UUID,
    token_hash: str,
) -> None:
    now = datetime.now(UTC)
    await db.execute(
        update(Session)
        .where(Session.id == session_id, Session.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    await db.flush()
    await redis.delete(f"{_SESSION_CACHE_PREFIX}{token_hash}")


async def revoke_session_by_raw_id(
    db: AsyncSession,
    redis: Redis,
    raw_sid: str,
    settings: Settings,
) -> None:
    if not raw_sid:
        return
    token_hash = hmac_sha256(raw_sid, settings.SESSION_SECRET)
    now = datetime.now(UTC)
    await db.execute(
        update(Session)
        .where(Session.token_hash == token_hash, Session.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    await db.flush()
    await redis.delete(f"{_SESSION_CACHE_PREFIX}{token_hash}")


async def revoke_all_subject_sessions(
    db: AsyncSession,
    redis: Redis,
    subject_type: SubjectType,
    subject_id: UUID,
    *,
    except_session_id: UUID | None = None,
) -> int:
    stmt = select(Session).where(
        Session.subject_type == subject_type,
        Session.subject_id == subject_id,
        Session.revoked_at.is_(None),
    )
    if except_session_id is not None:
        stmt = stmt.where(Session.id != except_session_id)

    rows = (await db.scalars(stmt)).all()
    if not rows:
        return 0

    now = datetime.now(UTC)
    ids = [r.id for r in rows]
    await db.execute(update(Session).where(Session.id.in_(ids)).values(revoked_at=now))
    await db.flush()

    keys = [f"{_SESSION_CACHE_PREFIX}{r.token_hash}" for r in rows]
    if keys:
        await redis.delete(*keys)
    return len(rows)
