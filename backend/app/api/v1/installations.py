from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import (
    PermissionActor,
    public,
    require_customer,
    require_permission,
)
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.installation_service import (
    get_fit_check_template,
    get_installation_terms,
    get_my_installation,
    list_fit_check_templates_admin,
    list_installation_terms_admin,
    list_my_installations,
    list_staff_installations,
    rate_installation,
    register_brand_ticket,
    submit_fit_check,
    update_installation_status,
    upsert_fit_check_template_admin,
    upsert_installation_terms_admin,
)

router = APIRouter(tags=["installations"])


class FitCheckSubmitIn(StrictRequestModel):
    product: str = Field(..., min_length=1, max_length=120)
    answers: dict[str, Any] = Field(default_factory=dict)


class InstallationRateIn(StrictRequestModel):
    rating: int = Field(..., ge=1, le=5)
    feedback: str = Field(default="", max_length=500)


class BrandTicketRegisterIn(StrictRequestModel):
    brandTicketNo: str = Field(..., min_length=2, max_length=64)
    technicianName: str | None = Field(default=None, max_length=120)
    technicianPhone: str | None = Field(default=None, max_length=24)
    scheduledAt: datetime | None = None


class InstallationStatusIn(StrictRequestModel):
    status: str = Field(..., pattern="^(awaiting_brand|scheduled|in_progress|completed|cancelled)$")
    note: str = Field(default="", max_length=300)


class FitTemplateAdminIn(StrictRequestModel):
    categoryCode: str = Field(..., min_length=2, max_length=40)
    questions: list[dict[str, Any]] = Field(default_factory=list)
    active: bool = True


class InstallationTermsAdminIn(StrictRequestModel):
    categoryCode: str = Field(..., min_length=2, max_length=40)
    brandName: str | None = Field(default=None, max_length=80)
    includedText: str = Field(..., min_length=2)
    extraChargesText: str = Field(default="")
    slaHours: int = Field(default=48, ge=1, le=336)
    active: bool = True


@router.get("/fit-check/templates/{category_code}", dependencies=[public()])
async def fit_check_template_public(
    category_code: str,
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await get_fit_check_template(db, category_code))


@router.post("/fit-check", dependencies=[public()])
async def fit_check_submit_public(
    body: FitCheckSubmitIn,
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await submit_fit_check(db, product_ref=body.product, answers=body.answers)
    await db.commit()
    return ok_response(data)


@router.get("/installation-terms/{category_code}", dependencies=[public()])
async def installation_terms_public(
    category_code: str,
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await get_installation_terms(db, category_code))


@router.get("/me/installations")
async def my_installations_endpoint(
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"items": await list_my_installations(db, actor.customer.id)})


@router.get("/me/installations/{request_code}")
async def my_installation_detail_endpoint(
    request_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await get_my_installation(db, customer_id=actor.customer.id, request_code=request_code)
    )


@router.post("/me/installations/{request_code}/rate")
async def rate_my_installation_endpoint(
    request_code: str,
    body: InstallationRateIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await rate_installation(
        db,
        customer_id=actor.customer.id,
        request_code=request_code,
        rating=body.rating,
        feedback=body.feedback,
    )
    await db.commit()
    return ok_response(data)


@router.get("/staff/installations")
async def staff_list_installations_endpoint(
    status: str | None = Query(default=None),
    _actor: PermissionActor = require_permission("installation.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"items": await list_staff_installations(db, status_filter=status)})


@router.post("/staff/installations/{request_code}/register-brand")
async def staff_register_brand_endpoint(
    request_code: str,
    body: BrandTicketRegisterIn,
    actor: PermissionActor = require_permission("installation.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await register_brand_ticket(
        db,
        request_code=request_code,
        brand_ticket_no=body.brandTicketNo,
        technician_name=body.technicianName,
        technician_phone=body.technicianPhone,
        scheduled_at=body.scheduledAt,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.post("/staff/installations/{request_code}/status")
async def staff_update_installation_status_endpoint(
    request_code: str,
    body: InstallationStatusIn,
    actor: PermissionActor = require_permission("installation.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await update_installation_status(
        db,
        request_code=request_code,
        status=body.status,
        note=body.note,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.get("/admin/fit-check-templates")
async def admin_list_fit_templates_endpoint(
    _actor: PermissionActor = require_permission("installation.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"templates": await list_fit_check_templates_admin(db)})


@router.put("/admin/fit-check-templates")
async def admin_upsert_fit_template_endpoint(
    body: FitTemplateAdminIn,
    actor: PermissionActor = require_permission("installation.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await upsert_fit_check_template_admin(
        db,
        category_code=body.categoryCode,
        questions=body.questions,
        active=body.active,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.get("/admin/installation-terms")
async def admin_list_inst_terms_endpoint(
    _actor: PermissionActor = require_permission("installation.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"terms": await list_installation_terms_admin(db)})


@router.put("/admin/installation-terms")
async def admin_upsert_inst_terms_endpoint(
    body: InstallationTermsAdminIn,
    actor: PermissionActor = require_permission("installation.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await upsert_installation_terms_admin(
        db,
        category_code=body.categoryCode,
        brand_name=body.brandName,
        included_text=body.includedText,
        extra_charges_text=body.extraChargesText,
        sla_hours=body.slaHours,
        active=body.active,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)
