from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import (
    PermissionActor,
    require_any_permission,
    require_customer,
    require_permission,
)
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.support_service import (
    assign_staff_case,
    create_customer_case,
    customer_reply_case,
    customer_resolve_case,
    escalate_case,
    get_customer_case_detail,
    get_staff_case_detail,
    list_customer_cases,
    list_staff_cases,
    request_refund_from_case,
    request_replacement_from_case,
    staff_reply_case,
    update_case_status,
)

router = APIRouter(prefix="/support/cases", tags=["support"])


class CreateCaseRequest(StrictRequestModel):
    orderCode: str | None = Field(default=None, max_length=32)
    category: str = Field(
        ...,
        pattern=r"^(damaged_item|missing_item|wrong_item|quality_complaint|late_delivery|payment_issue|other)$",
    )
    message: str = Field(..., min_length=2, max_length=2000)
    photoObjectKey: str | None = Field(default=None, max_length=500)
    preferredResolution: str | None = Field(
        default=None, pattern=r"^(refund|replacement|call_me)$"
    )
    contactPreference: str | None = Field(default=None, pattern=r"^(in_app|phone|email)$")
    itemCodes: list[str] | None = Field(default=None, max_length=50)


class CustomerReplyRequest(StrictRequestModel):
    body: str = Field(..., min_length=1, max_length=2000)


class AssignCaseRequest(StrictRequestModel):
    employeeId: str | None = Field(default=None, max_length=32)


class StaffReplyRequest(StrictRequestModel):
    body: str = Field(..., min_length=1, max_length=2000)
    internal: bool = False


class UpdateCaseStatusRequest(StrictRequestModel):
    status: str = Field(..., pattern=r"^(open|in_progress|routed|resolved|closed)$")
    note: str | None = Field(default=None, max_length=500)


class EscalateCaseRequest(StrictRequestModel):
    reason: str = Field(..., min_length=3, max_length=500)
    targetEmployeeId: str | None = Field(default=None, max_length=32)


class CaseRefundRequest(StrictRequestModel):
    amountPaise: int = Field(..., ge=1)
    reason: str = Field(..., min_length=3, max_length=500)
    source: str | None = Field(default=None, pattern=r"^(goodwill|complaint)$")


class CaseReplacementRequest(StrictRequestModel):
    lineCode: str = Field(..., min_length=2, max_length=48)
    qty: int = Field(..., ge=1)
    reason: str = Field(..., min_length=3, max_length=500)


@router.post("", status_code=201)
async def create_case_route(
    body: CreateCaseRequest,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await create_customer_case(
        db,
        customer_id=actor.customer.id,
        customer_code=actor.customer.customer_code,
        order_code=body.orderCode,
        category=body.category,
        message=body.message,
        photo_object_key=body.photoObjectKey,
        preferred_resolution=body.preferredResolution,
        contact_preference=body.contactPreference,
        item_codes=body.itemCodes,
    )
    return ok_response(data)


@router.get("/my")
async def my_cases_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await list_customer_cases(db, customer_id=actor.customer.id)
    return ok_response(data)


@router.get("/my/{case_code}")
async def my_case_detail_route(
    case_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await get_customer_case_detail(db, case_code=case_code, customer_id=actor.customer.id)
    return ok_response(data)


@router.post("/my/{case_code}/reply")
async def my_case_reply_route(
    case_code: str,
    body: CustomerReplyRequest,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await customer_reply_case(
        db,
        case_code=case_code,
        customer_id=actor.customer.id,
        customer_code=actor.customer.customer_code,
        body=body.body,
    )
    return ok_response(data)


@router.post("/my/{case_code}/resolve")
async def my_case_resolve_route(
    case_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await customer_resolve_case(
        db,
        case_code=case_code,
        customer_id=actor.customer.id,
        customer_code=actor.customer.customer_code,
    )
    return ok_response(data)


@router.get("")
async def staff_list_cases_route(
    actor: Annotated[PermissionActor, require_any_permission(["case.reply", "case.escalate"])],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
    category: str | None = Query(default=None),
    priority: str | None = Query(default=None),
    assignedTo: str | None = Query(default=None),
) -> dict[str, object]:
    del actor
    data = await list_staff_cases(
        db,
        status_filter=status,
        category_filter=category,
        priority_filter=priority,
        assigned_to=assignedTo,
    )
    return ok_response(data)


@router.get("/{case_code}")
async def staff_case_detail_route(
    case_code: str,
    actor: Annotated[PermissionActor, require_any_permission(["case.reply", "case.escalate"])],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await get_staff_case_detail(db, case_code=case_code)
    return ok_response(data)


@router.post("/{case_code}/assign")
async def assign_case_route(
    case_code: str,
    body: AssignCaseRequest,
    actor: Annotated[PermissionActor, require_any_permission(["case.reply", "case.escalate"])],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await assign_staff_case(
        db, case_code=case_code, employee_id=body.employeeId, actor=actor
    )
    return ok_response(data)


@router.post("/{case_code}/reply")
async def staff_reply_route(
    case_code: str,
    body: StaffReplyRequest,
    actor: Annotated[PermissionActor, require_permission("case.reply")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await staff_reply_case(
        db, case_code=case_code, body=body.body, internal=body.internal, actor=actor
    )
    return ok_response(data)


@router.post("/{case_code}/status")
async def update_case_status_route(
    case_code: str,
    body: UpdateCaseStatusRequest,
    actor: Annotated[PermissionActor, require_permission("case.reply")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await update_case_status(
        db, case_code=case_code, new_status=body.status, note=body.note, actor=actor
    )
    return ok_response(data)


@router.post("/{case_code}/escalate")
async def escalate_case_route(
    case_code: str,
    body: EscalateCaseRequest,
    actor: Annotated[PermissionActor, require_any_permission(["case.reply", "case.escalate"])],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await escalate_case(
        db,
        case_code=case_code,
        reason=body.reason,
        target_employee_id=body.targetEmployeeId,
        actor=actor,
    )
    return ok_response(data)


@router.post("/{case_code}/request-refund")
async def request_refund_route(
    case_code: str,
    body: CaseRefundRequest,
    actor: Annotated[PermissionActor, require_permission("case.reply")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await request_refund_from_case(
        db,
        case_code=case_code,
        amount_paise=body.amountPaise,
        reason=body.reason,
        actor=actor,
        source=body.source,
    )
    return ok_response(data)


@router.post("/{case_code}/request-replacement")
async def request_replacement_route(
    case_code: str,
    body: CaseReplacementRequest,
    actor: Annotated[PermissionActor, require_permission("case.reply")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await request_replacement_from_case(
        db,
        case_code=case_code,
        line_code=body.lineCode,
        qty=body.qty,
        reason=body.reason,
        actor=actor,
    )
    return ok_response(data)
