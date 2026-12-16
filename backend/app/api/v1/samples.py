from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_permission
from app.core.config import Settings, get_settings
from app.db.session import get_session
from app.schemas.common import ok_response
from app.services.samples_service import (
    load_sample_orders,
    remove_sample_orders,
    reset_all_activity,
    verify_sample_consistency,
)

router = APIRouter(prefix="/admin/samples", tags=["admin-samples"])


@router.post("/load")
async def load_samples_route(
    actor: Annotated[PermissionActor, require_permission("samples.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, object]:
    data = await load_sample_orders(db, actor=actor, settings=settings)
    return ok_response(data)


@router.post("/remove")
async def remove_samples_route(
    actor: Annotated[PermissionActor, require_permission("samples.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, object]:
    data = await remove_sample_orders(db, actor=actor, settings=settings)
    return ok_response(data)


@router.post("/reset-activity")
async def reset_activity_route(
    actor: Annotated[PermissionActor, require_permission("activity.reset")],
    db: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, object]:
    data = await reset_all_activity(
        db,
        keep_session_id=str(actor.session.id),
        actor=actor,
        settings=settings,
    )
    return ok_response(data)


@router.post("/reset-and-load")
async def reset_and_load_route(
    actor: Annotated[PermissionActor, require_permission("activity.reset")],
    _perm2: Annotated[PermissionActor, require_permission("samples.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, object]:
    del _perm2
    await reset_all_activity(
        db,
        keep_session_id=str(actor.session.id),
        actor=actor,
        settings=settings,
    )
    data = await load_sample_orders(db, actor=actor, settings=settings)
    return ok_response(data)


@router.get("/verify")
async def verify_samples_route(
    actor: Annotated[PermissionActor, require_permission("samples.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await verify_sample_consistency(db)
    return ok_response(data)
