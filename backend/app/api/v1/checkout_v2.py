from __future__ import annotations

from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Query, Response
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import PermissionActor, require_any_permission, require_customer
from app.core.config import Settings, get_settings
from app.db.session import get_redis, get_session
from app.schemas.common import ok_response
from app.services.checkout_v2_service import (
    CreateCheckoutSessionIn,
    PatchCheckoutSessionIn,
    PaySessionIn,
    VerifySessionPaymentIn,
    create_checkout_session,
    get_checkout_funnel_report,
    get_checkout_session,
    get_checkout_session_status,
    get_latest_open_session,
    get_smart_defaults,
    patch_checkout_session,
    pay_checkout_session,
    record_checkout_event,
    verify_checkout_session_payment,
)

router = APIRouter(tags=["checkout-v2"])


@router.get("/checkout/smart-defaults")
async def smart_defaults_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    data = await get_smart_defaults(db, redis, customer_id=actor.customer.id)
    return ok_response(data)


@router.post("/checkout/sessions", status_code=201)
async def create_session_route(
    body: CreateCheckoutSessionIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    data = await create_checkout_session(db, redis, customer_id=actor.customer.id, payload=body)
    await db.commit()
    return ok_response(data)


@router.get("/checkout/sessions/latest-open")
async def latest_open_session_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await get_latest_open_session(db, customer_id=actor.customer.id)
    return ok_response({"session": data})


@router.get("/checkout/sessions/{session_code}")
async def get_session_route(
    session_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await get_checkout_session(db, customer_id=actor.customer.id, session_code=session_code)
    await db.commit()
    return ok_response(data)


@router.patch("/checkout/sessions/{session_code}")
async def patch_session_route(
    session_code: str,
    body: PatchCheckoutSessionIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    data = await patch_checkout_session(
        db,
        redis,
        customer_id=actor.customer.id,
        session_code=session_code,
        payload=body,
    )
    await db.commit()
    return ok_response(data)


@router.post("/checkout/sessions/{session_code}/pay")
async def pay_session_route(
    session_code: str,
    body: PaySessionIn,
    actor: Annotated[CustomerActor, require_customer()],
    idempotency_key: Annotated[str, Header(..., alias="Idempotency-Key", min_length=1)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    from app.core.errors import AppError

    try:
        data = await pay_checkout_session(
            db,
            redis,
            customer_id=actor.customer.id,
            session_code=session_code,
            idempotency_key=idempotency_key,
            payload=body,
            settings=settings,
        )
    except AppError as exc:
        if exc.code == "QUOTE_CHANGED":
            await db.commit()
        raise
    await db.commit()
    return ok_response(data)


@router.post("/checkout/sessions/{session_code}/verify")
async def verify_session_payment_route(
    session_code: str,
    body: VerifySessionPaymentIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    data = await verify_checkout_session_payment(
        db,
        redis,
        customer_id=actor.customer.id,
        session_code=session_code,
        payload=body,
        settings=settings,
    )
    await db.commit()
    return ok_response(data)


@router.get("/checkout/sessions/{session_code}/status")
async def get_session_status_route(
    session_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    data = await get_checkout_session_status(
        db,
        customer_id=actor.customer.id,
        session_code=session_code,
        settings=settings,
    )
    await db.commit()
    return ok_response(data)


@router.post("/checkout/sessions/{session_code}/confirmed-viewed")
async def mark_confirmed_viewed_route(
    session_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    sess_data = await get_checkout_session(
        db, customer_id=actor.customer.id, session_code=session_code
    )
    from sqlalchemy import select

    from app.models.checkout_v2 import CheckoutSession

    sess = await db.scalar(
        select(CheckoutSession).where(CheckoutSession.session_code == sess_data["sessionCode"])
    )
    if sess is not None:
        await record_checkout_event(db, session_id=sess.id, event="confirmed_viewed")
        await db.commit()
    return ok_response({"recorded": True})


@router.get("/orders/{order_code}/calendar.ics")
async def order_calendar_ics_route(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> Response:
    from app.services.order_actions_service import generate_order_ics_v2

    ics_text = await generate_order_ics_v2(db, customer_id=actor.customer.id, order_code=order_code)
    return Response(
        content=ics_text,
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{order_code}-delivery.ics"'},
    )


@router.get("/admin/reports/checkout-funnel")
async def checkout_funnel_report_route(
    actor: Annotated[
        PermissionActor,
        require_any_permission(
            [
                "refund.prepare",
                "refund.approve",
                "refund.release",
                "cod.deposit.verify",
                "audit.view",
            ]
        ),
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
    fromDate: date | None = Query(default=None),
    toDate: date | None = Query(default=None),
) -> dict[str, Any]:
    del actor
    data = await get_checkout_funnel_report(db, from_date=fromDate, to_date=toDate)
    return ok_response(data)
