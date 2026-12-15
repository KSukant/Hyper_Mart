from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.csrf import set_csrf_cookie
from app.auth.deps import (
    AuthActor,
    CustomerActor,
    StaffActor,
    get_current_actor,
)
from app.auth.sessions import (
    CUSTOMER_COOKIE_NAME,
    STAFF_COOKIE_NAME,
    clear_session_cookie,
    revoke_session_by_raw_id,
    set_session_cookie,
)
from app.core.config import Settings, get_settings
from app.db.session import get_redis, get_session
from app.models.identity import CustomerAddress
from app.schemas.auth import (
    CustomerOtpSendRequest,
    CustomerOtpVerifyRequest,
    LogoutRequest,
)
from app.schemas.common import ok_response
from app.services.customer_auth import (
    customer_profile_dict,
    send_customer_otp,
    verify_customer_otp,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("X-Forwarded-For")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


@router.get("/csrf")
async def issue_csrf_token(
    request: Request,
    response: Response,
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Issue a double-submit CSRF cookie (hm_csrf)."""
    existing = request.cookies.get("hm_csrf")
    set_csrf_cookie(response, settings, token=existing or None)
    return ok_response({"issued": True})


@router.post("/customer/otp/send")
async def customer_otp_send(
    body: CustomerOtpSendRequest,
    request: Request,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    data = await send_customer_otp(
        db,
        redis,
        settings,
        raw_phone=body.phone,
        ip_address=_client_ip(request),
    )
    return ok_response(data)


@router.post("/customer/otp/verify")
async def customer_otp_verify(
    body: CustomerOtpVerifyRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    raw_sid, data = await verify_customer_otp(
        db,
        redis,
        settings,
        raw_phone=body.phone,
        code=body.code,
        ip_address=_client_ip(request),
        user_agent=request.headers.get("User-Agent"),
    )
    set_session_cookie(
        response,
        "customer",
        raw_sid,
        settings.CUSTOMER_SESSION_ABS_SECONDS,
        settings,
    )
    set_csrf_cookie(response, settings)
    return ok_response(data)


@router.post("/logout")
async def logout(
    request: Request,
    response: Response,
    body: LogoutRequest | None = None,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    scope = body.scope if body else "all"
    if scope in ("customer", "all"):
        cust_sid = request.cookies.get(CUSTOMER_COOKIE_NAME)
        if cust_sid:
            await revoke_session_by_raw_id(db, redis, cust_sid, settings)
        clear_session_cookie(response, "customer", settings)
    if scope in ("staff", "all"):
        staff_sid = request.cookies.get(STAFF_COOKIE_NAME)
        if staff_sid:
            await revoke_session_by_raw_id(db, redis, staff_sid, settings)
        clear_session_cookie(response, "staff", settings)
    await db.commit()
    return ok_response({"loggedOut": True})


@router.get("/me")
async def get_me(
    actor: AuthActor = Depends(get_current_actor),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    if isinstance(actor, CustomerActor):
        addr_count = int(
            await db.scalar(
                select(func.count()).select_from(CustomerAddress).where(
                    CustomerAddress.customer_id == actor.customer.id
                )
            )
            or 0
        )
        return ok_response(
            {
                "actorType": "customer",
                "customer": customer_profile_dict(actor.customer, addr_count),
            }
        )

    assert isinstance(actor, StaffActor)
    return ok_response(
        {
            "actorType": "staff",
            "staff": {
                "id": str(actor.staff.id),
                "employeeId": actor.staff.employee_id,
                "name": actor.staff.name,
                "roleCode": actor.staff.role_code,
                "portal": actor.staff.portal,
                "warehouseCode": actor.staff.warehouse_code,
                "tier": actor.session.tier,
                "totpEnabled": actor.staff.totp_enabled,
                "totpVerified": actor.session.totp_verified,
                "mustChangeSecret": actor.staff.must_change_secret,
            },
        }
    )
