from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_permission
from app.core.config import Settings, get_settings
from app.db.session import get_redis, get_session
from app.schemas.auth import AdminStaffResetSecretRequest, AdminStaffUnlockRequest
from app.schemas.common import ok_response
from app.services.staff_auth import (
    admin_reset_staff_secret,
    admin_reset_staff_totp,
    admin_revoke_all_staff_sessions,
    admin_unlock_staff,
    list_staff_sessions,
)

router = APIRouter(prefix="/admin/staff", tags=["admin-auth"])


@router.get("/{employee_id}/sessions")
async def get_staff_sessions(
    employee_id: str,
    _actor: PermissionActor = require_permission("staff.sessions.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    sessions = await list_staff_sessions(db, target_employee_id=employee_id)
    return ok_response({"employeeId": employee_id.strip().upper(), "sessions": sessions})


@router.post("/{employee_id}/sessions/revoke-all")
async def revoke_all_staff_sessions_endpoint(
    employee_id: str,
    actor: PermissionActor = require_permission("staff.sessions.manage"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await admin_revoke_all_staff_sessions(
        db, redis, actor_staff=actor.staff, target_employee_id=employee_id
    )
    return ok_response(data)


@router.post("/{employee_id}/reset-secret")
async def reset_staff_secret_endpoint(
    employee_id: str,
    body: AdminStaffResetSecretRequest | None = None,
    actor: PermissionActor = require_permission("staff.secret.reset"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    data = await admin_reset_staff_secret(
        db,
        redis,
        settings,
        actor_staff=actor.staff,
        target_employee_id=employee_id,
        new_secret=body.newSecret if body else None,
        reason=body.reason if body else None,
    )
    return ok_response(data)


@router.post("/{employee_id}/unlock")
async def unlock_staff_endpoint(
    employee_id: str,
    body: AdminStaffUnlockRequest | None = None,
    actor: PermissionActor = require_permission("staff.unlock"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await admin_unlock_staff(
        db,
        redis,
        actor_staff=actor.staff,
        target_employee_id=employee_id,
        reason=body.reason if body else None,
    )
    return ok_response(data)


@router.post("/{employee_id}/reset-totp")
async def reset_staff_totp_endpoint(
    employee_id: str,
    body: AdminStaffUnlockRequest | None = None,
    actor: PermissionActor = require_permission("staff.secret.reset"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await admin_reset_staff_totp(
        db,
        redis,
        actor_staff=actor.staff,
        target_employee_id=employee_id,
        reason=body.reason if body else None,
    )
    return ok_response(data)
