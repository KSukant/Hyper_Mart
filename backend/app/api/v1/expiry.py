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
