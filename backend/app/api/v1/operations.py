from __future__ import annotations

from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import (
    PermissionActor,
    assert_warehouse_scope,
    require_any_permission,
    require_permission,
)
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.operations_service import (
    add_order_internal_note,
    bulk_release_orders,
    get_operations_order_detail,
    hold_order,
    list_operations_orders,
    reassign_order_slot,
    release_order_to_warehouse,
    staff_cancel_order,
    unhold_order,
)

router = APIRouter(prefix="/operations/orders", tags=["operations"])


class HoldRequest(StrictRequestModel):
    reason: str = Field(..., min_length=3, max_length=300)


class UnholdRequest(StrictRequestModel):
    note: str | None = Field(default=None, max_length=300)


class ReleaseRequest(StrictRequestModel):
    warehouseCode: str | None = Field(default=None, max_length=32)
    note: str | None = Field(default=None, max_length=300)


class BulkReleaseRequest(StrictRequestModel):
    orderCodes: list[str] = Field(..., min_length=1, max_length=100)


class StaffCancelRequest(StrictRequestModel):
    reason: str = Field(..., min_length=3, max_length=300)


class SlotReassignRequest(StrictRequestModel):
    slotDate: date
    slotCode: str = Field(..., min_length=2, max_length=16)


class InternalNoteRequest(StrictRequestModel):
    note: str = Field(..., min_length=2, max_length=500)


# Operations and Admin see every order; the warehouse manager sees orders of their own warehouse
# (customer details stay masked for all of them).
_ORDER_VIEW_PERMS = [
    "order.release",
    "order.hold",
    "audit.view",
    "task.pick.assign",
    "dispatch.handover",
]


@router.get("")
async def ops_list_orders(
    actor: Annotated[PermissionActor, require_any_permission(_ORDER_VIEW_PERMS)],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
    slotDate: date | None = Query(default=None),
    paymentMethod: str | None = Query(default=None),
    paymentStatus: str | None = Query(default=None),
    warehouseCode: str | None = Query(default=None),
    domain: str | None = Query(default=None),
    q: str | None = Query(default=None),
    releaseEligible: bool = Query(default=False),
    page: int = Query(default=1, ge=1),
    size: int = Query(default=20, ge=1, le=100),
) -> dict[str, Any]:
    if actor.scope == "own_warehouse" and actor.role_code != "super_admin":
        warehouseCode = actor.warehouse_code or "-"
    data = await list_operations_orders(
        db,
        status_filter=status,
        slot_date=slotDate,
        payment_method=paymentMethod,
        payment_status=paymentStatus,
        warehouse_code=warehouseCode,
        domain=domain,
        q=q,
        release_eligible=releaseEligible,
        page=page,
        size=size,
    )
    return ok_response(data)


@router.post("/bulk-release")
async def ops_bulk_release(
    body: BulkReleaseRequest,
    actor: Annotated[PermissionActor, require_permission("order.release")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await bulk_release_orders(
        db,
        order_codes=body.orderCodes,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.get("/{order_code}")
async def ops_get_order(
    order_code: str,
    actor: Annotated[PermissionActor, require_any_permission(_ORDER_VIEW_PERMS)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await get_operations_order_detail(db, order_code=order_code)
    assert_warehouse_scope(actor, data.get("warehouseCode"))
    return ok_response(data)


@router.post("/{order_code}/hold")
async def ops_hold_order(
    order_code: str,
    body: HoldRequest,
    actor: Annotated[PermissionActor, require_permission("order.hold")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await hold_order(
        db,
        order_code=order_code,
        reason=body.reason,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.post("/{order_code}/unhold")
async def ops_unhold_order(
    order_code: str,
    body: UnholdRequest,
    actor: Annotated[PermissionActor, require_permission("order.hold")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await unhold_order(
        db,
        order_code=order_code,
        note=body.note,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.post("/{order_code}/release")
async def ops_release_order(
    order_code: str,
    body: ReleaseRequest,
    actor: Annotated[PermissionActor, require_permission("order.release")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await release_order_to_warehouse(
        db,
        order_code=order_code,
        warehouse_code=body.warehouseCode,
        note=body.note,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.post("/{order_code}/cancel")
async def ops_cancel_order(
    order_code: str,
    body: StaffCancelRequest,
    actor: Annotated[
        PermissionActor,
        require_any_permission(["order.cancel.pre_pack", "order.cancel.post_pack"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await staff_cancel_order(
        db,
        order_code=order_code,
        reason=body.reason,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        allow_pre_pack="order.cancel.pre_pack" in actor.permissions,
        allow_post_pack="order.cancel.post_pack" in actor.permissions,
    )
    await db.commit()
    return ok_response(data)


@router.patch("/{order_code}/slot")
async def ops_reassign_slot(
    order_code: str,
    body: SlotReassignRequest,
    actor: Annotated[PermissionActor, require_permission("order.hold")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await reassign_order_slot(
        db,
        order_code=order_code,
        new_slot_date=body.slotDate,
        new_slot_code=body.slotCode,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.post("/{order_code}/notes")
async def ops_add_note(
    order_code: str,
    body: InternalNoteRequest,
    actor: Annotated[
        PermissionActor,
        require_any_permission(["order.release", "order.hold"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await add_order_internal_note(
        db,
        order_code=order_code,
        note=body.note,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)
