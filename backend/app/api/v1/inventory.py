from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import (
    PermissionActor,
    public,
    require_any_permission,
    require_permission,
)
from app.db.session import get_redis, get_session
from app.schemas.common import ok_response
from app.schemas.inventory import (
    AdjustmentDecideRequest,
    AdjustmentRequestCreate,
    MarkDamagedRequest,
    ReceiveGoodsRequest,
    ReorderLevelUpdateRequest,
)
from app.services.inventory_service import (
    decide_adjustment,
    get_public_availability,
    get_sku_inventory_detail,
    list_adjustments,
    list_expiring_batches,
    list_movements,
    list_stock_overview,
    mark_damaged_stock,
    receive_goods,
    request_adjustment,
    update_reorder_level,
)
from app.services.serviceability import require_single_warehouse

router = APIRouter(prefix="/inventory", tags=["inventory"])

_INVENTORY_VIEW_PERMS = [
    "stock.receive",
    "stock.adjust.request",
    "stock.adjust.approve",
    "task.pick.assign",
    "catalogue.edit",
]


@router.get("/availability")
async def public_availability(
    skuCodes: str = Query(..., min_length=2),
    warehouse: str = Query(default="wh-cbe-01"),
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    codes = [c.strip() for c in skuCodes.split(",") if c.strip()]
    items = await get_public_availability(
        db, sku_codes=codes, warehouse_code=require_single_warehouse(warehouse)
    )
    return ok_response({"items": items})


@router.get("")
async def get_inventory_list(
    warehouse: str | None = Query(default=None),
    department: str | None = Query(default=None),
    lowStock: bool = Query(default=False),
    outOfStock: bool = Query(default=False),
    limit: int = Query(default=100, ge=1, le=200),
    cursor: int = Query(default=0, ge=0),
    actor: PermissionActor = require_any_permission(_INVENTORY_VIEW_PERMS),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await list_stock_overview(
            db,
            actor=actor,
            warehouse_code=require_single_warehouse(warehouse, allow_none=True),
            department=department,
            low_stock=lowStock,
            out_of_stock=outOfStock,
            limit=limit,
            offset=cursor,
        )
    )


@router.get("/low-stock")
async def get_low_stock(
    warehouse: str | None = Query(default=None),
    actor: PermissionActor = require_any_permission(_INVENTORY_VIEW_PERMS),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await list_stock_overview(
            db,
            actor=actor,
            warehouse_code=require_single_warehouse(warehouse, allow_none=True),
            low_stock=True,
        )
    )


@router.get("/movements")
async def get_movements(
    sku: str | None = Query(default=None),
    warehouse: str | None = Query(default=None),
    reason: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    cursor: int = Query(default=0, ge=0),
    actor: PermissionActor = require_any_permission(_INVENTORY_VIEW_PERMS),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await list_movements(
            db,
            actor=actor,
            sku_code=sku,
            warehouse_code=require_single_warehouse(warehouse, allow_none=True),
            reason=reason,
            limit=limit,
            offset=cursor,
        )
    )


@router.get("/batches")
async def get_expiring_batches(
    warehouse: str | None = Query(default=None),
    expiringSoon: bool = Query(default=False),
    actor: PermissionActor = require_any_permission(_INVENTORY_VIEW_PERMS),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    items = await list_expiring_batches(
        db,
        redis,
        actor=actor,
        warehouse_code=require_single_warehouse(warehouse, allow_none=True),
        expiring_soon=expiringSoon,
    )
    return ok_response({"batches": items})


@router.get("/skus/{sku_code}")
async def get_sku_detail(
    sku_code: str,
    warehouse: str = Query(default="wh-cbe-01"),
    actor: PermissionActor = require_any_permission(_INVENTORY_VIEW_PERMS),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await get_sku_inventory_detail(
            db,
            actor=actor,
            sku_code=sku_code,
            warehouse_code=require_single_warehouse(warehouse),
        )
    )


@router.post("/receive")
async def post_receive_goods(
    body: ReceiveGoodsRequest,
    actor: PermissionActor = require_permission("stock.receive"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await receive_goods(db, actor=actor, body=body))


@router.get("/adjustments")
async def get_adjustments(
    warehouse: str | None = Query(default=None),
    status: str | None = Query(default=None),
    actor: PermissionActor = require_any_permission(
        ["stock.adjust.request", "stock.adjust.approve"]
    ),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    items = await list_adjustments(
        db,
        actor=actor,
        warehouse_code=require_single_warehouse(warehouse, allow_none=True),
        status=status,
    )
    return ok_response({"adjustments": items})


@router.post("/adjustments", status_code=201)
async def post_adjustment_request(
    body: AdjustmentRequestCreate,
    actor: PermissionActor = require_permission("stock.adjust.request"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await request_adjustment(db, actor=actor, body=body))


@router.post("/adjustments/{adjustment_code}/decide")
async def post_adjustment_decide(
    adjustment_code: str,
    body: AdjustmentDecideRequest,
    actor: PermissionActor = require_permission("stock.adjust.approve"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await decide_adjustment(db, actor=actor, adjustment_code=adjustment_code, body=body)
    )


@router.post("/damaged")
async def post_mark_damaged(
    body: MarkDamagedRequest,
    actor: PermissionActor = require_any_permission(
        ["stock.adjust.request", "stock.adjust.approve"]
    ),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await mark_damaged_stock(db, actor=actor, body=body))


@router.patch("/skus/{sku_code}/reorder-level")
async def patch_reorder_level(
    sku_code: str,
    body: ReorderLevelUpdateRequest,
    actor: PermissionActor = require_any_permission(
        ["stock.adjust.approve", "stock.adjust.request"]
    ),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await update_reorder_level(db, actor=actor, sku_code=sku_code, body=body))
