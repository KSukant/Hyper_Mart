"""API routes for Phone Orders ('Order on call'), public /pay/{token}, and admin reports."""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, public, require_permission
from app.db.session import get_redis, get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services import phone_orders_service as svc

router = APIRouter(tags=["phone-orders"])


class LookupIn(StrictRequestModel):
    phone: str = Field(..., min_length=10, max_length=20)


class CreateCustomerIn(StrictRequestModel):
    phone: str = Field(..., min_length=10, max_length=20)
    name: str = Field(..., min_length=2, max_length=160)
    email: str | None = Field(default=None, max_length=255)
    address: dict[str, Any]


class RevealIn(StrictRequestModel):
    field: str = Field(..., pattern=r"^(phone|email|address|all)$")
    reason: str = Field(..., min_length=3, max_length=255)


class CreateSessionIn(StrictRequestModel):
    customerId: UUID


class PatchSessionInBody(StrictRequestModel):
    items: list[dict[str, Any]] | None = None
    addressId: str | None = None
    slotDate: str | None = None
    slotCode: str | None = None
    paymentMethod: str | None = None
    substitutionPref: str | None = None
    returnRulesAckLines: list[str] | None = None
    compatAckSkus: list[str] | None = None
    verbalNotes: dict[str, Any] | None = None


class VerifyOtpIn(StrictRequestModel):
    otp: str = Field(..., min_length=4, max_length=12)
    quoteVersion: int = Field(..., ge=1)


class CancelPhoneOrderIn(StrictRequestModel):
    reason: str = Field(..., min_length=3, max_length=255)


class PayLinkVerifyIn(StrictRequestModel):
    gatewayOrderId: str = Field(..., min_length=3, max_length=120)
    gatewayPaymentId: str = Field(..., min_length=3, max_length=120)
    signature: str = Field(..., min_length=3, max_length=256)


@router.get("/phone-orders/public-info")
async def public_phone_orders_info(
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    _: None = public(),
) -> dict[str, Any]:
    s = await svc.get_phone_order_settings(db, redis)
    return ok_response(
        {
            "enabled": bool(s.get("enabled", True)),
            "number": str(s.get("number") or ""),
            "hours": str(s.get("hours") or "08:00-21:00"),
        }
    )


