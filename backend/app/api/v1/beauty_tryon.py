"""Virtual Try-On API endpoints."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, public, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.beauty_tryon import (
    bulk_toggle_tryon,
    get_tryon_catalog,
    get_tryon_config,
    list_incomplete_tryon_skus,
)

router = APIRouter(tags=["beauty-tryon"])


class BulkTryOnToggleIn(StrictRequestModel):
    skuCodes: list[str] = Field(..., min_length=1, max_length=100)
    enabled: bool


@router.get("/beauty/try-on/config", dependencies=[public()])
async def public_tryon_config(db: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    return ok_response(await get_tryon_config(db))


@router.get("/beauty/try-on/catalog", dependencies=[public()])
async def public_tryon_catalog(
    area: str | None = Query(default=None),
    q: str | None = Query(default=None),
    family: str | None = Query(default=None),
    cursor: int = Query(default=0, ge=0),
    limit: int = Query(default=24, ge=1, le=60),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await get_tryon_catalog(db, area=area, q=q, family=family, cursor=cursor, limit=limit)
    )


@router.get("/admin/beauty/try-on/incomplete")
async def admin_tryon_incomplete(
    actor: Annotated[PermissionActor, require_permission("beauty.content.edit")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    return ok_response({"items": await list_incomplete_tryon_skus(db)})


@router.post("/admin/beauty/try-on/bulk-toggle")
async def admin_tryon_bulk_toggle(
    body: BulkTryOnToggleIn,
    actor: Annotated[PermissionActor, require_permission("beauty.content.edit")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    count = await bulk_toggle_tryon(
        db,
        sku_codes=body.skuCodes,
        enabled=body.enabled,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    return ok_response({"updated": count})
