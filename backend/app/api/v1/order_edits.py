"""Round 2 Part 1 routes: order edit, add-items, substitution, ops monitor."""

from __future__ import annotations

from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_permission
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.models.order_edits import OpsCallTask, SubstitutionRequest
from app.models.orders import Order, OrderItem
from app.schemas.common import StrictRequestModel, ok_response
from app.services import order_edit_service as oes
from app.services import substitution_service as subs
from app.services.realtime_bus import publish_realtime_event

router = APIRouter(tags=["order-edits"])


def _idem(key: str | None) -> str:
    if not key or not key.strip():
        raise AppError(
            "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required", http_status=400
        )
    return key.strip()


class ChangeIn(StrictRequestModel):
    kind: Literal["qty", "variant", "remove"]
    lineId: str = Field(..., min_length=3, max_length=48)
    qty: int | None = Field(default=None, ge=1, le=999)
    weightGrams: int | None = Field(default=None, ge=1, le=100000)
    skuId: str | None = Field(default=None, max_length=64)


class EditPreviewIn(StrictRequestModel):
    changes: list[ChangeIn] = Field(..., min_length=1, max_length=30)


class EditApplyIn(EditPreviewIn):
    quoteVersion: int
    # SKUs the customer confirmed are "for another device" (same step as the cart).
    compatAck: list[str] = Field(default_factory=list, max_length=30)


class VerifyEditPaymentIn(StrictRequestModel):
    gatewayOrderId: str = Field(..., max_length=120)
    gatewayPaymentId: str = Field(..., max_length=120)
    signature: str = Field(default="", max_length=256)


class AddItemIn(StrictRequestModel):
    skuId: str = Field(..., max_length=64)
    qty: int = Field(..., ge=1, le=99)


class AddPreviewIn(StrictRequestModel):
    items: list[AddItemIn] = Field(..., min_length=1, max_length=10)


class AddApplyIn(AddPreviewIn):
    quoteVersion: int
    compatAck: list[str] = Field(default_factory=list, max_length=10)


class LinePrefIn(StrictRequestModel):
    lineId: str = Field(..., max_length=48)
    pref: Literal["remove_refund", "best_match", "call_me"]


class SubstitutionPrefsIn(StrictRequestModel):
    default: Literal["remove_refund", "best_match", "call_me"] | None = None
    lines: list[LinePrefIn] = Field(default_factory=list, max_length=50)


class DecideIn(StrictRequestModel):
    skuId: str | None = Field(default=None, max_length=64)
    skip: bool = False
    compatAck: list[str] = Field(default_factory=list, max_length=10)


def _changes(body: EditPreviewIn) -> list[dict[str, Any]]:
    return [c.model_dump(exclude_none=True) for c in body.changes]


async def _publish(redis: Redis, order_code: str, customer_code: str, event: str) -> None:
    await publish_realtime_event(
        redis, event=event, customer_code=customer_code, order_code=order_code
    )