@router.post("/phone-orders/customers/lookup")
async def lookup_customer_route(
    body: LookupIn,
    actor: Annotated[PermissionActor, require_permission("customers.lookup_by_phone")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    return ok_response(
        await svc.lookup_customer_by_phone(db, redis, actor=actor, raw_phone=body.phone)
    )


@router.post("/phone-orders/customers", status_code=201)
async def create_customer_route(
    body: CreateCustomerIn,
    actor: Annotated[PermissionActor, require_permission("customers.create_basic")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    return ok_response(
        await svc.create_customer_by_staff(
            db,
            redis,
            actor=actor,
            raw_phone=body.phone,
            name=body.name,
            email=body.email,
            address_input=body.address,
        )
    )


@router.post("/phone-orders/customers/{customer_id}/reveal")
async def reveal_customer_route(
    customer_id: UUID,
    body: RevealIn,
    actor: Annotated[PermissionActor, require_permission("phone_orders.create")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(
        await svc.reveal_phone_customer_field(
            db, actor=actor, customer_id=customer_id, field=body.field, reason=body.reason
        )
    )


@router.get("/phone-orders/products/search")
async def search_products_route(
    _actor: Annotated[PermissionActor, require_permission("phone_orders.create")],
    db: Annotated[AsyncSession, Depends(get_session)],
    q: str = Query(default=""),
) -> dict[str, Any]:
    return ok_response({"items": await svc.search_phone_products(db, query=q)})


@router.post("/phone-orders/sessions", status_code=201)
async def create_session_route(
    body: CreateSessionIn,
    actor: Annotated[PermissionActor, require_permission("phone_orders.create")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    return ok_response(
        await svc.create_phone_session(db, redis, actor=actor, customer_id=body.customerId)
    )


@router.post("/phone-orders/sessions/{code}/same-as-last")
async def same_as_last_route(
    code: str,
    actor: Annotated[PermissionActor, require_permission("phone_orders.create")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    return ok_response(await svc.same_as_last_order(db, redis, actor=actor, session_code=code))


@router.patch("/phone-orders/sessions/{code}")
async def patch_session_route(
    code: str,
    body: PatchSessionInBody,
    actor: Annotated[PermissionActor, require_permission("phone_orders.create")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    return ok_response(
        await svc.patch_phone_session(
            db, redis, actor=actor, session_code=code, body=body.model_dump(exclude_none=True)
        )
    )


@router.post("/phone-orders/sessions/{code}/send-otp")
async def send_otp_route(
    code: str,
    actor: Annotated[PermissionActor, require_permission("phone_orders.create")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    return ok_response(await svc.send_phone_order_otp(db, redis, actor=actor, session_code=code))


@router.post("/phone-orders/sessions/{code}/verify-otp")
async def verify_otp_route(
    code: str,
    body: VerifyOtpIn,
    actor: Annotated[PermissionActor, require_permission("phone_orders.create")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    return ok_response(
        await svc.verify_phone_order_otp(
            db,
            redis,
            actor=actor,
            session_code=code,
            otp=body.otp,
            expected_quote_version=body.quoteVersion,
        )
    )


@router.get("/phone-orders/mine")
async def list_mine_route(
    actor: Annotated[PermissionActor, require_permission("phone_orders.view_own")],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
) -> dict[str, Any]:
    return ok_response({"items": await svc.list_my_phone_orders(db, actor=actor, status=status)})


@router.get("/phone-orders/{order_code}")
async def get_order_route(
    order_code: str,
    actor: Annotated[PermissionActor, require_permission("phone_orders.view_own")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(await svc.get_phone_order_detail(db, actor=actor, order_code=order_code))


@router.post("/phone-orders/{order_code}/payment-link/resend")
async def resend_link_route(
    order_code: str,
    actor: Annotated[PermissionActor, require_permission("phone_orders.create")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    return ok_response(await svc.resend_payment_link(db, redis, actor=actor, order_code=order_code))


@router.post("/phone-orders/{order_code}/switch-to-cod")
async def switch_to_cod_route(
    order_code: str,
    actor: Annotated[PermissionActor, require_permission("phone_orders.create")],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, Any]:
    return ok_response(
        await svc.switch_phone_order_to_cod(db, redis, actor=actor, order_code=order_code)
    )


@router.post("/phone-orders/{order_code}/cancel")
async def cancel_phone_order_route(
    order_code: str,
    body: CancelPhoneOrderIn,
    actor: Annotated[PermissionActor, require_permission("phone_orders.create")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(
        await svc.cancel_phone_order(db, actor=actor, order_code=order_code, reason=body.reason)
    )


# --- Public Payment Link ---


@router.get("/pay/{token}")
async def public_pay_summary_route(
    token: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: None = public(),
) -> dict[str, Any]:
    return ok_response(await svc.get_public_payment_link(db, token=token))


@router.post("/pay/{token}/start")
async def public_pay_start_route(
    token: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: None = public(),
) -> dict[str, Any]:
    return ok_response(await svc.start_public_payment_link(db, token=token))


@router.post("/pay/{token}/verify")
async def public_pay_verify_route(
    token: str,
    body: PayLinkVerifyIn,
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    _: None = public(),
) -> dict[str, Any]:
    return ok_response(
        await svc.verify_public_payment_link(
            db,
            redis,
            token=token,
            gateway_order_id=body.gatewayOrderId,
            gateway_payment_id=body.gatewayPaymentId,
            signature=body.signature,
        )
    )


# --- Ops / Admin ---


@router.get("/admin/phone-orders")
async def admin_phone_orders_list_route(
    actor: Annotated[PermissionActor, require_permission("phone_orders.view_all")],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
) -> dict[str, Any]:
    return ok_response({"items": await svc.list_my_phone_orders(db, actor=actor, status=status)})


@router.get("/admin/phone-orders/report")
async def admin_phone_orders_report_route(
    _actor: Annotated[PermissionActor, require_permission("phone_orders.reports")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response(await svc.admin_phone_orders_report(db))
