from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.warranty_service import (
    admin_create_warranty_template,
    admin_list_warranty_templates,
    get_claim_pack_pdf_bytes,
    list_my_warranties,
    open_warranty_claim,
    support_list_warranty_claims,
    support_update_warranty_claim,
)

router = APIRouter(tags=["warranty"])


class OpenClaimIn(StrictRequestModel):
    issueSummary: str = Field(min_length=5, max_length=500)
    photoKeys: list[str] = Field(default_factory=list)


class UpdateClaimIn(StrictRequestModel):
    status: str
    brandTicketNo: str | None = None
    note: str | None = None


class CreateTemplateIn(StrictRequestModel):
    templateCode: str | None = None
    brandCode: str | None = None
    categoryCode: str | None = None
    department: str = "electronics"
    months: int = 12
    doaDays: int = 7
    coverageText: str = "Standard manufacturer warranty"
    exclusionsText: str = "Physical/liquid damage excluded"
    serviceCenterPhone: str = "+91 422 254 8800"
    serviceCenterAddress: str = "Coimbatore Authorized Service Desk"


@router.get("/me/warranties")
async def get_my_warranties(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"items": await list_my_warranties(db, customer_id=actor.customer.id)})


@router.post("/me/warranties/{warranty_code}/claims", status_code=201)
async def post_my_warranty_claim(
    warranty_code: str,
    body: OpenClaimIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await open_warranty_claim(
        db,
        customer_id=actor.customer.id,
        warranty_code=warranty_code,
        issue_summary=body.issueSummary,
        photo_keys=body.photoKeys,
    )
    await db.commit()
    return ok_response(res)


@router.get("/me/claims/{claim_code}/pack.pdf")
async def get_my_claim_pack_pdf(
    claim_code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> Response:
    pdf_bytes = await get_claim_pack_pdf_bytes(
        db,
        customer_id=actor.customer.id,
        claim_code=claim_code,
        customer_name=actor.customer.full_name or "Customer",
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{claim_code}_pack.pdf"'},
    )


@router.get("/support/warranty-claims")
async def get_support_warranty_claims(
    _actor: PermissionActor = require_permission("warranty.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"items": await support_list_warranty_claims(db)})


@router.patch("/support/warranty-claims/{claim_code}")
async def patch_support_warranty_claim(
    claim_code: str,
    body: UpdateClaimIn,
    actor: PermissionActor = require_permission("warranty.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await support_update_warranty_claim(
        db,
        claim_code=claim_code,
        status=body.status,
        brand_ticket_no=body.brandTicketNo,
        note=body.note,
        actor_id=actor.employee_id,
    )
    await db.commit()
    return ok_response(res)


@router.get("/admin/warranty-templates")
async def get_admin_warranty_templates(
    _actor: PermissionActor = require_permission("catalogue.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"items": await admin_list_warranty_templates(db)})


@router.post("/admin/warranty-templates", status_code=201)
async def post_admin_warranty_template(
    body: CreateTemplateIn,
    _actor: PermissionActor = require_permission("catalogue.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await admin_create_warranty_template(db, data=body.model_dump())
    await db.commit()
    return ok_response(res)
