from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_any_permission, require_permission
from app.db.session import get_session
from app.schemas.common import ok_response
from app.services.delivery_service import (
    assign_delivery_partner,
    bulk_assign_delivery_partners,
    handover_order_packages,
    list_dispatch_queue,
)

router = APIRouter(prefix="/delivery", tags=["delivery"])


class AssignPartnerRequest(BaseModel):
    partnerCode: str = Field(..., min_length=2, max_length=32)


class BulkAssignItem(BaseModel):
    orderCode: str = Field(..., min_length=3, max_length=32)
    partnerCode: str = Field(..., min_length=2, max_length=32)


class BulkAssignRequest(BaseModel):
    assignments: list[BulkAssignItem] = Field(..., min_length=1, max_length=100)


class HandoverRequest(BaseModel):
    scannedPackageCodes: list[str] = Field(..., min_length=1, max_length=50)
    conditionNote: str | None = Field(default=None, max_length=500)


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
        warehouse_code=warehouseCode,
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
            {"orderCode": a.orderCode, "partnerCode": a.partnerCode}
            for a in body.assignments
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
