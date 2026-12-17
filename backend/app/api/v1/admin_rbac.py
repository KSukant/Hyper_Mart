from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permission_matrix import Scope
from app.auth.permissions import PermissionActor, require_permission
from app.core.config import Settings, get_settings
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.rbac_admin import (
    delete_staff_override,
    get_role_grants,
    get_staff_effective_permissions,
    list_permissions_grouped,
    list_roles_summary,
    list_staff_overrides,
    update_role_grants,
    upsert_staff_override,
)

router = APIRouter(prefix="/admin", tags=["admin-rbac"])


class RoleGrantItem(StrictRequestModel):
    permission: str = Field(..., min_length=3, max_length=80)
    scope: Scope = "all"


class UpdateRoleGrantsRequest(StrictRequestModel):
    grants: list[RoleGrantItem]
    reason: str = Field(..., min_length=3, max_length=255)


class UpsertOverrideRequest(StrictRequestModel):
    permission: str = Field(..., min_length=3, max_length=80)
    allow: bool = True
    scope: Scope = "all"
    reason: str = Field(..., min_length=3, max_length=255)
    expiresAt: datetime | None = None


@router.get("/rbac/permissions")
async def get_rbac_permissions(
    _actor: PermissionActor = require_permission("rbac.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    grouped = await list_permissions_grouped(db)
    return ok_response({"modules": grouped})


@router.get("/rbac/roles")
async def get_rbac_roles(
    _actor: PermissionActor = require_permission("rbac.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    roles = await list_roles_summary(db)
    return ok_response({"roles": roles})


@router.get("/rbac/roles/{role_code}")
async def get_rbac_role_detail(
    role_code: str,
    _actor: PermissionActor = require_permission("rbac.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await get_role_grants(db, role_code)
    return ok_response(data)


@router.put("/rbac/roles/{role_code}/grants")
async def put_rbac_role_grants(
    role_code: str,
    body: UpdateRoleGrantsRequest,
    actor: PermissionActor = require_permission("rbac.manage"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await update_role_grants(
        db,
        redis,
        actor=actor,
        role_code=role_code,
        grants_list=[(g.permission, g.scope) for g in body.grants],
        reason=body.reason,
    )
    return ok_response(data)


@router.get("/staff/{employee_id}/permission-overrides")
async def get_staff_overrides_endpoint(
    employee_id: str,
    _actor: PermissionActor = require_permission("rbac.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    items = await list_staff_overrides(db, employee_id)
    return ok_response({"employeeId": employee_id.strip().upper(), "overrides": items})


@router.post("/staff/{employee_id}/permission-overrides")
async def post_staff_override_endpoint(
    employee_id: str,
    body: UpsertOverrideRequest,
    actor: PermissionActor = require_permission("rbac.manage"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await upsert_staff_override(
        db,
        redis,
        actor=actor,
        employee_id=employee_id,
        permission_code=body.permission,
        allow=body.allow,
        scope=body.scope,
        reason=body.reason,
        expires_at=body.expiresAt,
    )
    return ok_response(data)


@router.delete("/staff/{employee_id}/permission-overrides/{permission_code}")
async def delete_staff_override_endpoint(
    employee_id: str,
    permission_code: str,
    reason: str = Query(default="Removed by admin", min_length=3, max_length=255),
    actor: PermissionActor = require_permission("rbac.manage"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await delete_staff_override(
        db,
        redis,
        actor=actor,
        employee_id=employee_id,
        permission_code=permission_code,
        reason=reason,
    )
    return ok_response(data)


@router.get("/staff/{employee_id}/effective-permissions")
async def get_staff_effective_permissions_endpoint(
    employee_id: str,
    _actor: PermissionActor = require_permission("rbac.manage"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    data = await get_staff_effective_permissions(db, redis, settings, employee_id=employee_id)
    return ok_response(data)