# ---------------------------------------------------------------- customer: edit
@router.post("/me/orders/{order_code}/edit-preview")
async def edit_preview_route(
    order_code: str,
    body: EditPreviewIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await oes.preview_edit(
        db, redis, customer_id=actor.customer.id, order_code=order_code, changes=_changes(body)
    )
    await db.commit()
    return ok_response(res)


@router.post("/me/orders/{order_code}/edit")
async def edit_apply_route(
    order_code: str,
    body: EditApplyIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    res = await oes.apply_edit(
        db,
        redis,
        customer_id=actor.customer.id,
        order_code=order_code,
        changes=_changes(body),
        quote_version=body.quoteVersion,
        idempotency_key=_idem(idempotency_key),
        compat_ack=set(body.compatAck),
    )
    await db.commit()
    await _publish(redis, order_code, actor.customer.customer_code, "order.updated")
    return ok_response(res)


@router.post("/me/orders/{order_code}/edit/verify-payment")
async def edit_verify_payment_route(
    order_code: str,
    body: VerifyEditPaymentIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await oes.verify_edit_payment(
        db,
        redis,
        customer_id=actor.customer.id,
        order_code=order_code,
        gateway_order_id=body.gatewayOrderId,
        gateway_payment_id=body.gatewayPaymentId,
        signature=body.signature,
    )
    await db.commit()
    await _publish(redis, order_code, actor.customer.customer_code, "order.updated")
    return ok_response(res)


@router.get("/me/orders/{order_code}/changes")
async def order_changes_route(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(
        await oes.list_order_changes(db, customer_id=actor.customer.id, order_code=order_code)
    )


# ---------------------------------------------------------------- customer: add items
@router.get("/me/open-orders/eligible")
async def eligible_open_orders_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    productId: str | None = Query(default=None, max_length=64),
    skuId: str | None = Query(default=None, max_length=64),
) -> dict[str, Any]:
    res = await oes.list_eligible_orders(db, redis, customer_id=actor.customer.id, sku_code=skuId)
    return ok_response(res)


@router.post("/me/orders/{order_code}/add-items/preview")
async def add_items_preview_route(
    order_code: str,
    body: AddPreviewIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await oes.preview_add(
        db,
        redis,
        customer_id=actor.customer.id,
        order_code=order_code,
        items=[i.model_dump() for i in body.items],
    )
    return ok_response(res)


@router.post("/me/orders/{order_code}/add-items")
async def add_items_route(
    order_code: str,
    body: AddApplyIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    res = await oes.apply_add(
        db,
        redis,
        customer_id=actor.customer.id,
        order_code=order_code,
        items=[i.model_dump() for i in body.items],
        quote_version=body.quoteVersion,
        idempotency_key=_idem(idempotency_key),
        compat_ack=set(body.compatAck),
    )
    await db.commit()
    await _publish(redis, order_code, actor.customer.customer_code, "order.updated")
    return ok_response(res)


# ---------------------------------------------------------------- customer: prefs
@router.put("/me/orders/{order_code}/substitution-prefs")
async def substitution_prefs_route(
    order_code: str,
    body: SubstitutionPrefsIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    order = (
        await db.execute(
            select(Order)
            .where(Order.order_code == order_code, Order.customer_id == actor.customer.id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    await oes.assert_edit_window(db, order, redis=redis)
    items = (await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all()
    by_code = {i.line_code: i for i in items}
    if body.default is not None:
        for it in items:
            if it.substitution_pref is None:
                it.substitution_pref = body.default
        order.substitution_pref = body.default
    for ln in body.lines:
        target = by_code.get(ln.lineId)
        if target is None:
            raise AppError("NOT_FOUND", "Order line not found", http_status=404)
        target.substitution_pref = ln.pref
    await db.commit()
    return ok_response({"ok": True})


# ---------------------------------------------------------------- customer: substitutions
@router.get("/me/substitutions/active")
async def active_substitutions_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(await subs.active_for_customer(db, customer_id=actor.customer.id))


@router.post("/me/substitutions/{request_id}/decide")
async def decide_substitution_route(
    request_id: UUID,
    body: DecideIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    _idem(idempotency_key)
    res = await subs.decide(
        db,
        redis,
        customer_id=actor.customer.id,
        request_id=request_id,
        sku_code=body.skuId,
        skip=body.skip,
        compat_ack=set(body.compatAck),
    )
    await db.commit()
    await publish_realtime_event(
        redis,
        event="substitution.decided",
        customer_code=actor.customer.customer_code,
        entity_code=str(request_id),
    )
    return ok_response(res)


@router.post("/me/substitutions/{request_id}/verify-payment")
async def verify_substitution_payment_route(
    request_id: UUID,
    body: VerifyEditPaymentIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await subs.verify_substitution_payment(
        db,
        redis,
        customer_id=actor.customer.id,
        request_id=request_id,
        gateway_order_id=body.gatewayOrderId,
        gateway_payment_id=body.gatewayPaymentId,
        signature=body.signature,
    )
    await db.commit()
    return ok_response(res)


# ---------------------------------------------------------------- warehouse
class ShortIn(StrictRequestModel):
    shortQty: int = Field(..., ge=1, le=999)


class OfferIn(StrictRequestModel):
    shortQty: int = Field(..., ge=1, le=999)
    skuIds: list[str] = Field(default_factory=list, max_length=10)


def _wh_scope(actor: PermissionActor) -> tuple[str | None, str | None]:
    """(warehouse scope, picker id) - pickers are limited to their own assigned task."""
    picker = actor.employee_id if actor.role_code == "picker" else None
    return actor.warehouse_code, picker


@router.post("/fulfilment/pick-lines/{line_id}/short")
async def pick_line_short_route(
    line_id: str,
    body: ShortIn,
    actor: Annotated[PermissionActor, require_permission("fulfilment.substitution.offer")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    wh, picker = _wh_scope(actor)
    res = await subs.mark_line_short(
        db, redis, line_id=line_id, short_qty=body.shortQty, warehouse_scope=wh, picker_id=picker
    )
    return ok_response(res)


@router.post("/fulfilment/pick-lines/{line_id}/offer-substitution")
async def pick_line_offer_route(
    line_id: str,
    body: OfferIn,
    actor: Annotated[PermissionActor, require_permission("fulfilment.substitution.offer")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    wh, picker = _wh_scope(actor)
    res = await subs.offer_substitution(
        db,
        redis,
        line_id=line_id,
        short_qty=body.shortQty,
        sku_codes=body.skuIds,
        warehouse_scope=wh,
        picker_id=picker,
        actor_id=actor.employee_id,
    )
    order = None
    req = await db.scalar(
        select(SubstitutionRequest).where(SubstitutionRequest.id == UUID(res["requestId"]))
    )
    cust_code = None
    if req is not None:
        o = await db.scalar(select(Order).where(Order.id == req.order_id))
        order = o
        if o is not None:
            from app.models.identity import Customer

            c = await db.scalar(select(Customer).where(Customer.id == o.customer_id))
            cust_code = c.customer_code if c else None
    await db.commit()
    if cust_code and res["status"] == "waiting":
        await publish_realtime_event(
            redis,
            event="substitution.requested",
            customer_code=cust_code,
            order_code=order.order_code if order else None,
            entity_code=res["requestId"],
        )
    return ok_response(res)


@router.get("/fulfilment/substitution-requests/{request_id}")
async def get_substitution_request_route(
    request_id: UUID,
    actor: Annotated[PermissionActor, require_permission("fulfilment.substitution.offer")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(
        await subs.get_request_for_picker(
            db, request_id=request_id, warehouse_scope=actor.warehouse_code
        )
    )


# ---------------------------------------------------------------- ops monitor
class CallTaskPatchIn(StrictRequestModel):
    status: Literal["open", "done"] | None = None
    note: str | None = Field(default=None, max_length=500)
    assignedTo: str | None = Field(default=None, max_length=32)


class StaffDecideIn(DecideIn):
    note: str = Field(..., min_length=3, max_length=300)


@router.get("/admin/substitutions")
async def admin_substitutions_route(
    _actor: Annotated[PermissionActor, require_permission("substitution.monitor")],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None, max_length=24),
) -> dict[str, Any]:
    return ok_response(await subs.list_for_ops(db, status=status))


@router.post("/admin/substitutions/{request_id}/decide")
async def admin_decide_route(
    request_id: UUID,
    body: StaffDecideIn,
    actor: Annotated[PermissionActor, require_permission("substitution.monitor")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    res = await subs.decide(
        db,
        redis,
        customer_id=UUID(int=0),
        request_id=request_id,
        sku_code=body.skuId,
        skip=body.skip,
        staff_actor=actor.employee_id,
    )
    from app.core.ids import next_business_code
    from app.models.governance import AuditLog

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD", pad=5),
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="substitution.staff_decided",
            entity="substitution_request",
            entity_code=str(request_id),
            reason=body.note,
        )
    )
    await db.commit()
    return ok_response(res)


@router.get("/admin/ops-call-tasks")
async def admin_call_tasks_route(
    _actor: Annotated[PermissionActor, require_permission("ops.calltask.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None, max_length=16),
) -> dict[str, Any]:
    return ok_response(await subs.list_call_tasks(db, status=status))


@router.patch("/admin/ops-call-tasks/{task_id}")
async def admin_patch_call_task_route(
    task_id: UUID,
    body: CallTaskPatchIn,
    actor: Annotated[PermissionActor, require_permission("ops.calltask.manage")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    task = await db.scalar(select(OpsCallTask).where(OpsCallTask.id == task_id).with_for_update())
    if task is None:
        raise AppError("NOT_FOUND", "Task not found", http_status=404)
    if body.status:
        task.status = body.status
    if body.note is not None:
        task.note = body.note
    if body.assignedTo is not None:
        task.assigned_to = body.assignedTo
    await db.commit()
    return ok_response({"id": str(task.id), "status": task.status})
