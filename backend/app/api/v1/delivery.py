from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_any_permission, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.delivery_service import (
    accept_partner_delivery,
    assign_delivery_partner,
    bulk_assign_delivery_partners,
    complete_partner_delivery,
    disposition_failed_delivery,
    fail_partner_delivery,
    get_partner_delivery,
    handover_order_packages,
    list_dispatch_queue,
    list_partner_deliveries,
    receive_rto_order,
    start_partner_delivery,
    unlock_delivery_code,
)
from app.services.serviceability import require_single_warehouse

router = APIRouter(prefix="/delivery", tags=["delivery"])


class AssignPartnerRequest(StrictRequestModel):
    partnerCode: str = Field(..., min_length=2, max_length=32)


class BulkAssignItem(StrictRequestModel):
    orderCode: str = Field(..., min_length=3, max_length=32)
    partnerCode: str = Field(..., min_length=2, max_length=32)


class BulkAssignRequest(StrictRequestModel):
    assignments: list[BulkAssignItem] = Field(..., min_length=1, max_length=100)


class HandoverRequest(StrictRequestModel):
    scannedPackageCodes: list[str] = Field(..., min_length=1, max_length=50)
    conditionNote: str | None = Field(default=None, max_length=500)


class CompleteDeliveryRequest(StrictRequestModel):
    deliveryCode: str = Field(..., min_length=4, max_length=4, pattern=r"^\d{4}$")
    codCollectedPaise: int | None = Field(default=None, ge=0)
    codMode: str | None = Field(default=None, pattern=r"^(cash|upi)$")
    photoObjectKey: str | None = Field(default=None, max_length=500)
    note: str | None = Field(default=None, max_length=500)


class UnlockCodeRequest(StrictRequestModel):
    reason: str = Field(..., min_length=3, max_length=500)


class FailDeliveryRequest(StrictRequestModel):
    reason: str = Field(..., min_length=2, max_length=200)
    note: str | None = Field(default=None, max_length=500)


class DispositionRequest(StrictRequestModel):
    action: str = Field(..., pattern=r"^(reattempt|rto)$")
    note: str | None = Field(default=None, max_length=500)
    partnerCode: str | None = Field(default=None, min_length=2, max_length=32)


class RtoDamagedItem(StrictRequestModel):
    skuCode: str = Field(..., min_length=2, max_length=64)
    qty: int = Field(..., ge=1)


class RtoReceiveRequest(StrictRequestModel):
    scannedPackageCodes: list[str] = Field(..., min_length=1, max_length=50)
    damagedItems: list[RtoDamagedItem] = Field(default_factory=list)
    note: str | None = Field(default=None, max_length=500)


@router.get("/dispatch-queue")
async def get_dispatch_queue(
    actor: Annotated[
        PermissionActor,
        require_any_permission(["delivery.assign", "dispatch.handover"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
    slotCode: str | None = Query(default=None),
    area: str | None = Query(default=None),
    pincode: str | None = Query(default=None),
    warehouseCode: str | None = Query(default=None),
) -> dict[str, object]:
    data = await list_dispatch_queue(
        db,
        actor=actor,
        status=status,
        slot_code=slotCode,
        area=area,
        pincode=pincode,
        warehouse_code=require_single_warehouse(warehouseCode, allow_none=True),
    )
    return ok_response(data)


@router.post("/orders/{order_code}/assign")
async def assign_partner_route(
    order_code: str,
    body: AssignPartnerRequest,
    actor: Annotated[PermissionActor, require_permission("delivery.assign")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await assign_delivery_partner(
        db, order_code=order_code, partner_code=body.partnerCode, actor=actor
    )
    return ok_response(data)


@router.post("/assign/bulk")
async def bulk_assign_route(
    body: BulkAssignRequest,
    actor: Annotated[PermissionActor, require_permission("delivery.assign")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await bulk_assign_delivery_partners(
        db,
        assignments=[
            {"orderCode": a.orderCode, "partnerCode": a.partnerCode} for a in body.assignments
        ],
        actor=actor,
    )
    return ok_response(data)


@router.post("/orders/{order_code}/handover")
async def handover_route(
    order_code: str,
    body: HandoverRequest,
    actor: Annotated[PermissionActor, require_permission("dispatch.handover")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await handover_order_packages(
        db,
        order_code=order_code,
        scanned_package_codes=body.scannedPackageCodes,
        condition_note=body.conditionNote,
        actor=actor,
    )
    return ok_response(data)


@router.get("/my")
async def get_my_deliveries(
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
) -> dict[str, object]:
    data = await list_partner_deliveries(db, actor=actor, status=status)
    return ok_response(data)


@router.get("/{assignment_code}")
async def get_delivery_detail(
    assignment_code: str,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await get_partner_delivery(db, assignment_code=assignment_code, actor=actor)
    return ok_response(data)


@router.post("/{assignment_code}/accept")
async def accept_delivery_route(
    assignment_code: str,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await accept_partner_delivery(db, assignment_code=assignment_code, actor=actor)
    return ok_response(data)


@router.post("/{assignment_code}/start")
async def start_delivery_route(
    assignment_code: str,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await start_partner_delivery(db, assignment_code=assignment_code, actor=actor)
    return ok_response(data)


@router.post("/{assignment_code}/complete")
async def complete_delivery_route(
    assignment_code: str,
    body: CompleteDeliveryRequest,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await complete_partner_delivery(
        db,
        assignment_code=assignment_code,
        delivery_code=body.deliveryCode,
        cod_collected_paise=body.codCollectedPaise,
        cod_mode=body.codMode,
        photo_object_key=body.photoObjectKey,
        note=body.note,
        actor=actor,
    )
    return ok_response(data)


@router.post("/{assignment_code}/unlock-code")
async def unlock_code_route(
    assignment_code: str,
    body: UnlockCodeRequest,
    actor: Annotated[PermissionActor, require_permission("delivery.fail_disposition")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await unlock_delivery_code(
        db, assignment_code=assignment_code, reason=body.reason, actor=actor
    )
    return ok_response(data)


@router.post("/{assignment_code}/fail")
async def fail_delivery_route(
    assignment_code: str,
    body: FailDeliveryRequest,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await fail_partner_delivery(
        db,
        assignment_code=assignment_code,
        reason=body.reason,
        note=body.note,
        actor=actor,
    )
    return ok_response(data)


@router.post("/orders/{order_code}/disposition")
async def disposition_route(
    order_code: str,
    body: DispositionRequest,
    actor: Annotated[PermissionActor, require_permission("delivery.fail_disposition")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await disposition_failed_delivery(
        db,
        order_code=order_code,
        action=body.action,
        note=body.note,
        partner_code=body.partnerCode,
        actor=actor,
    )
    return ok_response(data)


@router.post("/orders/{order_code}/rto-receive")
async def rto_receive_route(
    order_code: str,
    body: RtoReceiveRequest,
    actor: Annotated[PermissionActor, require_permission("dispatch.handover")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await receive_rto_order(
        db,
        order_code=order_code,
        scanned_package_codes=body.scannedPackageCodes,
        damaged_items=[{"skuCode": d.skuCode, "qty": d.qty} for d in body.damagedItems],
        note=body.note,
        actor=actor,
    )
    return ok_response(data)
