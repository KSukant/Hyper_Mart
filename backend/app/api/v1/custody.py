from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_permission
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.models.orders import Order
from app.schemas.common import StrictRequestModel, ok_response
from app.services.custody_service import (
    decide_damage_case,
    get_order_custody_timeline,
    list_damage_cases,
    list_stock_serials,
    record_open_box_decision,
    record_rider_pickup_proof,
    register_stock_serials,
    submit_customer_damage_claim,
    submit_pack_custody_proof,
)

router = APIRouter(tags=["custody"])


class PackCustodyProofIn(StrictRequestModel):
    photoKeys: list[str] = Field(default_factory=list)
    sealCode: str | None = None
    serialsByLine: dict[str, str] = Field(default_factory=dict)
    notes: str | None = None


class PickupProofIn(StrictRequestModel):
    conditionOk: bool = True
    photoKeys: list[str] = Field(default_factory=list)
    notes: str | None = None


class OpenBoxIn(StrictRequestModel):
    accepted: bool
    photoKeys: list[str] = Field(default_factory=list)
    serialScanned: str | None = None
    notes: str | None = None


class DamageClaimIn(StrictRequestModel):
    orderItemId: UUID | None = None
    reason: str = Field(min_length=5, max_length=500)
    claimedSerial: str | None = None
    photoKeys: list[str] = Field(default_factory=list)


class DamageDecideIn(StrictRequestModel):
    faultStage: str
    resolution: str


class RegisterSerialsIn(StrictRequestModel):
    skuCode: str
    serials: list[str] = Field(min_length=1)


@router.get("/me/orders/{order_code}/custody")
async def get_my_order_custody(
    order_code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == actor.customer.id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    return ok_response(await get_order_custody_timeline(db, order_code=order_code))


@router.post("/me/orders/{order_code}/damage-claim", status_code=201)
async def post_my_damage_claim(
    order_code: str,
    body: DamageClaimIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    res = await submit_customer_damage_claim(
        db,
        redis,
        customer_id=actor.customer.id,
        order_code=order_code,
        order_item_id=body.orderItemId,
        reason=body.reason,
        claimed_serial=body.claimedSerial,
        photo_keys=body.photoKeys,
    )
    await db.commit()
    return ok_response(res)


@router.post("/fulfilment/packing/{order_code}/custody-proof")
async def post_pack_custody_proof(
    order_code: str,
    body: PackCustodyProofIn,
    actor: PermissionActor = require_permission("task.pack.complete"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    res = await submit_pack_custody_proof(
        db,
        redis,
        order_code=order_code,
        actor_id=actor.employee_id,
        photo_keys=body.photoKeys,
        seal_code=body.sealCode,
        serials_by_line=body.serialsByLine,
        notes=body.notes,
    )
    await db.commit()
    return ok_response(res)


@router.post("/delivery/{order_code}/pickup-proof")
async def post_rider_pickup_proof(
    order_code: str,
    body: PickupProofIn,
    actor: PermissionActor = require_permission("delivery.complete"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    res = await record_rider_pickup_proof(
        db,
        redis,
        order_code=order_code,
        actor_id=actor.employee_id,
        condition_ok=body.conditionOk,
        photo_keys=body.photoKeys,
        notes=body.notes,
    )
    await db.commit()
    return ok_response(res)


@router.post("/delivery/{order_code}/open-box")
async def post_open_box_decision(
    order_code: str,
    body: OpenBoxIn,
    actor: PermissionActor = require_permission("delivery.complete"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    res = await record_open_box_decision(
        db,
        redis,
        order_code=order_code,
        actor_id=actor.employee_id,
        accepted=body.accepted,
        photo_keys=body.photoKeys,
        serial_scanned=body.serialScanned,
        notes=body.notes,
    )
    await db.commit()
    return ok_response(res)


@router.get("/support/orders/{order_code}/custody")
async def get_support_order_custody(
    order_code: str,
    _actor: PermissionActor = require_permission("case.reply"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await get_order_custody_timeline(db, order_code=order_code))


@router.get("/support/damage-cases")
async def get_support_damage_cases(
    _actor: PermissionActor = require_permission("case.reply"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"items": await list_damage_cases(db)})


@router.post("/support/damage-cases/{damage_code}/decide")
async def post_decide_damage_case(
    damage_code: str,
    body: DamageDecideIn,
    actor: PermissionActor = require_permission("damage.decide"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await decide_damage_case(
        db,
        damage_code=damage_code,
        fault_stage=body.faultStage,
        resolution=body.resolution,
        actor_id=actor.employee_id,
    )
    await db.commit()
    return ok_response(res)


@router.get("/inventory/serials")
async def get_inventory_serials(
    skuCode: str | None = Query(default=None),
    _actor: PermissionActor = require_permission("stock.receive"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"items": await list_stock_serials(db, sku_code=skuCode)})


@router.post("/inventory/serials", status_code=201)
async def post_inventory_serials(
    body: RegisterSerialsIn,
    _actor: PermissionActor = require_permission("stock.receive"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await register_stock_serials(db, sku_code=body.skuCode, serials=body.serials)
    await db.commit()
    return ok_response(res)
