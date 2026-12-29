from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query, Response
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_permission
from app.core.errors import AppError
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.readiness_service import (
    complete_package_with_checklist,
    generate_my_pick_list_pdf,
    get_fulfilment_board,
    get_late_packs_report,
    get_package_checklist,
    list_bays,
    list_dispatch_bays_admin,
    list_packing_checklists,
    list_zone_travel_times,
    override_package_bay,
    update_package_checklist,
    update_packing_checklist,
    upsert_dispatch_bays_admin,
    upsert_zone_travel_times,
)

router = APIRouter(tags=["warehouse-readiness"])


class ChecklistUpdateIn(StrictRequestModel):
    checkedKeys: list[str] = Field(default_factory=list)


class BayOverrideIn(StrictRequestModel):
    bayCode: str = Field(..., min_length=1, max_length=16)
    reason: str = Field(..., min_length=2, max_length=300)


class ChecklistTemplateIn(StrictRequestModel):
    profile: str = Field(..., min_length=2, max_length=32)
    items: list[dict[str, Any]] = Field(default_factory=list)
    active: bool = True


class DispatchBaysIn(StrictRequestModel):
    bays: list[dict[str, Any]] = Field(default_factory=list)


class ZoneTravelTimesIn(StrictRequestModel):
    zones: list[dict[str, Any]] = Field(default_factory=list)


@router.get("/fulfilment/board")
async def fulfilment_board_endpoint(
    view: str = Query(default="pick", pattern="^(pick|pack)$"),
    vehicle: str | None = Query(default=None),
    area: str | None = Query(default=None),
    slotCode: str | None = Query(default=None),
    actor: PermissionActor = require_permission("fulfilment.board.view"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    wh = None if actor.scope == "all" else (actor.warehouse_code or "wh-cbe-01")
    data = await get_fulfilment_board(
        db,
        view=view,
        warehouse_code=wh,
        vehicle=vehicle,
        area=area,
        slot_code=slotCode,
    )
    return ok_response(data)


@router.get("/fulfilment/packages/{package_id}/checklist")
async def get_package_checklist_endpoint(
    package_id: str,
    _actor: PermissionActor = require_permission("fulfilment.board.view"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await get_package_checklist(db, package_id)
    return ok_response(data)


@router.post("/fulfilment/packages/{package_id}/checklist")
async def update_package_checklist_endpoint(
    package_id: str,
    body: ChecklistUpdateIn,
    _actor: PermissionActor = require_permission("fulfilment.checklist.complete"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await update_package_checklist(
        db, package_ref=package_id, checked_keys=body.checkedKeys
    )
    await db.commit()
    return ok_response(data)


@router.post("/fulfilment/packages/{package_id}/complete")
async def complete_package_checklist_endpoint(
    package_id: str,
    actor: PermissionActor = require_permission("fulfilment.checklist.complete"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await complete_package_with_checklist(
        db, package_ref=package_id, actor_id=actor.employee_id, actor_role=actor.role_code
    )
    await db.commit()
    return ok_response(data)


@router.get("/fulfilment/my-pick-list.pdf")
async def my_pick_list_pdf_endpoint(
    actor: PermissionActor = require_permission("fulfilment.picklist.print"),
    db: AsyncSession = Depends(get_session),
) -> Response:
    pdf_bytes = await generate_my_pick_list_pdf(db, staff_id=actor.employee_id)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": 'inline; filename="my-pick-list.pdf"'},
    )


@router.get("/fulfilment/bays")
async def list_bays_endpoint(
    _actor: PermissionActor = require_permission("fulfilment.board.view"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"bays": await list_bays(db)})


@router.post("/fulfilment/packages/{package_id}/bay")
async def override_bay_endpoint(
    package_id: str,
    body: BayOverrideIn,
    actor: PermissionActor = require_permission("warehouse.config.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await override_package_bay(
        db,
        package_ref=package_id,
        bay_code=body.bayCode,
        reason=body.reason,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.get("/warehouse/reports/late-packs")
async def late_packs_report_endpoint(
    date: str | None = Query(default=None),
    _actor: PermissionActor = require_permission("warehouse.reports.view"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    try:
        data = await get_late_packs_report(db, date_str=date)
    except ValueError as exc:
        raise AppError(
            "VALIDATION_ERROR", "Invalid date format (YYYY-MM-DD)", http_status=422
        ) from exc
    return ok_response(data)


@router.get("/admin/packing-checklists")
async def admin_list_checklists_endpoint(
    _actor: PermissionActor = require_permission("warehouse.config.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"templates": await list_packing_checklists(db)})


@router.put("/admin/packing-checklists")
async def admin_update_checklist_endpoint(
    body: ChecklistTemplateIn,
    actor: PermissionActor = require_permission("warehouse.config.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await update_packing_checklist(
        db,
        profile=body.profile,
        items=body.items,
        active=body.active,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.get("/admin/dispatch-bays")
async def admin_list_bays_endpoint(
    _actor: PermissionActor = require_permission("warehouse.config.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"bays": await list_dispatch_bays_admin(db)})


@router.put("/admin/dispatch-bays")
async def admin_update_bays_endpoint(
    body: DispatchBaysIn,
    actor: PermissionActor = require_permission("warehouse.config.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    bays = await upsert_dispatch_bays_admin(
        db, bays=body.bays, actor_id=actor.employee_id, actor_role=actor.role_code
    )
    await db.commit()
    return ok_response({"bays": bays})


@router.get("/admin/zone-travel-times")
async def admin_list_travel_times_endpoint(
    _actor: PermissionActor = require_permission("warehouse.config.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"zones": await list_zone_travel_times(db)})


@router.put("/admin/zone-travel-times")
async def admin_update_travel_times_endpoint(
    body: ZoneTravelTimesIn,
    actor: PermissionActor = require_permission("warehouse.config.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    zones = await upsert_zone_travel_times(
        db, zones=body.zones, actor_id=actor.employee_id, actor_role=actor.role_code
    )
    await db.commit()
    return ok_response({"zones": zones})
