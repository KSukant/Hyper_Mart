from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, public, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.services_hub_service import (
    get_maker_by_slug,
    get_refurb_unit,
    get_services_hub_summary,
    inspect_refurb_unit,
    intake_refurb_unit,
    list_homemade_products,
    list_refurb_units,
    list_regional_tags,
    list_search_synonyms,
    smart_search_products,
    upsert_regional_tags,
    upsert_search_synonyms,
)

router = APIRouter(tags=["services-hub"])


class RefurbIntakeIn(StrictRequestModel):
    skuCode: str = Field(..., min_length=2, max_length=64)
    serialNumber: str = Field(..., min_length=3, max_length=64)
    imei: str | None = Field(default=None, max_length=32)
    sourceType: str = Field(default="exchange", pattern="^(exchange|return|open_box)$")
    grade: str = Field(default="A", pattern="^(A|B|C)$")
    pricePaise: int = Field(..., ge=0)


class RefurbInspectIn(StrictRequestModel):
    checks: list[dict[str, Any]] = Field(default_factory=list)
    grade: str = Field(default="A", pattern="^(A|B|C)$")
    gradeNotes: str = Field(default="", max_length=500)
    pricePaise: int = Field(..., ge=0)
    publish: bool = False


class RegionalTagsIn(StrictRequestModel):
    tags: list[dict[str, Any]] = Field(default_factory=list)


class SearchSynonymsIn(StrictRequestModel):
    entries: list[dict[str, Any]] = Field(default_factory=list)


@router.get("/services/hub", dependencies=[public()])
async def services_hub_endpoint(db: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    return ok_response(await get_services_hub_summary(db))


@router.get("/refurbished", dependencies=[public()])
async def list_refurbished_public(
    grade: str | None = Query(default=None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    items = await list_refurb_units(db, status_filter="ready", grade=grade)
    return ok_response({"items": items})


@router.get("/refurbished/{unit_code}", dependencies=[public()])
async def get_refurbished_public(
    unit_code: str,
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await get_refurb_unit(db, unit_code))


@router.get("/food/home-made", dependencies=[public()])
async def homemade_food_public(
    region: str | None = Query(default=None),
    maker: str | None = Query(default=None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await list_homemade_products(db, region=region, maker_slug=maker))


@router.get("/makers/{slug}", dependencies=[public()])
async def maker_detail_public(
    slug: str,
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await get_maker_by_slug(db, slug))


@router.get("/search/smart", dependencies=[public()])
async def smart_search_public(
    q: str | None = Query(default=None),
    department: str | None = Query(default=None),
    regional: str | None = Query(default=None),
    homemade: bool | None = Query(default=None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await smart_search_products(
            db, q=q, department=department, regional=regional, homemade=homemade
        )
    )


@router.get("/staff/refurbished")
async def staff_list_refurbished(
    status: str | None = Query(default=None),
    grade: str | None = Query(default=None),
    _actor: PermissionActor = require_permission("refurb.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    items = await list_refurb_units(db, status_filter=status, grade=grade)
    return ok_response({"items": items})


@router.post("/staff/refurbished")
async def staff_intake_refurbished(
    body: RefurbIntakeIn,
    actor: PermissionActor = require_permission("refurb.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await intake_refurb_unit(
        db,
        sku_code=body.skuCode,
        serial_number=body.serialNumber,
        imei=body.imei,
        source_type=body.sourceType,
        grade=body.grade,
        price_paise=body.pricePaise,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.post("/staff/refurbished/{unit_code}/inspect")
async def staff_inspect_refurbished(
    unit_code: str,
    body: RefurbInspectIn,
    actor: PermissionActor = require_permission("refurb.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    data = await inspect_refurb_unit(
        db,
        unit_code=unit_code,
        checks=body.checks,
        grade=body.grade,
        grade_notes=body.gradeNotes,
        price_paise=body.pricePaise,
        publish=body.publish,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.get("/admin/regional-tags")
async def admin_list_regional_tags(
    _actor: PermissionActor = require_permission("regional.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"tags": await list_regional_tags(db, active_only=False)})


@router.put("/admin/regional-tags")
async def admin_update_regional_tags(
    body: RegionalTagsIn,
    actor: PermissionActor = require_permission("regional.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    tags = await upsert_regional_tags(
        db, tags=body.tags, actor_id=actor.employee_id, actor_role=actor.role_code
    )
    await db.commit()
    return ok_response({"tags": tags})


@router.get("/admin/search-synonyms")
async def admin_list_synonyms(
    _actor: PermissionActor = require_permission("regional.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"entries": await list_search_synonyms(db)})


@router.put("/admin/search-synonyms")
async def admin_update_synonyms(
    body: SearchSynonymsIn,
    actor: PermissionActor = require_permission("regional.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    entries = await upsert_search_synonyms(
        db, entries=body.entries, actor_id=actor.employee_id, actor_role=actor.role_code
    )
    await db.commit()
    return ok_response({"entries": entries})
