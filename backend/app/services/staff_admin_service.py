"""Staff activation links: a new member sets their own PIN/password once, then uses the normal
first-login flow (authenticator setup). Admin Users list/create/role/deactivate live in
`admin_tools_service.py`."""

from __future__ import annotations

import hashlib
import secrets
from typing import Any

from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.tiers import get_role_tier
from app.core.errors import AppError
from app.core.security import hash_secret
from app.models.identity import Staff
from app.services.staff_auth import _emit_audit, validate_new_secret

ACTIVATION_TTL_SECONDS = 72 * 3600


def _key(token: str) -> str:
    return f"hm:staff:activate:{hashlib.sha256(token.encode()).hexdigest()}"


async def _target(db: AsyncSession, employee_id: str) -> Staff:
    staff = await db.scalar(select(Staff).where(Staff.employee_id == employee_id.strip().upper()))
    if staff is None:
        raise AppError("NOT_FOUND", "Staff account not found", http_status=404)
    return staff


async def new_activation(redis: Redis, staff: Staff) -> dict[str, Any]:
    token = secrets.token_urlsafe(32)
    await redis.set(_key(token), staff.employee_id, ex=ACTIVATION_TTL_SECONDS)
    return {
        "activationPath": f"/staff-activate?token={token}",
        "expiresInHours": ACTIVATION_TTL_SECONDS // 3600,
    }


async def reissue_activation(
    db: AsyncSession, redis: Redis, *, actor: Staff, employee_id: str
) -> dict[str, Any]:
    staff = await _target(db, employee_id)
    link = await new_activation(redis, staff)
    await _emit_audit(
        db,
        actor=actor,
        action="staff.activation_reissued",
        entity_type="staff",
        entity_id=staff.employee_id,
    )
    await db.commit()
    return {"employeeId": staff.employee_id, **link}


async def activate_staff(
    db: AsyncSession, redis: Redis, *, token: str, new_secret: str
) -> dict[str, Any]:
    emp = await redis.get(_key(token))
    if not emp:
        raise AppError("INVALID_TOKEN", "This activation link is invalid or expired", 400)
    employee_id = emp.decode() if isinstance(emp, bytes) else str(emp)
    staff = await _target(db, employee_id)
    if not staff.active:
        raise AppError("INVALID_TOKEN", "This activation link is invalid or expired", 400)
    tier = get_role_tier(staff.role_code)
    validate_new_secret(tier, staff.employee_id, new_secret)
    if tier == 3:
        staff.pin_hash = hash_secret(new_secret)
    else:
        staff.password_hash = hash_secret(new_secret)
    staff.must_change_secret = False
    staff.failed_attempts = 0
    await redis.delete(_key(token))
    await _emit_audit(
        db,
        actor=staff,
        action="staff.activated",
        entity_type="staff",
        entity_id=staff.employee_id,
    )
    await db.commit()
    return {"employeeId": staff.employee_id, "activated": True}
