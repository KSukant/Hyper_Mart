from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_any_permission, require_customer
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.order_service import (
    cancel_customer_order,
    get_customer_order_detail,
    get_staff_order_detail,
    list_customer_orders,
    search_staff_orders,
)
from app.services.serviceability import require_single_warehouse

router = APIRouter(prefix="/orders", tags=["orders"])


class CancelOrderRequest(StrictRequestModel):
    reason: str = Field(..., min_length=3, max_length=300)


@router.get("/staff/search")
async def staff_search_orders(
    actor: Annotated[
        PermissionActor,
        require_any_permission(["audit.view", "case.reply", "order.release"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
    orderCode: str | None = Query(default=None),
    status: str | None = Query(default=None),
    warehouseCode: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    size: int = Query(default=20, ge=1, le=100),
) -> dict[str, Any]:
    scoped_wh = actor.warehouse_code if actor.scope == "own_warehouse" else None
    data = await search_staff_orders(
        db,
        scoped_warehouse=scoped_wh,
        order_code=orderCode,
        status_filter=status,
        warehouse_code=require_single_warehouse(warehouseCode, allow_none=True),
        page=page,
        size=size,
    )
    return ok_response(data)


@router.get("/staff/{order_code}")
async def staff_order_detail(
    order_code: str,
    actor: Annotated[
        PermissionActor,
        require_any_permission(["audit.view", "case.reply", "order.release"]),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    scoped_wh = actor.warehouse_code if actor.scope == "own_warehouse" else None
    data = await get_staff_order_detail(db, order_code=order_code, scoped_warehouse=scoped_wh)
    return ok_response(data)


@router.get("")
async def my_orders(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    size: int = Query(default=20, ge=1, le=100),
) -> dict[str, Any]:
    data = await list_customer_orders(
        db,
        customer_id=actor.customer.id,
        status_filter=status,
        page=page,
        size=size,
    )
    return ok_response(data)


@router.get("/{order_code}")
async def my_order_detail(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await get_customer_order_detail(db, customer_id=actor.customer.id, order_code=order_code)
    return ok_response(data)


@router.post("/{order_code}/cancel")
async def cancel_my_order(
    order_code: str,
    body: CancelOrderRequest,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    data = await cancel_customer_order(
        db,
        customer_id=actor.customer.id,
        order_code=order_code,
        reason=body.reason,
        idempotency_key=idempotency_key,
    )
    await db.commit()
    return ok_response(data)
