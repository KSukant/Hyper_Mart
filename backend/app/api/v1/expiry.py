"""Expiry, disposal tasks, and batch override routes."""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, public, require_permission
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.expiry_service import (
    complete_disposal_task,
    get_expiry_summary,
    list_disposal_tasks,
    override_pick_batch,
)

router = APIRouter(tags=["expiry"])


class DisposalDoneIn(StrictRequestModel):
    disposedQty: int = Field(..., ge=1)
    reason: str = Field(..., min_length=2, max_length=500)
    photoKey: str | None = Field(default=None, max_length=300)


class BatchOverrideIn(StrictRequestModel):
    batchNo: str = Field(..., min_length=1, max_length=64)
    reason: str = Field(..., min_length=2, max_length=500)


@router.get("/inventory/expiry-summary")
async def api_expiry_summary(
    actor: Annotated[PermissionActor, require_permission("inventory.expiry.view")],
    warehouseCode: str = Query(default="wh-cbe-01"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    return ok_response(await get_expiry_summary(db, warehouse_code=warehouseCode))


@router.get("/inventory/disposal-tasks")
async def api_list_disposal_tasks(
    actor: Annotated[PermissionActor, require_permission("inventory.disposal.manage")],
    status: str | None = Query(default=None),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    return ok_response({"tasks": await list_disposal_tasks(db, status=status)})


@router.post("/inventory/disposal-tasks/{task_id}/done")
async def api_complete_disposal_task(
    task_id: UUID,
    body: DisposalDoneIn,
    actor: Annotated[PermissionActor, require_permission("inventory.disposal.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await complete_disposal_task(
            db,
            task_id=task_id,
            disposed_qty=body.disposedQty,
            reason=body.reason,
            photo_key=body.photoKey,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


@router.post("/fulfilment/picks/{pick_line_id}/batch-override")
async def api_override_pick_batch(
    pick_line_id: UUID,
    body: BatchOverrideIn,
    actor: Annotated[PermissionActor, require_permission("fulfilment.batch.override")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await override_pick_batch(
            db,
            pick_line_id=pick_line_id,
            batch_no=body.batchNo,
            reason=body.reason,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
        )
    )


class DeliveryFeeUpdateIn(StrictRequestModel):
    freeOrderPaise: int = Field(..., ge=0)
    tiers: list[dict[str, Any]] = Field(..., min_length=1)


@router.get("/admin/delivery-fee")
async def api_get_delivery_fee(
    actor: Annotated[PermissionActor, require_permission("delivery.fee.manage")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    from sqlalchemy import select

    from app.models.governance import Setting
    from app.services.distance_service import DEFAULT_FEE_TIERS, DEFAULT_FREE_ORDER_PAISE

    free_row = await db.scalar(select(Setting).where(Setting.key == "deliveryFee.freeOrderPaise"))
    tiers_row = await db.scalar(select(Setting).where(Setting.key == "deliveryFee.tiers"))
    return ok_response(
        {
            "freeOrderPaise": int(free_row.value_json)
            if free_row and isinstance(free_row.value_json, (int, float))
            else DEFAULT_FREE_ORDER_PAISE,
            "tiers": tiers_row.value_json
            if tiers_row and isinstance(tiers_row.value_json, list)
            else DEFAULT_FEE_TIERS,
        }
    )


@router.put("/admin/delivery-fee")
async def api_put_delivery_fee(
    body: DeliveryFeeUpdateIn,
    actor: Annotated[PermissionActor, require_permission("delivery.fee.manage")],
    db: AsyncSession = Depends(get_session),
    redis: Any = Depends(get_redis),
) -> dict[str, Any]:
    _ = actor
    from sqlalchemy import select

    from app.models.governance import Setting

    for k, vt, v in (
        ("deliveryFee.freeOrderPaise", "int", body.freeOrderPaise),
        ("deliveryFee.tiers", "json", body.tiers),
    ):
        row = await db.scalar(select(Setting).where(Setting.key == k))
        if row is None:
            db.add(Setting(key=k, value_type=vt, value_json=v))
        else:
            row.value_json = v
    await db.commit()
    if redis is not None:
        await redis.delete("hm:policies:food")
    return ok_response({"freeOrderPaise": body.freeOrderPaise, "tiers": body.tiers})


@router.get("/policies/food")
async def api_get_food_policy(
    db: AsyncSession = Depends(get_session),
    redis: Any = Depends(get_redis),
    _: None = public(),
) -> dict[str, Any]:
    import json

    from sqlalchemy import select

    from app.models.governance import Setting
    from app.services.distance_service import (
        DEFAULT_FEE_TIERS,
        DEFAULT_FREE_ORDER_PAISE,
        DEFAULT_MAX_DELIVERY_KM,
    )
    from app.services.expiry_service import DEFAULT_FOOD_SHELF_LIFE_MAP

    cache_key = "hm:policies:food"
    if redis is not None:
        cached = await redis.get(cache_key)
        if cached:
            return ok_response(json.loads(cached))

    keys = [
        "deliveryFee.freeOrderPaise",
        "deliveryFee.tiers",
        "distance.maxDeliveryKm",
        "food.complaintHours.fresh",
        "food.complaintHours.shortLife",
        "food.minShelfLifeDays",
        "food.gradeCapPct",
    ]
    rows = {
        r.key: r.value_json
        for r in (await db.scalars(select(Setting).where(Setting.key.in_(keys)))).all()
    }

    def _as_int(val: Any, default: int) -> int:
        return int(val) if isinstance(val, (int, float)) else default

    def _as_float(val: Any, default: float) -> float:
        return float(val) if isinstance(val, (int, float)) else default

    data: dict[str, Any] = {
        "freeDeliveryThresholdPaise": _as_int(
            rows.get("deliveryFee.freeOrderPaise"), DEFAULT_FREE_ORDER_PAISE
        ),
        "deliveryFeeTiers": rows["deliveryFee.tiers"]
        if isinstance(rows.get("deliveryFee.tiers"), list)
        else DEFAULT_FEE_TIERS,
        "coldChainFeePaise": 0,
        "maxDeliveryKm": _as_float(rows.get("distance.maxDeliveryKm"), DEFAULT_MAX_DELIVERY_KM),
        "complaintHours": {
            "fresh": _as_int(rows.get("food.complaintHours.fresh"), 12),
            "shortLife": _as_int(rows.get("food.complaintHours.shortLife"), 24),
        },
        "minShelfLifeDays": rows["food.minShelfLifeDays"]
        if isinstance(rows.get("food.minShelfLifeDays"), dict)
        else DEFAULT_FOOD_SHELF_LIFE_MAP,
        "weightTolerancePct": 10,
        "overweightNoExtraCharge": True,
        "gradeDiscounts": {
            "A": 0,
            "B": 10,
            "C": 25,
            "capPct": _as_int(rows.get("food.gradeCapPct"), 35),
        },
    }
    if redis is not None:
        await redis.set(cache_key, json.dumps(data), ex=300)
    return ok_response(data)


@router.post("/admin/addresses/recompute-distances")
async def api_recompute_distances(
    actor: Annotated[PermissionActor, require_permission("addresses.distance.recompute")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    from app.services.distance_service import recompute_estimated_distances_in_session

    updated = await recompute_estimated_distances_in_session(db)
    await db.commit()
    return ok_response({"updated": updated})


class FoodDetailsUpdateIn(StrictRequestModel):
    storage: str | None = Field(default=None, max_length=24)
    complaintClass: str | None = Field(default=None, max_length=24)
    typicalShelfLifeDays: int | None = Field(default=None, ge=1, le=1825)
    shelfLifeAfterOpening: str | None = Field(default=None, max_length=120)
    allergens: list[str] | None = None
    ingredients: str | None = Field(default=None, max_length=2000)
    nutrition: dict[str, Any] | None = None


def _food_dict(attrs: dict[str, Any]) -> dict[str, Any]:
    raw = attrs.get("food")
    return raw if isinstance(raw, dict) else {}


def _food_completeness(attrs: dict[str, Any]) -> tuple[int, int]:
    food = _food_dict(attrs)
    fields = [
        food.get("storage") or attrs.get("storage"),
        food.get("complaintClass"),
        food.get("typicalShelfLifeDays") or attrs.get("shelfLifeDays"),
        food.get("shelfLifeAfterOpening"),
        food.get("allergens") or attrs.get("allergens"),
        food.get("ingredients") or attrs.get("ingredients"),
        food.get("nutrition") or attrs.get("nutrition"),
    ]
    filled = sum(1 for v in fields if v not in (None, "", [], {}))
    return filled, len(fields)


@router.get("/admin/catalogue/food-details")
async def api_list_food_details(
    actor: Annotated[PermissionActor, require_permission("food.content.edit")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    _ = actor
    from sqlalchemy import select

    from app.models.catalogue import Product

    rows = list(
        (
            await db.scalars(
                select(Product)
                .where(Product.department == "food")
                .order_by(Product.product_code.asc())
            )
        ).all()
    )
    items = []
    for p in rows:
        attrs = dict(p.attrs_json or {})
        food = _food_dict(attrs)
        filled, total = _food_completeness(attrs)
        items.append(
            {
                "productCode": p.product_code,
                "slug": p.slug,
                "name": p.name,
                "storage": food.get("storage") or attrs.get("storage") or "ambient",
                "complaintClass": food.get("complaintClass") or "shortLife",
                "typicalShelfLifeDays": food.get("typicalShelfLifeDays")
                or attrs.get("shelfLifeDays"),
                "shelfLifeAfterOpening": food.get("shelfLifeAfterOpening") or "",
                "allergens": food.get("allergens") or attrs.get("allergens") or [],
                "ingredients": food.get("ingredients") or attrs.get("ingredients") or "",
                "completeness": {"filled": filled, "total": total},
            }
        )
    return ok_response({"items": items})


@router.put("/admin/catalogue/products/{product_code}/food-details")
async def api_update_food_details(
    product_code: str,
    body: FoodDetailsUpdateIn,
    actor: Annotated[PermissionActor, require_permission("food.content.edit")],
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    import json

    from sqlalchemy import select

    from app.core.errors import AppError
    from app.core.ids import next_business_code
    from app.models.catalogue import Product
    from app.models.governance import AuditLog

    p = await db.scalar(
        select(Product).where(Product.product_code == product_code, Product.department == "food")
    )
    if p is None:
        raise AppError(code="NOT_FOUND", message="Food product not found", http_status=404)
    attrs = dict(p.attrs_json or {})
    food = dict(_food_dict(attrs))
    updates = body.model_dump(exclude_none=True)
    food.update(updates)
    attrs["food"] = food
    p.attrs_json = attrs
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD"),
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="catalogue.food_details_updated",
            entity="product",
            entity_code=p.product_code,
            after_state=json.dumps(updates),
            reason="Admin food details updated",
        )
    )
    await db.commit()
    filled, total = _food_completeness(attrs)
    return ok_response(
        {
            "productCode": p.product_code,
            "food": food,
            "completeness": {"filled": filled, "total": total},
        }
    )
