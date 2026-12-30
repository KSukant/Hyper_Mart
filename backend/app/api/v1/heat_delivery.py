"""Heat-Safe Delivery API routes."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import (
    PermissionActor,
    public,
    require_customer,
    require_permission,
)
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.heat_delivery_service import (
    get_active_consent_text,
    get_heat_board,
    get_heat_status,
    mark_package_heat_pouch,
    open_heat_box,
    record_door_refusal,
    record_left_at_door,
    return_to_warehouse_heat,
    set_heat_override,
    set_order_drop_preference,
    update_consent_text,
)

router = APIRouter(tags=["heat-delivery"])


class DropPreferenceIn(StrictRequestModel):
    dropPreference: str = Field(..., pattern="^(hand_to_me|leave_at_door|call_me)$")
    dropSpot: str | None = Field(default=None, max_length=300)
    consentAccepted: bool = False


class HeatPouchIn(StrictRequestModel):
    applied: bool = True


class LeftAtDoorIn(StrictRequestModel):
    dropSpot: str = Field(..., min_length=2, max_length=300)
    photoKey: str | None = Field(default=None, max_length=300)
    note: str | None = Field(default=None, max_length=500)


class DoorRefusalIn(StrictRequestModel):
    reason: str = Field(..., min_length=2, max_length=500)
    photoKey: str | None = Field(default=None, max_length=300)
    resolution: str = Field(default="pending", pattern="^(pending|redeliver|refund_requested)$")


class ReturnToWarehouseIn(StrictRequestModel):
    reason: str = Field(..., min_length=2, max_length=500)


class HeatOverrideIn(StrictRequestModel):
    weatherDate: date | None = None
    hotDay: bool | None = None
    reason: str = Field(..., min_length=2, max_length=500)


class ConsentTextIn(StrictRequestModel):
    title: str = Field(..., min_length=2, max_length=160)
    bodyText: str = Field(..., min_length=10, max_length=4000)


@router.get("/delivery/heat-status", dependencies=[public()])
async def public_heat_status(
    target_date: date | None = None,
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await get_heat_status(db, target_date=target_date))


@router.get("/delivery/consent-texts/{key}", dependencies=[public()])
async def public_consent_text(
    key: str,
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await get_active_consent_text(db, key=key))


@router.post("/me/orders/{code}/drop-preference")
async def me_set_drop_preference(
    code: str,
    body: DropPreferenceIn,
    request: Request,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    ip = request.client.host if request.client else "unknown"
    return ok_response(
        await set_order_drop_preference(
            db,
            order_code=code,
            customer_id=actor.customer.id,
            drop_preference=body.dropPreference,
            drop_spot=body.dropSpot,
            consent_accepted=body.consentAccepted,
            ip_addr=ip,
        )
    )


@router.post("/fulfilment/packages/{pkg_id}/heat-pouch")
async def packer_heat_pouch(
    pkg_id: str,
    body: HeatPouchIn,
    actor: Annotated[PermissionActor, require_permission("fulfilment.checklist.complete")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await mark_package_heat_pouch(
            db,
            package_ref=pkg_id,
            applied=body.applied,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.post("/delivery/orders/{code}/heat-box-open")
async def rider_open_heat_box(
    code: str,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await open_heat_box(db, order_code=code, actor_id=actor.employee_id))


@router.post("/delivery/orders/{code}/left-at-door")
async def rider_left_at_door(
    code: str,
    body: LeftAtDoorIn,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await record_left_at_door(
            db,
            order_code=code,
            drop_spot=body.dropSpot,
            photo_key=body.photoKey,
            note=body.note,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.post("/delivery/orders/{code}/door-refusal")
async def rider_door_refusal(
    code: str,
    body: DoorRefusalIn,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await record_door_refusal(
            db,
            order_code=code,
            reason=body.reason,
            photo_key=body.photoKey,
            resolution=body.resolution,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.post("/delivery/orders/{code}/return-to-warehouse")
async def rider_return_to_warehouse(
    code: str,
    body: ReturnToWarehouseIn,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await return_to_warehouse_heat(
            db,
            order_code=code,
            reason=body.reason,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.get("/ops/heat-board")
async def ops_heat_board(
    actor: Annotated[PermissionActor, require_permission("heat.board.view")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    return ok_response(await get_heat_board(db))


@router.put("/admin/heat/override")
async def admin_heat_override(
    body: HeatOverrideIn,
    actor: Annotated[PermissionActor, require_permission("heat.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await set_heat_override(
            db,
            weather_date=body.weatherDate,
            hot_day=body.hotDay,
            reason=body.reason,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.put("/admin/consent-texts/{key}")
async def admin_update_consent_text(
    key: str,
    body: ConsentTextIn,
    actor: Annotated[PermissionActor, require_permission("consent.texts.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await update_consent_text(
            db,
            key=key,
            title=body.title,
            body_text=body.bodyText,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )
