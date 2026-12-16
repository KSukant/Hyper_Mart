from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_permission
from app.db.session import get_session
from app.schemas.common import ok_response
from app.services.serviceability import admin_bulk_update_pincodes, admin_update_warehouse

router = APIRouter(prefix="/admin/locations", tags=["admin-locations"])


class WarehouseUpdateRequest(BaseModel):
    active: bool | None = None
    sameDayCutoff: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    docks: int | None = Field(default=None, ge=1)
    totalAisles: int | None = Field(default=None, ge=1)
    reason: str = Field(..., min_length=3, max_length=255)


class PincodeBulkItem(BaseModel):
    pincode: str = Field(..., min_length=4, max_length=12)
    serviceable: bool | None = None
    codEligible: bool | None = None
    codBlockedReason: str | None = None


class PincodeBulkUpdateRequest(BaseModel):
    updates: list[PincodeBulkItem] = Field(..., min_length=1)
    reason: str = Field(..., min_length=3, max_length=255)


@router.patch("/warehouses/{code}")
async def update_warehouse_endpoint(
    code: str,
    body: WarehouseUpdateRequest,
    actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await admin_update_warehouse(
        db,
        actor=actor,
        code=code,
        active=body.active,
        same_day_cutoff=body.sameDayCutoff,
        docks=body.docks,
        total_aisles=body.totalAisles,
        reason=body.reason,
    )
    return ok_response(data)


@router.post("/pincodes/bulk-update")
async def bulk_update_pincodes_endpoint(
    body: PincodeBulkUpdateRequest,
    actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await admin_bulk_update_pincodes(
        db,
        actor=actor,
        updates=[u.model_dump() for u in body.updates],
        reason=body.reason,
    )
    return ok_response(data)
