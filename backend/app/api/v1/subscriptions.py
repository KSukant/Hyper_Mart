from __future__ import annotations

from datetime import date
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_customer, require_permission
from app.core.errors import AppError
from app.core.time import today_ist
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.subscription_service import (
    add_pause,
    add_subscription_item,
    admin_list_subscriptions,
    admin_subscriptions_overview,
    create_subscription,
    create_wallet_topup,
    delete_pause,
    delete_subscription_item,
    get_morning_run_for_rider,
    get_subscription_calendar,
    get_subscription_detail,
    get_subscription_statement,
    get_tomorrow_basket,
    get_wallet_summary,
    list_subscriptions,
    render_statement_pdf,
    update_subscription,
    update_subscription_item,
    upsert_day_overrides,
    verify_wallet_topup,
)

router = APIRouter(tags=["subscriptions"])


class SubItemCreateIn(StrictRequestModel):
    skuCode: str
    qtyByWeekday: dict[str, int] = Field(default_factory=dict)
    ripenessPref: str | None = None
    startDate: date | None = None
    endDate: date | None = None


class SubCreateIn(StrictRequestModel):
    addressId: UUID
    items: list[SubItemCreateIn] = Field(min_length=1)


class SubUpdateIn(StrictRequestModel):
    status: str | None = None
    addressId: UUID | None = None
    cancelReason: str | None = None


class SubItemPatchIn(StrictRequestModel):
    qtyByWeekday: dict[str, int] | None = None
    active: bool | None = None
    ripenessPref: str | None = None


class DayOverrideIn(BaseModel):
    subscriptionCode: str | None = None
    action: str
    skuCode: str | None = None
    qty: int = 0
    remove: bool = False


class PutDayOverridesIn(StrictRequestModel):
    overrides: list[DayOverrideIn]


class CreatePauseIn(StrictRequestModel):
    fromDate: date
    toDate: date
    reason: str = "vacation"
    subscriptionCode: str | None = None


class WalletTopupIn(StrictRequestModel):
    amountPaise: int = Field(gt=0)


class WalletTopupVerifyIn(StrictRequestModel):
    gatewayOrderId: str
    gatewayPaymentId: str
    signature: str


@router.get("/me/subscriptions")
async def get_my_subscriptions(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        {"subscriptions": await list_subscriptions(db, customer_id=actor.customer.id)}
    )


