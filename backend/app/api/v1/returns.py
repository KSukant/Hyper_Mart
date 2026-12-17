from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import (
    PermissionActor,
    require_any_permission,
    require_customer,
    require_permission,
)
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.returns_service import (
    assign_return_pickup,
    cancel_customer_return,
    create_return_request,
    decide_return_request,
    get_order_return_eligibility,
    get_return_detail,
    handover_return_to_warehouse,
    inspect_return,
    list_customer_returns,
    list_partner_return_pickups,
    list_staff_returns,
    record_return_pickup,
)

router = APIRouter(tags=["returns"])


class ReturnLineInput(StrictRequestModel):
    lineCode: str = Field(..., min_length=2, max_length=48)
    qty: int = Field(..., ge=1)
    serialNumber: str | None = Field(default=None, max_length=64)


class CreateReturnRequest(StrictRequestModel):
    orderCode: str = Field(..., min_length=3, max_length=32)
    items: list[ReturnLineInput] = Field(..., min_length=1, max_length=50)
    reason: str = Field(..., min_length=2, max_length=200)
    notes: str | None = Field(default=None, max_length=500)
    evidenceObjectKey: str | None = Field(default=None, max_length=500)


class DecideReturnRequest(StrictRequestModel):
    decision: str = Field(..., pattern=r"^(approve|reject)$")
    reason: str | None = Field(default=None, max_length=500)


class AssignPickupRequest(StrictRequestModel):
    partnerCode: str = Field(..., min_length=2, max_length=32)


class RecordPickupRequest(StrictRequestModel):
    outcome: str = Field(..., pattern=r"^(collected|failed)$")
    note: str | None = Field(default=None, max_length=500)


class InspectLineInput(StrictRequestModel):
    lineCode: str = Field(..., min_length=2, max_length=48)
    condition: str = Field(..., pattern=r"^(good|damaged|rejected)$")
    sealed: bool = True
    tagsIntact: bool = True
    serialNumber: str | None = Field(default=None, max_length=64)
    note: str | None = Field(default=None, max_length=500)


class InspectReturnRequest(StrictRequestModel):
    items: list[InspectLineInput] = Field(..., min_length=1, max_length=50)
    note: str | None = Field(default=None, max_length=500)


@router.get("/orders/{order_code}/return-eligibility")
async def return_eligibility_route(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await get_order_return_eligibility(
        db, order_code=order_code, customer_id=actor.customer.id
    )
    return ok_response(data)


@router.post("/returns", status_code=201)
async def create_return_route(
    body: CreateReturnRequest,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await create_return_request(
        db,
        customer_id=actor.customer.id,
        customer_code=actor.customer.customer_code,
        order_code=body.orderCode,
        items=[i.model_dump() for i in body.items],
        reason=body.reason,
        notes=body.notes,
        evidence_object_key=body.evidenceObjectKey,
    )
    return ok_response(data)


@router.get("/returns/my")
async def my_returns_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await list_customer_returns(db, customer_id=actor.customer.id)
    return ok_response(data)


@router.get("/returns/my/{return_code}")
async def my_return_detail_route(
    return_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await get_return_detail(db, return_code=return_code, customer_id=actor.customer.id)
    return ok_response(data)


@router.post("/returns/my/{return_code}/cancel")
async def cancel_my_return_route(
    return_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await cancel_customer_return(
        db,
        return_code=return_code,
        customer_id=actor.customer.id,
        customer_code=actor.customer.customer_code,
    )
    return ok_response(data)


@router.get("/returns")
async def staff_list_returns_route(
    actor: Annotated[
        PermissionActor,
        require_any_permission(["return.approve", "return.inspect", "delivery.assign"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
) -> dict[str, object]:
    del actor
    data = await list_staff_returns(db, status_filter=status)
    return ok_response(data)


@router.get("/returns/pickup/my")
async def partner_pickups_route(
    actor: Annotated[PermissionActor, require_permission("return.pickup")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await list_partner_return_pickups(db, actor=actor)
    return ok_response(data)


@router.get("/returns/{return_code}")
async def staff_return_detail_route(
    return_code: str,
    actor: Annotated[
        PermissionActor,
        require_any_permission(["return.approve", "return.inspect", "delivery.assign"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await get_return_detail(db, return_code=return_code)
    return ok_response(data)


@router.post("/returns/{return_code}/decide")
async def decide_return_route(
    return_code: str,
    body: DecideReturnRequest,
    actor: Annotated[PermissionActor, require_permission("return.approve")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await decide_return_request(
        db, return_code=return_code, decision=body.decision, reason=body.reason, actor=actor
    )
    return ok_response(data)


@router.post("/returns/{return_code}/assign-pickup")
async def assign_pickup_route(
    return_code: str,
    body: AssignPickupRequest,
    actor: Annotated[
        PermissionActor, require_any_permission(["delivery.assign", "return.approve"])
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await assign_return_pickup(
        db, return_code=return_code, partner_code=body.partnerCode, actor=actor
    )
    return ok_response(data)


@router.post("/returns/{return_code}/pickup")
async def record_pickup_route(
    return_code: str,
    body: RecordPickupRequest,
    actor: Annotated[PermissionActor, require_permission("return.pickup")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await record_return_pickup(
        db, return_code=return_code, outcome=body.outcome, note=body.note, actor=actor
    )
    return ok_response(data)


@router.post("/returns/{return_code}/handover-warehouse")
async def handover_return_route(
    return_code: str,
    actor: Annotated[PermissionActor, require_any_permission(["return.pickup", "return.inspect"])],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await handover_return_to_warehouse(db, return_code=return_code, actor=actor)
    return ok_response(data)


@router.post("/returns/{return_code}/inspect")
async def inspect_return_route(
    return_code: str,
    body: InspectReturnRequest,
    actor: Annotated[PermissionActor, require_permission("return.inspect")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await inspect_return(
        db,
        return_code=return_code,
        inspected_items=[i.model_dump() for i in body.items],
        note=body.note,
        actor=actor,
    )
    return ok_response(data)
