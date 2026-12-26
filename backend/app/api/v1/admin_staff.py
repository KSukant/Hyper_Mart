"""Admin Users routes (staff list, invite, role change, deactivate) and public activation."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, public, require_permission
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services import staff_admin_service as svc

router = APIRouter(tags=["admin-staff"])

Manage = Annotated[PermissionActor, require_permission("staff.manage")]


class CreateStaffIn(StrictRequestModel):
    name: str = Field(..., min_length=2, max_length=160)
    roleCode: str = Field(..., max_length=64)
    warehouseCode: str | None = Field(default=None, max_length=32)
    vehicleType: str | None = Field(default=None, pattern=r"^(bike|van)$")


class RoleIn(StrictRequestModel):
    roleCode: str = Field(..., max_length=64)
    reason: str = Field(..., min_length=3, max_length=255)


class ReasonIn(StrictRequestModel):
    reason: str = Field(..., min_length=3, max_length=255)


class ActivateIn(StrictRequestModel):
    token: str = Field(..., min_length=20, max_length=200)
    newSecret: str = Field(..., min_length=6, max_length=128)


@router.post("/admin/staff/{employee_id}/activation-link")
async def reissue_route(
    employee_id: str,
    actor: Manage,
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    return ok_response(
        await svc.reissue_activation(db, redis, actor=actor.staff, employee_id=employee_id)
    )


@router.post("/staff/activate")
async def activate_route(
    body: ActivateIn,
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    _: None = public(),
) -> dict[str, Any]:
    return ok_response(
        await svc.activate_staff(db, redis, token=body.token, new_secret=body.newSecret)
    )
