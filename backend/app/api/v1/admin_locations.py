from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_permission
from app.db.session import get_session
from app.models.locations import DeliveryHoliday, DeliverySlot, Pincode, Warehouse
from app.schemas.common import StrictRequestModel, ok_response
from app.services.serviceability import (
    admin_add_holiday,
    admin_bulk_update_pincodes,
    admin_remove_holiday,
    admin_update_warehouse,
    admin_upsert_slot,
    require_single_warehouse,
)

router = APIRouter(prefix="/admin/locations", tags=["admin-locations"])


class WarehouseUpdateRequest(StrictRequestModel):
    active: bool | None = None
    sameDayCutoff: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    docks: int | None = Field(default=None, ge=1)
    totalAisles: int | None = Field(default=None, ge=1)
    reason: str = Field(..., min_length=3, max_length=255)


class PincodeBulkItem(StrictRequestModel):
    pincode: str = Field(..., min_length=4, max_length=12)
    serviceable: bool | None = None
    codEligible: bool | None = None
    codBlockedReason: str | None = None


class PincodeBulkUpdateRequest(StrictRequestModel):
    updates: list[PincodeBulkItem] = Field(..., min_length=1)
    reason: str = Field(..., min_length=3, max_length=255)


class SlotUpsertRequest(StrictRequestModel):
    slotCode: str = Field(..., min_length=2, max_length=16)
    label: str = Field(..., min_length=2, max_length=64)
    fromTime: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    toTime: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    sameDayAllowed: bool = True
    allowedHandling: list[str] = Field(default_factory=lambda: ["standard"])
    capacityPerWarehouse: int = Field(default=200, ge=0)
    active: bool = True
    reason: str = Field(..., min_length=3, max_length=255)


class HolidayCreateRequest(StrictRequestModel):
    holidayDate: date
    warehouseCode: str | None = None
    reason: str = Field(..., min_length=2, max_length=255)


@router.get("/pincodes")
async def list_admin_pincodes(
    serviceable: bool | None = Query(default=None),
    codEligible: bool | None = Query(default=None),
    _actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    stmt = select(Pincode).order_by(Pincode.pincode)
    if serviceable is not None:
        stmt = stmt.where(Pincode.serviceable.is_(serviceable))
    if codEligible is not None:
        stmt = stmt.where(Pincode.cod_eligible.is_(codEligible))
    rows = (await db.scalars(stmt)).all()
    return ok_response(
        {
            "pincodes": [
                {
                    "pincode": p.pincode,
                    "area": p.area,
                    "cityCode": p.city_code,
                    "warehouseCode": p.warehouse_code,
                    "serviceable": p.serviceable,
                    "distanceBand": p.distance_band,
                    "sameDayFresh": p.same_day_fresh,
                    "codEligible": p.cod_eligible,
                    "codBlockedReason": p.cod_blocked_reason,
                }
                for p in rows
            ]
        }
    )


@router.get("/warehouses")
async def list_admin_warehouses(
    _actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    rows = (await db.scalars(select(Warehouse).order_by(Warehouse.code))).all()
    return ok_response(
        {
            "warehouses": [
                {
                    "code": w.code,
                    "name": w.name,
                    "cityCode": w.city_code,
                    "cityLabel": w.city_label,
                    "sameDayCutoff": w.same_day_cutoff.strftime("%H:%M"),
                    "docks": w.docks,
                    "totalAisles": w.total_aisles,
                    "active": w.active,
                }
                for w in rows
            ]
        }
    )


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


@router.get("/slots")
async def list_admin_slots(
    _actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    rows = (await db.scalars(select(DeliverySlot).order_by(DeliverySlot.from_time))).all()
    return ok_response(
        {
            "slots": [
                {
                    "slotCode": s.slot_code,
                    "label": s.label,
                    "from": s.from_time.strftime("%H:%M"),
                    "to": s.to_time.strftime("%H:%M"),
                    "sameDayAllowed": s.same_day_allowed,
                    "allowedHandling": s.allowed_handling,
                    "capacityPerWarehouse": s.capacity_per_warehouse,
                    "active": s.active,
                }
                for s in rows
            ]
        }
    )


@router.post("/slots", status_code=201)
async def create_admin_slot(
    body: SlotUpsertRequest,
    actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await admin_upsert_slot(
            db,
            actor=actor,
            slot_code=body.slotCode,
            label=body.label,
            from_time=body.fromTime,
            to_time=body.toTime,
            same_day_allowed=body.sameDayAllowed,
            allowed_handling=body.allowedHandling,
            capacity_per_warehouse=body.capacityPerWarehouse,
            active=body.active,
            reason=body.reason,
        )
    )


@router.put("/slots/{slot_code}")
async def update_admin_slot(
    slot_code: str,
    body: SlotUpsertRequest,
    actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await admin_upsert_slot(
            db,
            actor=actor,
            slot_code=slot_code,
            label=body.label,
            from_time=body.fromTime,
            to_time=body.toTime,
            same_day_allowed=body.sameDayAllowed,
            allowed_handling=body.allowedHandling,
            capacity_per_warehouse=body.capacityPerWarehouse,
            active=body.active,
            reason=body.reason,
        )
    )


@router.get("/holidays")
async def list_admin_holidays(
    _actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    rows = (await db.scalars(select(DeliveryHoliday).order_by(DeliveryHoliday.holiday_date))).all()
    return ok_response(
        {
            "holidays": [
                {
                    "holidayDate": h.holiday_date.isoformat(),
                    "warehouseCode": h.warehouse_code,
                    "reason": h.reason,
                }
                for h in rows
            ]
        }
    )


@router.post("/holidays", status_code=201)
async def add_admin_holiday(
    body: HolidayCreateRequest,
    actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await admin_add_holiday(
            db,
            actor=actor,
            holiday_date=body.holidayDate,
            warehouse_code=require_single_warehouse(body.warehouseCode, allow_none=True),
            reason=body.reason,
        )
    )


@router.delete("/holidays/{holiday_date}")
async def delete_admin_holiday(
    holiday_date: date,
    warehouseCode: str | None = Query(default=None),
    actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await admin_remove_holiday(
            db,
            actor=actor,
            holiday_date=holiday_date,
            warehouse_code=require_single_warehouse(warehouseCode, allow_none=True),
        )
    )
