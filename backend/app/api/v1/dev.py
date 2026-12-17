from __future__ import annotations

import json
from collections.abc import Awaitable
from typing import Any, cast

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import public, require_customer
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.integrations.email_resend import DEV_EMAIL_OUTBOX_KEY
from app.integrations.razorpay import compute_checkout_signature
from app.models.orders import Order
from app.models.payments import Payment, PaymentAttempt
from app.schemas.common import ok_response
from app.services.customer_auth import read_dev_otp_inbox
from app.services.payment_service import verify_browser_payment

router = APIRouter(prefix="/dev", tags=["dev"])


def _ensure_dev(settings: Settings) -> None:
    if settings.APP_ENV != "development":
        raise AppError(code="NOT_FOUND", message="Not found", http_status=404)


@router.get("/otp-inbox")
async def get_dev_otp_inbox(
    phone: str = Query(..., min_length=10, max_length=16),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    """Development-only endpoint to retrieve the latest encrypted OTP for a phone."""
    _ensure_dev(settings)
    data = await read_dev_otp_inbox(redis, settings, raw_phone=phone)
    return ok_response(data)


@router.get("/sms-inbox")
async def get_dev_sms_inbox(
    limit: int = Query(default=25, ge=1, le=100),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    """Development-only endpoint to inspect transactional dev SMS messages."""
    _ensure_dev(settings)
    raw = await cast(Awaitable[list[Any]], redis.lrange("hm:dev:sms_inbox", 0, limit - 1))
    items = [json.loads(x) for x in raw]
    return ok_response({"items": items})


class MockPaymentSimRequest(BaseModel):
    outcome: str = "success"  # "success" | "failure"


@router.post("/mock-payment/{order_code}")
async def simulate_dev_mock_payment(
    order_code: str,
    body: MockPaymentSimRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Development-only endpoint to simulate mock Razorpay payment success or failure."""
    _ensure_dev(settings)
    if settings.PAYMENT_MODE != "mock":
        raise AppError(code="NOT_FOUND", message="Not found", http_status=404)

    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == actor.customer.id)
    )
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)

    payment = await db.scalar(select(Payment).where(Payment.order_id == order.id))
    if payment is None or not payment.gateway_order_id:
        raise AppError(code="NOT_FOUND", message="Online payment not found", http_status=404)

    if body.outcome == "failure":
        attempt = await db.scalar(
            select(PaymentAttempt)
            .where(PaymentAttempt.payment_id == payment.id)
            .order_by(PaymentAttempt.created_at.desc())
        )
        if attempt is not None:
            attempt.status = "failed"
            attempt.error_code = "MOCK_FAILED"
            attempt.error_description = "Simulated payment failure in dev mode"
        payment.status = "failed"
        await db.commit()
        return ok_response(
            {
                "orderCode": order.order_code,
                "orderStatus": order.status,
                "paymentStatus": payment.status,
                "outcome": "failure",
            }
        )

    if body.outcome != "success":
        raise AppError(
            code="VALIDATION_ERROR",
            message="outcome must be 'success' or 'failure'",
            http_status=422,
        )

    gw_pay_id = f"pay_mock_{order.order_code}"
    sig = compute_checkout_signature(
        payment.gateway_order_id, gw_pay_id, settings.razorpay_key_secret
    )
    res = await verify_browser_payment(
        db,
        customer_id=actor.customer.id,
        gateway_order_id=payment.gateway_order_id,
        gateway_payment_id=gw_pay_id,
        signature=sig,
        settings=settings,
    )
    await db.refresh(order)
    return ok_response({**res, "orderStatus": order.status, "outcome": "success"})


@router.get("/email-outbox")
async def get_dev_email_outbox(
    limit: int = Query(default=25, ge=1, le=100),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    """Development-only endpoint to inspect dev email outbox messages."""
    _ensure_dev(settings)
    raw = await cast(Awaitable[list[Any]], redis.lrange(DEV_EMAIL_OUTBOX_KEY, 0, limit - 1))
    items = [json.loads(x) for x in raw]
    return ok_response({"items": items})


class MockPaymentSimRequest(BaseModel):
    outcome: str = "success"  # "success" | "failure"


@router.post("/mock-payment/{order_code}")
async def simulate_dev_mock_payment(
    order_code: str,
    body: MockPaymentSimRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Development-only endpoint to simulate mock Razorpay payment success or failure."""
    _ensure_dev(settings)
    if settings.PAYMENT_MODE != "mock":
        raise AppError(code="NOT_FOUND", message="Not found", http_status=404)

    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == actor.customer.id)
    )
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)

    payment = await db.scalar(select(Payment).where(Payment.order_id == order.id))
    if payment is None or not payment.gateway_order_id:
        raise AppError(code="NOT_FOUND", message="Online payment not found", http_status=404)

    if body.outcome == "failure":
        attempt = await db.scalar(
            select(PaymentAttempt)
            .where(PaymentAttempt.payment_id == payment.id)
            .order_by(PaymentAttempt.created_at.desc())
        )
        if attempt is not None:
            attempt.status = "failed"
            attempt.error_code = "MOCK_FAILED"
            attempt.error_description = "Simulated payment failure in dev mode"
        payment.status = "failed"
        await db.commit()
        return ok_response(
            {
                "orderCode": order.order_code,
                "orderStatus": order.status,
                "paymentStatus": payment.status,
                "outcome": "failure",
            }
        )

    if body.outcome != "success":
        raise AppError(
            code="VALIDATION_ERROR",
            message="outcome must be 'success' or 'failure'",
            http_status=422,
        )

    gw_pay_id = f"pay_mock_{order.order_code}"
    sig = compute_checkout_signature(
        payment.gateway_order_id, gw_pay_id, settings.razorpay_key_secret
    )
    res = await verify_browser_payment(
        db,
        customer_id=actor.customer.id,
        gateway_order_id=payment.gateway_order_id,
        gateway_payment_id=gw_pay_id,
        signature=sig,
        settings=settings,
    )
    await db.refresh(order)
    return ok_response({**res, "orderStatus": order.status, "outcome": "success"})