@router.post("/me/subscriptions", status_code=201)
async def create_my_subscription(
    body: SubCreateIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    sub = await create_subscription(
        db,
        redis,
        customer_id=actor.customer.id,
        address_id=body.addressId,
        items=[it.model_dump() for it in body.items],
    )
    await db.commit()
    return ok_response(sub)


@router.get("/me/subscriptions/calendar")
async def get_my_subscription_calendar(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    m_str = month or today_ist().strftime("%Y-%m")
    return ok_response(
        await get_subscription_calendar(db, redis, customer_id=actor.customer.id, month_str=m_str)
    )


@router.get("/me/subscriptions/tomorrow")
async def get_my_tomorrow_basket(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response(
        await get_tomorrow_basket(db, redis, customer_id=actor.customer.id)
    )


@router.put("/me/subscriptions/days/{target_date}")
async def put_my_day_overrides(
    target_date: date,
    body: PutDayOverridesIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    res = await upsert_day_overrides(
        db,
        redis,
        customer_id=actor.customer.id,
        target_date=target_date,
        overrides_in=[o.model_dump() for o in body.overrides],
    )
    await db.commit()
    return ok_response(res)


@router.post("/me/subscriptions/pauses", status_code=201)
async def create_my_pause(
    body: CreatePauseIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    res = await add_pause(
        db,
        redis,
        customer_id=actor.customer.id,
        from_date=body.fromDate,
        to_date=body.toDate,
        reason=body.reason,
        subscription_code=body.subscriptionCode,
    )
    await db.commit()
    return ok_response(res)


@router.delete("/me/subscriptions/pauses/{pause_id}")
async def remove_my_pause(
    pause_id: UUID,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await delete_pause(db, customer_id=actor.customer.id, pause_id=pause_id)
    await db.commit()
    return ok_response(res)


@router.get("/me/subscriptions/statement", response_model=None)
async def get_my_subscription_statement(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    format: str = Query(default="json"),
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any] | Response:
    m_str = month or today_ist().strftime("%Y-%m")
    stmt = await get_subscription_statement(db, customer_id=actor.customer.id, month_str=m_str)
    if format == "pdf":
        pdf_bytes = render_statement_pdf(stmt, customer_name=actor.customer.full_name or "Customer")
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="morning-basket-{m_str}.pdf"'
            },
        )
    return ok_response(stmt)


@router.get("/me/subscriptions/{code}")
async def get_my_subscription(
    code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await get_subscription_detail(db, customer_id=actor.customer.id, subscription_code=code)
    )


@router.patch("/me/subscriptions/{code}")
async def patch_my_subscription(
    code: str,
    body: SubUpdateIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await update_subscription(
        db,
        customer_id=actor.customer.id,
        subscription_code=code,
        status=body.status,
        address_id=body.addressId,
        cancel_reason=body.cancelReason,
    )
    await db.commit()
    return ok_response(res)


@router.delete("/me/subscriptions/{code}")
async def cancel_my_subscription(
    code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await update_subscription(
        db,
        customer_id=actor.customer.id,
        subscription_code=code,
        status="cancelled",
        cancel_reason="Customer cancelled",
    )
    await db.commit()
    return ok_response(res)


@router.post("/me/subscriptions/{code}/items", status_code=201)
async def add_my_subscription_item(
    code: str,
    body: SubItemCreateIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    res = await add_subscription_item(
        db,
        redis,
        customer_id=actor.customer.id,
        subscription_code=code,
        sku_code=body.skuCode,
        qty_by_weekday=body.qtyByWeekday,
        ripeness_pref=body.ripenessPref,
        start_date_val=body.startDate,
    )
    await db.commit()
    return ok_response(res)


@router.patch("/me/subscriptions/{code}/items/{item_id}")
async def patch_my_subscription_item(
    code: str,
    item_id: UUID,
    body: SubItemPatchIn,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    res = await update_subscription_item(
        db,
        redis,
        customer_id=actor.customer.id,
        subscription_code=code,
        item_id=item_id,
        qty_by_weekday=body.qtyByWeekday,
        active=body.active,
        ripeness_pref=body.ripenessPref,
    )
    await db.commit()
    return ok_response(res)


@router.delete("/me/subscriptions/{code}/items/{item_id}")
async def delete_my_subscription_item(
    code: str,
    item_id: UUID,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    res = await delete_subscription_item(
        db, customer_id=actor.customer.id, subscription_code=code, item_id=item_id
    )
    await db.commit()
    return ok_response(res)


@router.get("/me/wallet")
async def get_my_wallet(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await get_wallet_summary(db, actor.customer.id))


@router.post("/me/wallet/topups", status_code=201)
async def create_my_wallet_topup(
    body: WalletTopupIn,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    if not idempotency_key:
        raise AppError("IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required", 400)
    res = await create_wallet_topup(
        db,
        redis,
        customer_id=actor.customer.id,
        amount_paise=body.amountPaise,
        idempotency_key=idempotency_key,
    )
    await db.commit()
    return ok_response(res)


@router.post("/me/wallet/topups/{code}/verify")
async def verify_my_wallet_topup(
    code: str,
    body: WalletTopupVerifyIn,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if not idempotency_key:
        raise AppError("IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required", 400)
    res = await verify_wallet_topup(
        db,
        customer_id=actor.customer.id,
        topup_code=code,
        gateway_order_id=body.gatewayOrderId,
        gateway_payment_id=body.gatewayPaymentId,
        signature=body.signature,
    )
    await db.commit()
    return ok_response(res)


@router.get("/delivery/morning-run")
async def get_rider_morning_run(
    actor: PermissionActor = require_permission("delivery.complete"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"stops": await get_morning_run_for_rider(db, partner_id=actor.employee_id)})


@router.get("/admin/subscriptions/overview")
async def get_admin_subscriptions_overview(
    _actor: PermissionActor = require_permission("subscriptions.view"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    return ok_response(await admin_subscriptions_overview(db, redis))


@router.get("/admin/subscriptions")
async def get_admin_subscriptions_list(
    _actor: PermissionActor = require_permission("subscriptions.view"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"items": await admin_list_subscriptions(db)})
