from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import (
    PermissionActor,
    require_any_permission,
    require_customer,
    require_staff,
)
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.notification_service import (
    get_customer_preferences,
    get_outbox_monitor,
    list_customer_notifications,
    list_staff_notifications,
    mark_customer_notifications_read,
    mark_staff_notifications_read,
    retry_dead_outbox_row,
)

router = APIRouter(tags=["notifications"])


class PreferencesUpdateRequest(StrictRequestModel):
    marketingEnabled: bool | None = None
    remindersEnabled: bool | None = None
    emailEnabled: bool | None = None
    language: str | None = Field(default=None, pattern="^(en|ta)$")


@router.get("/notifications/my")
async def get_my_notifications(
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await list_customer_notifications(
        db, customer_code=actor.customer.customer_code, limit=limit, offset=offset
    )
    return ok_response(data)


@router.get("/notifications/my/unread-count")
async def get_my_unread_count(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await list_customer_notifications(
        db, customer_code=actor.customer.customer_code, limit=1, offset=0
    )
    return ok_response({"unreadCount": data["unreadCount"]})


@router.post("/notifications/my/{notification_code}/read")
async def mark_my_notification_read(
    notification_code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await mark_customer_notifications_read(
        db, customer_code=actor.customer.customer_code, notification_code=notification_code
    )
    return ok_response(data)


@router.post("/notifications/my/read-all")
async def mark_all_my_notifications_read(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await mark_customer_notifications_read(db, customer_code=actor.customer.customer_code)
    return ok_response(data)


@router.get("/notifications/my/preferences")
async def get_my_preferences(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    pref = await get_customer_preferences(db, actor.customer.id)
    await db.commit()
    return ok_response(
        {
            "marketingEnabled": pref.marketing_enabled,
            "remindersEnabled": pref.reminders_enabled,
            "emailEnabled": pref.email_enabled,
            "language": pref.language,
            "transactionalEnabled": True,
        }
    )


@router.patch("/notifications/my/preferences")
async def update_my_preferences(
    body: PreferencesUpdateRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    pref = await get_customer_preferences(db, actor.customer.id)
    if body.marketingEnabled is not None:
        pref.marketing_enabled = body.marketingEnabled
    if body.remindersEnabled is not None:
        pref.reminders_enabled = body.remindersEnabled
    if body.emailEnabled is not None:
        pref.email_enabled = body.emailEnabled
    if body.language is not None:
        pref.language = body.language
    await db.commit()
    return ok_response(
        {
            "marketingEnabled": pref.marketing_enabled,
            "remindersEnabled": pref.reminders_enabled,
            "emailEnabled": pref.email_enabled,
            "language": pref.language,
            "transactionalEnabled": True,
        }
    )


@router.get("/notifications/staff")
async def get_staff_notifications(
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    actor: PermissionActor = require_staff(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await list_staff_notifications(db, actor=actor, limit=limit, offset=offset)
    return ok_response(data)


@router.get("/notifications/staff/unread-count")
async def get_staff_unread_count(
    actor: PermissionActor = require_staff(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await list_staff_notifications(db, actor=actor, limit=1, offset=0)
    return ok_response({"unreadCount": data["unreadCount"]})


@router.post("/notifications/staff/{notification_code}/read")
async def mark_staff_notification_read(
    notification_code: str,
    actor: PermissionActor = require_staff(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await mark_staff_notifications_read(db, actor=actor, notification_code=notification_code)
    return ok_response(data)


@router.post("/notifications/staff/read-all")
async def mark_all_staff_notifications_read(
    actor: PermissionActor = require_staff(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await mark_staff_notifications_read(db, actor=actor)
    return ok_response(data)


@router.get("/admin/notifications/outbox")
async def admin_outbox_monitor(
    _: PermissionActor = require_any_permission(["audit.view", "settings.edit"]),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await get_outbox_monitor(db)
    return ok_response(data)


@router.post("/admin/notifications/outbox/{outbox_id}/retry")
async def admin_outbox_retry(
    outbox_id: UUID,
    _: PermissionActor = require_any_permission(["audit.view", "settings.edit"]),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await retry_dead_outbox_row(db, outbox_id=outbox_id)
    return ok_response(data)
