from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_permission
from app.core.ids import next_business_code
from app.db.session import get_redis, get_session
from app.models.governance import AuditLog, Setting
from app.schemas.common import StrictRequestModel, ok_response
from app.services.pricing_engine import get_effective_settings, invalidate_settings_cache

router = APIRouter(prefix="/admin/settings", tags=["admin-settings"])


class SettingUpdateRequest(StrictRequestModel):
    value: dict[str, Any] | list[Any] | str | int | float | bool | None
    reason: str = Field(..., min_length=3, max_length=255)


@router.get("")
async def get_settings_endpoint(
    _actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response({"settings": await get_effective_settings(db, redis)})


@router.put("/{key}")
async def put_setting_endpoint(
    key: str,
    body: SettingUpdateRequest,
    actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    existing = await db.scalar(select(Setting).where(Setting.key == key))
    before = existing.value_json if existing else None

    await db.execute(
        pg_insert(Setting)
        .values(
            key=key,
            value_type=type(body.value).__name__,
            value_json=body.value,
            updated_by=actor.employee_id,
        )
        .on_conflict_do_update(
            index_elements=["key"],
            set_={
                "value_type": type(body.value).__name__,
                "value_json": body.value,
                "updated_by": actor.employee_id,
            },
        )
    )

    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="settings.updated",
            entity="setting",
            entity_code=key,
            before_state=json.dumps(before, default=str),
            after_state=json.dumps(body.value, default=str),
            reason=body.reason,
        )
    )
    await db.commit()
    await invalidate_settings_cache(redis)
    return ok_response({"key": key, "value": body.value})
