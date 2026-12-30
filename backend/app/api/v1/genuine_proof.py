"""Genuine Proof API routes."""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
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
from app.services.genuine_proof_service import (
    apply_package_seal,
    build_provenance,
    create_authenticity_claim,
    decide_authenticity_claim,
    hold_or_release_batch,
    list_my_authenticity_claims,
    list_staff_authenticity_claims,
    print_package_seals,
    reprint_package_seal,
    update_claim_status,
    verify_seal,
)

router = APIRouter(tags=["genuine-proof"])


class AuthClaimIn(StrictRequestModel):
    photos: list[str] = Field(..., min_length=2, max_length=10)
    description: str = Field(..., min_length=5, max_length=2000)
    sealCode: str | None = Field(default=None, max_length=16)


class ClaimStatusIn(StrictRequestModel):
    status: str = Field(..., pattern="^(checking_with_brand|withdrawn)$")
    note: str = Field(..., min_length=2, max_length=1000)


class ClaimDecideIn(StrictRequestModel):
    outcome: str = Field(..., pattern="^(genuine|fake)$")
    note: str = Field(..., min_length=2, max_length=1000)


class BatchHoldIn(StrictRequestModel):
    reason: str = Field(..., min_length=2, max_length=500)


@router.get("/seals/{code}/verify", dependencies=[public()])
async def public_verify_seal(
    code: str,
    request: Request,
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    cust_id = getattr(request.state, "customer_id", None)
    ip = request.client.host if request.client else "unknown"
    ua = request.headers.get("user-agent", "")
    return ok_response(
        await verify_seal(db, code=code, customer_id=cust_id, ip_addr=ip, user_agent=ua)
    )


@router.get("/products/{slug}/provenance", dependencies=[public()])
async def public_product_provenance(
    slug: str,
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await build_provenance(db, product_slug=slug))


@router.get("/me/orders/{code}/items/{item_id}/provenance")
async def me_item_provenance(
    code: str,
    item_id: UUID,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await build_provenance(
            db,
            order_code=code,
            order_item_id=item_id,
            customer_id=actor.customer.id,
        )
    )


@router.post("/me/orders/{code}/items/{item_id}/authenticity-claims", status_code=201)
async def me_create_auth_claim(
    code: str,
    item_id: UUID,
    body: AuthClaimIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await create_authenticity_claim(
            db,
            order_code=code,
            order_item_id=item_id,
            customer_id=actor.customer.id,
            photos=body.photos,
            description=body.description,
            seal_code=body.sealCode,
        )
    )


@router.get("/me/authenticity-claims")
async def me_list_auth_claims(
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"claims": await list_my_authenticity_claims(db, actor.customer.id)})


@router.post("/fulfilment/packages/{pkg_id}/seals/print")
async def packer_print_seals(
    pkg_id: str,
    actor: Annotated[PermissionActor, require_permission("seal.print")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        {
            "seals": await print_package_seals(
                db, package_ref=pkg_id, actor_id=actor.employee_id, actor_role=actor.role_code
            )
        }
    )


@router.post("/fulfilment/packages/{pkg_id}/seals/{code}/apply")
async def packer_apply_seal(
    pkg_id: str,
    code: str,
    actor: Annotated[PermissionActor, require_permission("seal.apply")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await apply_package_seal(
            db,
            package_ref=pkg_id,
            seal_code=code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.post("/fulfilment/packages/{pkg_id}/seals/{code}/reprint")
async def packer_reprint_seal(
    pkg_id: str,
    code: str,
    actor: Annotated[PermissionActor, require_permission("seal.print")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await reprint_package_seal(
            db,
            package_ref=pkg_id,
            seal_code=code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.get("/authenticity-claims")
async def staff_list_auth_claims(
    actor: Annotated[PermissionActor, require_permission("auth_claim.manage")],
    status: str | None = Query(default=None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    return ok_response({"claims": await list_staff_authenticity_claims(db, status_filter=status)})


@router.post("/authenticity-claims/{claim_id}/status")
async def staff_update_claim_status(
    claim_id: str,
    body: ClaimStatusIn,
    actor: Annotated[PermissionActor, require_permission("auth_claim.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await update_claim_status(
            db,
            claim_ref=claim_id,
            status=body.status,
            note=body.note,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.post("/authenticity-claims/{claim_id}/decide")
async def staff_decide_claim(
    claim_id: str,
    body: ClaimDecideIn,
    actor: Annotated[PermissionActor, require_permission("auth_claim.decide")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await decide_authenticity_claim(
            db,
            claim_ref=claim_id,
            outcome=body.outcome,
            note=body.note,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.post("/admin/batches/{batch_id}/hold")
async def admin_hold_batch(
    batch_id: UUID,
    body: BatchHoldIn,
    actor: Annotated[PermissionActor, require_permission("batch.hold.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await hold_or_release_batch(
            db,
            batch_id=batch_id,
            hold=True,
            reason=body.reason,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.post("/admin/batches/{batch_id}/release")
async def admin_release_batch(
    batch_id: UUID,
    body: BatchHoldIn,
    actor: Annotated[PermissionActor, require_permission("batch.hold.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await hold_or_release_batch(
            db,
            batch_id=batch_id,
            hold=False,
            reason=body.reason,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )
