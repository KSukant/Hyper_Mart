"""Round 2 Part 3 routes: device models, my fit devices, accessory compatibility."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import (
    PermissionActor,
    public,
    require_any_permission,
    require_customer,
    require_permission,
)
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services import compat_service as cs

router = APIRouter(tags=["accessory-fit"])


class FitDeviceIn(StrictRequestModel):
    deviceModelId: str = Field(..., min_length=3, max_length=24)
    nickname: str | None = Field(default=None, max_length=30)
    isPrimary: bool = False


class FitDevicePatch(StrictRequestModel):
    nickname: str | None = Field(default=None, max_length=30)
    isPrimary: bool | None = None


class CompatRequestIn(StrictRequestModel):
    deviceModelId: str = Field(..., min_length=3, max_length=24)


class DeviceModelIn(StrictRequestModel):
    type: Literal["phone", "tablet", "laptop", "watch", "earbuds"]
    brand: str = Field(..., min_length=1, max_length=64)
    model: str = Field(..., min_length=1, max_length=96)
    variant: str | None = Field(default=None, max_length=64)
    releaseYear: int | None = Field(default=None, ge=2000, le=2100)
    aliases: list[str] = Field(default_factory=list, max_length=20)
    active: bool = True


class DeviceModelPatch(StrictRequestModel):
    type: Literal["phone", "tablet", "laptop", "watch", "earbuds"] | None = None
    brand: str | None = Field(default=None, max_length=64)
    model: str | None = Field(default=None, max_length=96)
    variant: str | None = Field(default=None, max_length=64)
    releaseYear: int | None = Field(default=None, ge=2000, le=2100)
    aliases: list[str] | None = Field(default=None, max_length=20)
    active: bool | None = None


class CsvIn(StrictRequestModel):
    csv: str = Field(..., min_length=3, max_length=2_000_000)


class CompatRowIn(StrictRequestModel):
    productId: str = Field(..., max_length=160)
    skuId: str | None = Field(default=None, max_length=64)
    deviceModelId: str = Field(..., max_length=24)
    status: Literal["compatible", "not_compatible", ""] | None = None
    note: str | None = Field(default=None, max_length=120)


class CompatPutIn(StrictRequestModel):
    rows: list[CompatRowIn] = Field(..., min_length=1, max_length=500)


class AccessoryTypeIn(StrictRequestModel):
    productId: str = Field(..., max_length=160)
    accessoryType: str | None = Field(default=None, max_length=32)


# ── public ──────────────────────────────────────────────────────────────────


@router.get("/device-models")
async def search_device_models(
    q: str | None = Query(default=None, max_length=80),
    type: str | None = Query(default=None, max_length=16),
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    return ok_response(await cs.search_models(db, q=q, type_=type))


@router.get("/products/{slug}/compatibility")
async def get_product_compat(
    slug: str,
    device: str = Query(..., max_length=24),
    sku: str | None = Query(default=None, max_length=64),
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    return ok_response(await cs.product_compat(db, slug=slug, device_code=device, sku_code=sku))


@router.get("/products/{slug}/compatible-models")
async def get_compatible_models(
    slug: str, db: AsyncSession = Depends(get_session), _: None = public()
) -> dict[str, Any]:
    return ok_response(await cs.compatible_models(db, slug=slug))


# ── customer ────────────────────────────────────────────────────────────────


@router.post("/products/{slug}/compat-requests", status_code=201)
async def post_compat_request(
    slug: str,
    body: CompatRequestIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await cs.create_request(
            db, customer=actor.customer, slug=slug, device_code=body.deviceModelId
        )
    )


@router.get("/me/fit-devices")
async def get_fit_devices(
    actor: CustomerActor = require_customer(), db: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    return ok_response(await cs.list_fit_devices(db, actor.customer.id))


@router.post("/me/fit-devices", status_code=201)
async def post_fit_device(
    body: FitDeviceIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response(
        await cs.add_fit_device(
            db,
            redis,
            customer=actor.customer,
            device_code=body.deviceModelId,
            nickname=body.nickname,
            is_primary=body.isPrimary,
        )
    )


@router.patch("/me/fit-devices/{fit_id}")
async def patch_fit_device(
    fit_id: str,
    body: FitDevicePatch,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await cs.update_fit_device(
            db,
            customer=actor.customer,
            fit_id=fit_id,
            nickname=body.nickname,
            is_primary=body.isPrimary,
            nickname_set="nickname" in body.model_fields_set,
        )
    )


@router.delete("/me/fit-devices/{fit_id}")
async def delete_fit_device(
    fit_id: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await cs.delete_fit_device(db, customer=actor.customer, fit_id=fit_id))


# ── admin ───────────────────────────────────────────────────────────────────

Manage = Annotated[PermissionActor, require_permission("compat.manage")]


@router.get("/admin/device-models")
async def admin_models(
    actor: Manage,
    q: str | None = Query(default=None, max_length=80),
    type: str | None = Query(default=None, max_length=16),
    brand: str | None = Query(default=None, max_length=64),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    del actor
    return ok_response(
        await cs.admin_list_models(db, q=q, type_=type, brand=brand, limit=limit, offset=offset)
    )


@router.post("/admin/device-models", status_code=201)
async def admin_create_model(
    body: DeviceModelIn, actor: Manage, db: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    return ok_response(await cs.admin_create_model(db, actor=actor, body=body.model_dump()))


@router.patch("/admin/device-models/{code}")
async def admin_patch_model(
    code: str, body: DeviceModelPatch, actor: Manage, db: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    return ok_response(
        await cs.admin_patch_model(
            db, actor=actor, code=code, body=body.model_dump(exclude_unset=True)
        )
    )


@router.post("/admin/device-models/import")
async def admin_import_models(
    body: CsvIn, actor: Manage, db: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    return ok_response(await cs.admin_import_models(db, actor=actor, csv_text=body.csv))


@router.get("/admin/compatibility")
async def admin_get_compat(
    actor: Manage,
    productId: str = Query(..., max_length=160),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    del actor
    return ok_response(await cs.admin_get_compat(db, product_ref=productId))


@router.put("/admin/compatibility")
async def admin_put_compat(
    body: CompatPutIn, actor: Manage, db: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    return ok_response(
        await cs.admin_put_compat(db, actor=actor, rows=[r.model_dump() for r in body.rows])
    )


@router.post("/admin/compatibility/import")
async def admin_import_compat(
    body: CsvIn, actor: Manage, db: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    return ok_response(await cs.admin_import_compat(db, actor=actor, csv_text=body.csv))


@router.put("/admin/compatibility/accessory-type")
async def admin_accessory_type(
    body: AccessoryTypeIn,
    actor: Manage,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response(
        await cs.admin_set_accessory_type(
            db, actor=actor, redis=redis, product_ref=body.productId, value=body.accessoryType
        )
    )


@router.get("/admin/compatibility/settings")
async def admin_compat_settings(
    actor: Manage, db: AsyncSession = Depends(get_session), redis: Redis = Depends(get_redis)
) -> dict[str, Any]:
    del actor
    return ok_response(await cs.compat_settings(db, redis))


@router.get("/admin/compat-requests")
async def admin_compat_requests(
    actor: Annotated[
        PermissionActor, require_any_permission(["compat.requests.view", "compat.manage"])
    ],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    del actor
    return ok_response(await cs.admin_requests(db))
