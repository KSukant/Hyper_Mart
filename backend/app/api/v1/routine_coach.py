"""Routine Coach API routes."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.routine_coach_service import (
    get_routine_preview,
    list_intro_plans,
    list_routine_rules,
    save_intro_plans,
    save_routine_rules,
    submit_skin_checkin,
    update_routine_item_coach,
)

router = APIRouter(tags=["routine-coach"])


class RoutineItemCoachPatchIn(StrictRequestModel):
    startedOn: date | None = None
    planActive: bool | None = None
    planDays: list[str] | None = None
    nightReminder: bool | None = None
    moveTo: str | None = Field(default=None, pattern="^(am|pm)$")


class SkinCheckinIn(StrictRequestModel):
    feeling: str = Field(..., pattern="^(great|mild_tingle|irritated)$")
    note: str | None = Field(default=None, max_length=500)


class RoutineRulesPutIn(StrictRequestModel):
    rules: list[dict[str, Any]]


class IntroPlansPutIn(StrictRequestModel):
    plans: list[dict[str, Any]]


@router.get("/me/routine/preview")
async def me_routine_preview(
    actor: Annotated[CustomerActor, require_customer()],
    candidateSlug: str | None = Query(default=None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await get_routine_preview(
            db, customer_id=actor.customer.id, candidate_slug=candidateSlug
        )
    )


@router.patch("/me/routine/items/{item_id}")
async def me_patch_routine_item(
    item_id: str,
    body: RoutineItemCoachPatchIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await update_routine_item_coach(
            db,
            customer_id=actor.customer.id,
            item_id=item_id,
            started_on=body.startedOn,
            plan_active=body.planActive,
            plan_days=body.planDays,
            night_reminder=body.nightReminder,
            move_to=body.moveTo,
        )
    )


@router.post("/me/routine/items/{item_id}/checkin")
async def me_submit_checkin(
    item_id: str,
    body: SkinCheckinIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await submit_skin_checkin(
            db,
            customer_id=actor.customer.id,
            item_id=item_id,
            feeling=body.feeling,
            note=body.note,
        )
    )


@router.get("/admin/beauty/routine-rules")
async def admin_get_routine_rules(
    actor: Annotated[PermissionActor, require_permission("beauty.content.edit")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    return ok_response({"rules": await list_routine_rules(db)})


@router.put("/admin/beauty/routine-rules")
async def admin_put_routine_rules(
    body: RoutineRulesPutIn,
    actor: Annotated[PermissionActor, require_permission("beauty.content.edit")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        {
            "rules": await save_routine_rules(
                db, rules=body.rules, actor_id=actor.employee_id, actor_role=actor.role_code
            )
        }
    )


@router.get("/admin/beauty/intro-plans")
async def admin_get_intro_plans(
    actor: Annotated[PermissionActor, require_permission("beauty.content.edit")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    return ok_response({"plans": await list_intro_plans(db)})


@router.put("/admin/beauty/intro-plans")
async def admin_put_intro_plans(
    body: IntroPlansPutIn,
    actor: Annotated[PermissionActor, require_permission("beauty.content.edit")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        {
            "plans": await save_intro_plans(
                db, plans=body.plans, actor_id=actor.employee_id, actor_role=actor.role_code
            )
        }
    )
