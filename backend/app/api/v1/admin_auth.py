from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import StaffActor, get_current_staff
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.schemas.auth import AdminStaffResetSecretRequest, AdminStaffUnlockRequest
from app.schemas.common import ok_response
from app.services.staff_auth import (
    admin_reset_staff_secret,
    admin_revoke_all_staff_sessions,
    admin_unlock_staff,
    list_staff_sessions,
)

router = APIRouter(prefix="/admin/staff", tags=["admin-auth"])


def _require_super_admin(actor: StaffActor = Depends(get_current_staff)) -> StaffActor:
    if actor.staff.role_code != "super_admin":
        raise AppError(
            code="FORBIDDEN",
            message="Super Admin role required",
            http_status=403,
        )
    return actor


@router.get("/{employee_id}/sessions")
async def get_staff_sessions(
    employee_id: str,
    _admin: StaffActor = Depends(_require_super_admin),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    sessions = await list_staff_sessions(db, target_employee_id=employee_id)
    return ok_response({"employeeId": employee_id.strip().upper(), "sessions": sessions})


@router.post("/{employee_id}/sessions/revoke-all")
async def revoke_all_staff_sessions_endpoint(
    employee_id: str,
    admin: StaffActor = Depends(_require_super_admin),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await admin_revoke_all_staff_sessions(
        db, redis, actor_staff=admin.staff, target_employee_id=employee_id
    )
    return ok_response(data)


@router.post("/{employee_id}/reset-secret")
async def reset_staff_secret_endpoint(
    employee_id: str,
    body: AdminStaffResetSecretRequest | None = None,
    admin: StaffActor = Depends(_require_super_admin),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    data = await admin_reset_staff_secret(
        db,
        redis,
        settings,
        actor_staff=admin.staff,
        target_employee_id=employee_id,
        new_secret=body.newSecret if body else None,
        reason=body.reason if body else None,
    )
    return ok_response(data)


@router.post("/{employee_id}/unlock")
async def unlock_staff_endpoint(
    employee_id: str,
    body: AdminStaffUnlockRequest | None = None,
    admin: StaffActor = Depends(_require_super_admin),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await admin_unlock_staff(
        db,
        redis,
        actor_staff=admin.staff,
        target_employee_id=employee_id,
        reason=body.reason if body else None,
    )
    return ok_response(data)
