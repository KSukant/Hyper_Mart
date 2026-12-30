"""Expiry, disposal tasks, and batch override routes."""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.expiry_service import (
    complete_disposal_task,
    get_expiry_summary,
    list_disposal_tasks,
    override_pick_batch,
)

router = APIRouter(tags=["expiry"])


class DisposalDoneIn(StrictRequestModel):
    disposedQty: int = Field(..., ge=1)
    reason: str = Field(..., min_length=2, max_length=500)
    photoKey: str | None = Field(default=None, max_length=300)


class BatchOverrideIn(StrictRequestModel):
    batchNo: str = Field(..., min_length=1, max_length=64)
    reason: str = Field(..., min_length=2, max_length=500)


@router.get("/inventory/expiry-summary")
async def api_expiry_summary(
    actor: Annotated[PermissionActor, require_permission("inventory.expiry.view")],
    warehouseCode: str = Query(default="wh-cbe-01"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    return ok_response(await get_expiry_summary(db, warehouse_code=warehouseCode))


@router.get("/inventory/disposal-tasks")
async def api_list_disposal_tasks(
    actor: Annotated[PermissionActor, require_permission("inventory.disposal.manage")],
    status: str | None = Query(default=None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    return ok_response({"tasks": await list_disposal_tasks(db, status=status)})


@router.post("/inventory/disposal-tasks/{task_id}/done")
async def api_complete_disposal_task(
    task_id: UUID,
    body: DisposalDoneIn,
    actor: Annotated[PermissionActor, require_permission("inventory.disposal.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await complete_disposal_task(
            db,
            task_id=task_id,
            disposed_qty=body.disposedQty,
            reason=body.reason,
            photo_key=body.photoKey,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.post("/fulfilment/picks/{pick_line_id}/batch-override")
async def api_override_pick_batch(
    pick_line_id: UUID,
    body: BatchOverrideIn,
    actor: Annotated[PermissionActor, require_permission("fulfilment.batch.override")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await override_pick_batch(
            db,
            pick_line_id=pick_line_id,
            batch_no=body.batchNo,
            reason=body.reason,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


class DeliveryFeeUpdateIn(StrictRequestModel):
    freeOrderPaise: int = Field(..., ge=0)
    tiers: list[dict[str, Any]] = Field(..., min_length=1)


@router.get("/admin/delivery-fee")
async def api_get_delivery_fee(
    actor: Annotated[PermissionActor, require_permission("delivery.fee.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    from sqlalchemy import select

    from app.models.governance import Setting
    from app.services.distance_service import DEFAULT_FEE_TIERS, DEFAULT_FREE_ORDER_PAISE

    free_row = await db.scalar(select(Setting).where(Setting.key == "deliveryFee.freeOrderPaise"))
    tiers_row = await db.scalar(select(Setting).where(Setting.key == "deliveryFee.tiers"))
    return ok_response(
        {
            "freeOrderPaise": int(free_row.value_json)
            if free_row and isinstance(free_row.value_json, (int, float))
            else DEFAULT_FREE_ORDER_PAISE,
            "tiers": tiers_row.value_json
            if tiers_row and isinstance(tiers_row.value_json, list)
            else DEFAULT_FEE_TIERS,
        }
    )


@router.put("/admin/delivery-fee")
async def api_put_delivery_fee(
    body: DeliveryFeeUpdateIn,
    actor: Annotated[PermissionActor, require_permission("delivery.fee.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    from sqlalchemy import select

    from app.models.governance import Setting

    for k, vt, v in (
        ("deliveryFee.freeOrderPaise", "int", body.freeOrderPaise),
        ("deliveryFee.tiers", "json", body.tiers),
    ):
        row = await db.scalar(select(Setting).where(Setting.key == k))
        if row is None:
            db.add(Setting(key=k, value_type=vt, value_json=v))
        else:
            row.value_json = v
    await db.commit()
    return ok_response({"freeOrderPaise": body.freeOrderPaise, "tiers": body.tiers})


@router.post("/admin/addresses/recompute-distances")
async def api_recompute_distances(
    actor: Annotated[PermissionActor, require_permission("addresses.distance.recompute")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    from app.services.distance_service import recompute_estimated_distances_in_session

    updated = await recompute_estimated_distances_in_session(db)
    await db.commit()
    return ok_response({"updated": updated})
