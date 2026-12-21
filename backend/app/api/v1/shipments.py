from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_permission
from app.core.errors import AppError
from app.db.session import get_session
from app.models.orders import Order
from app.schemas.common import StrictRequestModel, ok_response
from app.services.shipment_service import (
    admin_list_courier_rules,
    admin_upsert_courier_rule,
    assign_shipment_partner,
    get_order_shipments,
)

router = APIRouter(tags=["shipments"])


class AssignShipmentIn(StrictRequestModel):
    partnerId: str


class UpsertCourierRuleIn(StrictRequestModel):
    ruleCode: str | None = None
    handlingTag: str
    allowAir: bool = True
    allowBike: bool = True
    allowVan: bool = True
    blockHeatHours: bool = False
    separateBagRequired: bool = False
    notes: str | None = None


@router.get("/me/orders/{order_code}/shipments")
async def get_my_order_shipments(
    order_code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == actor.customer.id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    return ok_response({"shipments": await get_order_shipments(db, order_code=order_code)})


@router.post("/operations/shipments/{shipment_code}/assign")
async def post_assign_shipment(
    shipment_code: str,
    body: AssignShipmentIn,
    actor: PermissionActor = require_permission("delivery.assign"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await assign_shipment_partner(
        db,
        shipment_code=shipment_code,
        partner_id=body.partnerId,
        actor_id=actor.employee_id,
    )
    await db.commit()
    return ok_response(res)


@router.get("/admin/courier-rules")
async def get_admin_courier_rules(
    _actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"items": await admin_list_courier_rules(db)})


@router.post("/admin/courier-rules", status_code=201)
async def post_admin_courier_rule(
    body: UpsertCourierRuleIn,
    _actor: PermissionActor = require_permission("settings.manage"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await admin_upsert_courier_rule(db, data=body.model_dump())
    await db.commit()
    return ok_response(res)
