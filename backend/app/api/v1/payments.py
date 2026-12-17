from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Request
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import public, require_customer
from app.core.config import Settings, get_settings
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.payment_service import (
    handle_razorpay_webhook,
    retry_online_payment,
    verify_browser_payment,
)

router = APIRouter(prefix="/payments", tags=["payments"])


class VerifyPaymentRequest(StrictRequestModel):
    gatewayOrderId: str = Field(..., min_length=4, max_length=120)
    gatewayPaymentId: str = Field(..., min_length=4, max_length=120)
    signature: str = Field(..., min_length=8, max_length=256)


@router.post("/{order_code}/retry")
async def retry_payment(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    data = await retry_online_payment(
        db,
        customer_id=actor.customer.id,
        order_code=order_code,
        settings=settings,
    )
    await db.commit()
    return ok_response(data)


@router.post("/verify")
async def verify_payment(
    body: VerifyPaymentRequest,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    data = await verify_browser_payment(
        db,
        customer_id=actor.customer.id,
        gateway_order_id=body.gatewayOrderId,
        gateway_payment_id=body.gatewayPaymentId,
        signature=body.signature,
        settings=settings,
    )
    await db.commit()
    return ok_response(data)


@router.post("/webhooks/razorpay")
async def razorpay_webhook(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
    x_razorpay_signature: Annotated[str, Header(alias="X-Razorpay-Signature")] = "",
    x_razorpay_event_id: Annotated[str | None, Header(alias="X-Razorpay-Event-Id")] = None,
    _: None = public(),
) -> dict[str, Any]:
    raw_body = await request.body()
    forwarded = request.headers.get("X-Forwarded-For")
    client_ip = (
        forwarded.split(",")[0].strip()
        if forwarded
        else (request.client.host if request.client else None)
    )
    data = await handle_razorpay_webhook(
        db,
        raw_body=raw_body,
        signature=x_razorpay_signature,
        event_id_header=x_razorpay_event_id,
        client_ip=client_ip,
        settings=settings,
    )
    await db.commit()
    return ok_response(data)
