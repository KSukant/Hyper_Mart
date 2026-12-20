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
)
from app.auth.permissions import (
    compute_effective_permissions,
    public,
    require_authenticated_actor,
    require_staff_pending_ok,
)
from app.auth.sessions import (
    CUSTOMER_COOKIE_NAME,
    STAFF_COOKIE_NAME,
    clear_session_cookie,
    revoke_all_subject_sessions,
    revoke_session_by_raw_id,
    set_session_cookie,
)
from app.core.config import Settings, get_settings
from app.core.rate_limit import get_client_ip
from app.db.session import get_redis, get_session
from app.models.identity import CustomerAddress
from app.schemas.auth import (
    CustomerEmailOtpSendRequest,
    CustomerEmailOtpVerifyRequest,
    CustomerOtpSendRequest,
    CustomerOtpVerifyRequest,
    LogoutRequest,
    StaffLoginRequest,
    StaffPasswordChangeRequest,
    StaffTotpConfirmRequest,
    StaffTotpVerifyRequest,
)
from app.schemas.common import ok_response
from app.services.customer_auth import (
    customer_profile_dict,
    send_customer_email_otp,
    send_customer_otp,
    verify_customer_email_otp,
    verify_customer_otp,
)
from app.services.staff_auth import (
    change_staff_secret,
    confirm_staff_totp,
    login_staff,
    setup_staff_totp,
    verify_staff_totp,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _client_ip(request: Request) -> str | None:
    return get_client_ip(request, get_settings())


@router.get("/csrf")
async def issue_csrf_token(
    request: Request,
    response: Response,
    settings: Settings = Depends(get_settings),
    _: None = public(),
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
    _: None = public(),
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
    _: None = public(),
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


@router.post("/customer/email-otp/send")
async def customer_email_otp_send(
    body: CustomerEmailOtpSendRequest,
    request: Request,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    data = await send_customer_email_otp(
        db,
        redis,
        settings,
        raw_email=body.email,
        ip_address=_client_ip(request),
    )
    return ok_response(data)


@router.post("/inline/start")
async def inline_auth_start(
    body: dict[str, Any],
    request: Request,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    """Start inline OTP sign-in by phone or email without leaving checkout."""
    channel = str(body.get("channel") or ("email" if body.get("email") else "phone")).lower()
    if channel == "email":
        email = str(body.get("email") or body.get("identifier") or "")
        data = await send_customer_email_otp(
            db, redis, settings, raw_email=email, ip_address=_client_ip(request)
        )
    else:
        phone = str(body.get("phone") or body.get("identifier") or "")
        data = await send_customer_otp(
            db, redis, settings, raw_phone=phone, ip_address=_client_ip(request)
        )
    return ok_response(data)


@router.post("/inline/verify")
async def inline_auth_verify(
    body: dict[str, Any],
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    """Verify inline OTP, set session cookie, and optionally attach guest checkout items."""
    channel = str(body.get("channel") or ("email" if body.get("email") else "phone")).lower()
    code = str(body.get("code") or "")
    if channel == "email":
        email = str(body.get("email") or body.get("identifier") or "")
        raw_sid, data = await verify_customer_email_otp(
            db,
            redis,
            settings,
            raw_email=email,
            code=code,
            ip_address=_client_ip(request),
            user_agent=request.headers.get("User-Agent"),
        )
    else:
        phone = str(body.get("phone") or body.get("identifier") or "")
        raw_sid, data = await verify_customer_otp(
            db,
            redis,
            settings,
            raw_phone=phone,
            code=code,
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

    guest_items = body.get("guestItems")
    if isinstance(guest_items, list) and guest_items:
        from typing import Literal
        from uuid import UUID

        from app.services.checkout_v2_service import (
            CreateCheckoutSessionIn,
            SessionItemIn,
            create_checkout_session,
        )

        cust_id = UUID(str(data["customer"]["id"]))
        src: Literal["buy_now", "cart"] = "buy_now" if body.get("source") == "buy_now" else "cart"
        items_in = [SessionItemIn(**item) for item in guest_items]
        sess_data = await create_checkout_session(
            db,
            redis,
            customer_id=cust_id,
            payload=CreateCheckoutSessionIn(source=src, items=items_in),
        )
        await db.commit()
        data = {**data, "checkoutSession": sess_data}

    return ok_response(data)


@router.post("/customer/email-otp/verify")
async def customer_email_otp_verify(
    body: CustomerEmailOtpVerifyRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    raw_sid, data = await verify_customer_email_otp(
        db,
        redis,
        settings,
        raw_email=body.email,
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
    _: None = public(),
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


@router.post("/logout-all")
async def logout_all_sessions(
    response: Response,
    actor: AuthActor = require_authenticated_actor(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Revoke every active session for the authenticated customer or staff member."""
    count = await revoke_all_subject_sessions(
        db, redis, actor.session.subject_type, actor.session.subject_id
    )
    await db.commit()
    clear_session_cookie(response, "customer", settings)
    clear_session_cookie(response, "staff", settings)
    return ok_response({"revokedCount": count})


@router.get("/me")
async def get_me(
    actor: AuthActor = require_authenticated_actor(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    if isinstance(actor, CustomerActor):
        addr_count = int(
            await db.scalar(
                select(func.count())
                .select_from(CustomerAddress)
                .where(CustomerAddress.customer_id == actor.customer.id)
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
    # Permission code -> scope, so the UI can hide actions the backend would refuse.
    # Display only: every endpoint still enforces its own permission.
    permissions = (
        await compute_effective_permissions(db, redis, actor.staff, settings)
        if actor.session.totp_verified
        else {}
    )
    return ok_response(
        {
            "actorType": "staff",
            "permissions": permissions,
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


@router.post("/staff/login")
async def staff_login(
    body: StaffLoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
    _: None = public(),
) -> dict[str, Any]:
    raw_sid, abs_sec, data = await login_staff(
        db,
        redis,
        settings,
        employee_id=body.employeeId,
        credential=body.credential,
        portal=body.portal,
        ip_address=_client_ip(request),
        user_agent=request.headers.get("User-Agent"),
    )
    set_session_cookie(response, "staff", raw_sid, abs_sec, settings)
    set_csrf_cookie(response, settings)
    return ok_response(data)


@router.post("/staff/totp/setup")
async def staff_totp_setup(
    actor: StaffActor = require_staff_pending_ok(),
    db: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    data = await setup_staff_totp(db, settings, staff=actor.staff)
    return ok_response(data)


@router.post("/staff/totp/confirm")
async def staff_totp_confirm(
    body: StaffTotpConfirmRequest,
    request: Request,
    response: Response,
    actor: StaffActor = require_staff_pending_ok(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    new_sid, abs_sec, data = await confirm_staff_totp(
        db,
        redis,
        settings,
        staff=actor.staff,
        session=actor.session,
        code=body.code,
        ip_address=_client_ip(request),
        user_agent=request.headers.get("User-Agent"),
    )
    set_session_cookie(response, "staff", new_sid, abs_sec, settings)
    set_csrf_cookie(response, settings)
    return ok_response(data)


@router.post("/staff/totp/verify")
async def staff_totp_verify(
    body: StaffTotpVerifyRequest,
    request: Request,
    response: Response,
    actor: StaffActor = require_staff_pending_ok(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    new_sid, abs_sec, data = await verify_staff_totp(
        db,
        redis,
        settings,
        staff=actor.staff,
        session=actor.session,
        code=body.code,
        ip_address=_client_ip(request),
        user_agent=request.headers.get("User-Agent"),
    )
    set_session_cookie(response, "staff", new_sid, abs_sec, settings)
    set_csrf_cookie(response, settings)
    return ok_response(data)


@router.post("/staff/password/change")
async def staff_password_change(
    body: StaffPasswordChangeRequest,
    actor: StaffActor = require_staff_pending_ok(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    data = await change_staff_secret(
        db,
        redis,
        staff=actor.staff,
        session=actor.session,
        current_credential=body.currentCredential,
        new_credential=body.newCredential,
    )
    return ok_response(data)
