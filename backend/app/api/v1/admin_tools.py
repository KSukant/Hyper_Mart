from __future__ import annotations

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_any_permission, require_permission
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.admin_tools_service import (
    create_staff_member,
    get_customer_detail_masked,
    get_kpi_dashboard,
    list_audit_logs,
    list_customers_masked,
    list_staff,
    update_staff_member,
)
from app.services.serviceability import require_single_warehouse

router = APIRouter(tags=["admin"])


class CreateStaffRequest(StrictRequestModel):
    employeeId: str = Field(..., min_length=2, max_length=32)
    name: str = Field(..., min_length=2, max_length=160)
    roleCode: str = Field(..., min_length=2, max_length=64)
    portal: str = Field(..., min_length=2, max_length=32)
    warehouseCode: str | None = Field(default=None, max_length=32)
    # Optional: leave empty to send the new member an activation link instead.
    initialSecret: str | None = Field(default=None, min_length=4, max_length=120)


class UpdateStaffRequest(StrictRequestModel):
    roleCode: str | None = Field(default=None, max_length=64)
    warehouseCode: str | None = Field(default=None, max_length=32)
    active: bool | None = None


@router.get("/reports/dashboard")
async def dashboard_kpi_route(
    actor: Annotated[
        PermissionActor,
        require_any_permission(
            [
                "audit.view",
                "order.view_all",
                "refund.prepare",
                "delivery.assign",
                "stock.adjust.request",
            ]
        ),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await get_kpi_dashboard(db)
    return ok_response(data)


@router.get("/admin/staff")
async def list_staff_route(
    actor: Annotated[PermissionActor, require_permission("staff.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
    q: str | None = Query(default=None),
    roleCode: str | None = Query(default=None),
    portal: str | None = Query(default=None),
    active: bool | None = Query(default=None),
) -> dict[str, object]:
    del actor
    data = await list_staff(db, q=q, role_code=roleCode, portal=portal, active=active)
    return ok_response(data)


@router.post("/admin/staff", status_code=201)
async def create_staff_route(
    body: CreateStaffRequest,
    actor: Annotated[PermissionActor, require_permission("staff.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, object]:
    data = await create_staff_member(
        db,
        employee_id=body.employeeId,
        name=body.name,
        role_code=body.roleCode,
        portal=body.portal,
        warehouse_code=require_single_warehouse(body.warehouseCode, allow_none=True),
        initial_secret=body.initialSecret,
        actor=actor,
        redis=redis,
    )
    return ok_response(data)


@router.patch("/admin/staff/{employee_id}")
async def update_staff_route(
    employee_id: str,
    body: UpdateStaffRequest,
    actor: Annotated[PermissionActor, require_permission("staff.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, object]:
    data = await update_staff_member(
        db,
        redis,
        employee_id=employee_id,
        role_code=body.roleCode,
        warehouse_code=require_single_warehouse(body.warehouseCode, allow_none=True),
        active=body.active,
        actor=actor,
    )
    return ok_response(data)


@router.get("/admin/audit-logs")
async def audit_logs_route(
    actor: Annotated[PermissionActor, require_permission("audit.view")],
    db: Annotated[AsyncSession, Depends(get_session)],
    actorId: str | None = Query(default=None),
    action: str | None = Query(default=None),
    entity: str | None = Query(default=None),
    dateFrom: date | None = Query(default=None),
    dateTo: date | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=200),
) -> dict[str, object]:
    del actor
    data = await list_audit_logs(
        db,
        actor_id=actorId,
        action=action,
        entity=entity,
        date_from=dateFrom,
        date_to=dateTo,
        limit=limit,
    )
    return ok_response(data)


@router.get("/admin/customers")
async def list_customers_route(
    actor: Annotated[
        PermissionActor,
        require_any_permission(["customer.view_contact", "audit.view", "order.view_all"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
    q: str | None = Query(default=None),
) -> dict[str, object]:
    del actor
    data = await list_customers_masked(db, q=q)
    return ok_response(data)


@router.get("/admin/customers/{customer_code}")
async def customer_detail_route(
    customer_code: str,
    actor: Annotated[
        PermissionActor,
        require_any_permission(["customer.view_contact", "audit.view", "order.view_all"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await get_customer_detail_masked(db, customer_code=customer_code)
    return ok_response(data)
