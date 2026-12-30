from __future__ import annotations

from datetime import date
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.beauty_real_service import (
    BeautyProductDataIn,
    BeautySkuDataIn,
    create_brand_document,
    delete_active_conflict,
    get_avoid_ingredients,
    list_active_conflicts,
    list_batch_qc_checks,
    list_brand_documents,
    list_my_sample_credits,
    record_batch_qc_check,
    reject_brand_document,
    update_avoid_ingredients,
    update_product_beauty,
    update_sku_beauty,
    upsert_active_conflict,
    verify_brand_document,
)

router = APIRouter(tags=["beauty-real"])


class BrandDocumentCreateIn(StrictRequestModel):
    brand: str = Field(..., min_length=1, max_length=80)
    docType: str = Field(
        ...,
        pattern="^(authorisation_letter|distributor_invoice|cdsco_import_licence|manufacturing_licence|test_report|certification)$",
    )
    title: str = Field(..., min_length=2, max_length=200)
    fileKey: str = Field(default="", max_length=255)
    validFrom: date
    validUntil: date | None = None
    covers: dict[str, Any] = Field(default_factory=lambda: {"allProducts": True})


class RejectDocIn(StrictRequestModel):
    reason: str = Field(..., min_length=2, max_length=300)


class BatchQcIn(StrictRequestModel):
    sealOk: bool = True
    packagingOk: bool = True
    expiryLabelMatches: bool = True
    note: str = Field(default="", max_length=400)
    photoKey: str | None = Field(default=None, max_length=255)


@router.put("/admin/products/{product_id}/beauty")
async def admin_update_product_beauty(
    product_id: str,
    body: BeautyProductDataIn,
    actor: PermissionActor = require_permission("beauty.content.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await update_product_beauty(
        db,
        product_ref=product_id,
        payload=body,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.put("/admin/skus/{sku_id}/beauty")
async def admin_update_sku_beauty(
    sku_id: str,
    body: BeautySkuDataIn,
    actor: PermissionActor = require_permission("beauty.content.edit"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await update_sku_beauty(
        db,
        sku_ref=sku_id,
        payload=body,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.get("/admin/brand-documents")
async def admin_list_brand_documents(
    brand: str | None = Query(default=None),
    status: str | None = Query(default=None),
    _actor: PermissionActor = require_permission("brand.documents.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"documents": await list_brand_documents(db, brand=brand, status=status)})


@router.post("/admin/brand-documents")
async def admin_create_brand_document(
    body: BrandDocumentCreateIn,
    actor: PermissionActor = require_permission("brand.documents.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    doc = await create_brand_document(
        db,
        brand=body.brand,
        doc_type=body.docType,
        title=body.title,
        file_key=body.fileKey,
        valid_from=body.validFrom,
        valid_until=body.validUntil,
        covers=body.covers,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(doc)


@router.post("/admin/brand-documents/{doc_id}/verify")
async def admin_verify_brand_document(
    doc_id: UUID,
    actor: PermissionActor = require_permission("brand.documents.verify"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    doc = await verify_brand_document(
        db, doc_id=doc_id, actor_id=actor.employee_id, actor_role=actor.role_code
    )
    await db.commit()
    return ok_response(doc)


@router.post("/admin/brand-documents/{doc_id}/reject")
async def admin_reject_brand_document(
    doc_id: UUID,
    body: RejectDocIn,
    actor: PermissionActor = require_permission("brand.documents.verify"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    doc = await reject_brand_document(
        db,
        doc_id=doc_id,
        reason=body.reason,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(doc)


@router.post("/warehouse/batches/{batch_id}/qc-check")
async def warehouse_record_batch_qc(
    batch_id: UUID,
    body: BatchQcIn,
    actor: PermissionActor = require_permission("batch.qc.record"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await record_batch_qc_check(
        db,
        batch_id=batch_id,
        seal_ok=body.sealOk,
        packaging_ok=body.packagingOk,
        expiry_label_matches=body.expiryLabelMatches,
        note=body.note,
        photo_key=body.photoKey,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.get("/warehouse/batches/{batch_id}/qc-checks")
async def warehouse_list_batch_qc(
    batch_id: UUID,
    _actor: PermissionActor = require_permission("batch.qc.record"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"checks": await list_batch_qc_checks(db, batch_id=batch_id)})


class AvoidIngredientsIn(StrictRequestModel):
    ingredients: list[str] = Field(default_factory=list)


@router.get("/me/sample-credits")
async def me_list_sample_credits(
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"credits": await list_my_sample_credits(db, actor.customer.id)})


@router.get("/me/beauty-profile/avoid-ingredients")
async def me_get_avoid_ingredients(
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"ingredients": await get_avoid_ingredients(db, actor.customer.id)})


@router.put("/me/beauty-profile/avoid-ingredients")
async def me_put_avoid_ingredients(
    body: AvoidIngredientsIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    items = await update_avoid_ingredients(
        db, customer_id=actor.customer.id, ingredients=body.ingredients
    )
    await db.commit()
    return ok_response({"ingredients": items})


class ActiveConflictIn(StrictRequestModel):
    activeA: str = Field(..., min_length=1, max_length=48)
    activeB: str = Field(..., min_length=1, max_length=48)
    severity: str = Field(default="caution", pattern="^(avoid_together|alternate_nights|caution)$")
    note: str = Field(..., min_length=3, max_length=500)
    source: str = Field(default="general_guidance", max_length=64)
    active: bool = True


@router.get("/admin/beauty/conflicts")
async def admin_list_active_conflicts(
    actor: Annotated[PermissionActor, require_permission("beauty.content.edit")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    return ok_response({"conflicts": await list_active_conflicts(db)})


@router.post("/admin/beauty/conflicts", status_code=201)
async def admin_upsert_active_conflict(
    body: ActiveConflictIn,
    actor: Annotated[PermissionActor, require_permission("beauty.content.edit")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    row = await upsert_active_conflict(
        db,
        active_a=body.activeA,
        active_b=body.activeB,
        severity=body.severity,
        note=body.note,
        source=body.source,
        active=body.active,
        actor_employee_id=actor.employee_id,
    )
    return ok_response(row)


@router.delete("/admin/beauty/conflicts/{conflict_id}")
async def admin_delete_active_conflict(
    conflict_id: UUID,
    actor: Annotated[PermissionActor, require_permission("beauty.content.edit")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await delete_active_conflict(
            db, conflict_id=conflict_id, actor_employee_id=actor.employee_id
        )
    )
