from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from typing import Any

from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.sessions import create_session
from app.core.config import Settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.masking import mask_email
from app.core.security import (
    decrypt_secret,
    encrypt_secret,
    generate_otp,
    hmac_sha256,
    hmac_verify,
    mask_phone,
    normalize_indian_phone,
)
from app.integrations.email_resend import render_otp_email, send_email
from app.integrations.msg91 import send_otp_sms
from app.models.identity import Customer, CustomerAddress, LoginAttempt, OtpCode

_DEV_OTP_PREFIX = "hm:dev_otp:"
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def normalize_email(raw: str) -> str:
    cleaned = raw.strip().lower()
    if not cleaned or len(cleaned) > 255 or not _EMAIL_RE.match(cleaned):
        raise AppError(
            code="VALIDATION_ERROR",
            message="Enter a valid email address.",
            http_status=422,
        )
    return cleaned


async def _incr_window(redis: Redis, key: str, window_seconds: int) -> tuple[int, int]:
    count = await redis.incr(key)
    if count == 1:
        await redis.expire(key, window_seconds)
        ttl = window_seconds
    else:
        ttl = await redis.ttl(key)
        if ttl < 0:
            await redis.expire(key, window_seconds)
            ttl = window_seconds
    return int(count), int(ttl)


def customer_profile_dict(customer: Customer, addresses_count: int) -> dict[str, Any]:
    return {
        "id": str(customer.id),
        "customerCode": customer.customer_code,
        "fullName": customer.full_name,
        "phone": mask_phone(customer.phone_e164) if customer.phone_e164 else None,
        "email": customer.email,
        "emailVerified": customer.email_verified,
        "language": customer.language,
        "otpVerified": customer.otp_verified,
        "profileCompleted": customer.profile_completed,
        "termsAcceptedVersion": customer.terms_accepted_version,
        "termsAcceptedAt": customer.terms_accepted_at.isoformat()
        if customer.terms_accepted_at
        else None,
        "isMember": customer.is_member,
        "addressesCount": addresses_count,
    }


async def send_customer_otp(
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
    *,
    raw_phone: str,
    ip_address: str | None,
) -> dict[str, Any]:
    phone_e164 = normalize_indian_phone(raw_phone)
    ip_hash = hmac_sha256(ip_address, settings.SESSION_SECRET) if ip_address else None

    cooldown_key = f"hm:otp:cooldown:{phone_e164}"
    cooldown_ttl = await redis.ttl(cooldown_key)
    if cooldown_ttl and cooldown_ttl > 0:
        raise AppError(
            code="RATE_LIMITED",
            message=f"Please wait {cooldown_ttl}s before requesting another OTP",
            http_status=429,
            details={"retryAfterSeconds": int(cooldown_ttl)},
        )

    phone_count, phone_ttl = await _incr_window(
        redis, f"hm:otp:phone:{phone_e164}", settings.OTP_PHONE_WINDOW_SECONDS
    )
    if phone_count > settings.OTP_PHONE_MAX_SENDS:
        raise AppError(
            code="RATE_LIMITED",
            message="Too many OTP requests for this mobile number. Try again later.",
            http_status=429,
            details={"retryAfterSeconds": phone_ttl},
        )
    phone_day, phone_day_ttl = await _incr_window(redis, f"hm:otp:day:phone:{phone_e164}", 86400)
    if phone_day > settings.OTP_PHONE_MAX_PER_DAY:
        raise AppError(
            code="RATE_LIMITED",
            message="Daily OTP limit reached for this mobile number. Try again tomorrow.",
            http_status=429,
            details={"retryAfterSeconds": phone_day_ttl},
        )

    if ip_hash:
        ip_count, ip_ttl = await _incr_window(
            redis, f"hm:otp:ip:{ip_hash}", settings.OTP_IP_WINDOW_SECONDS
        )
        if ip_count > settings.OTP_IP_MAX_SENDS:
            raise AppError(
                code="RATE_LIMITED",
                message="Too many OTP requests from this network. Try again later.",
                http_status=429,
                details={"retryAfterSeconds": ip_ttl},
            )
        ip_day, ip_day_ttl = await _incr_window(redis, f"hm:otp:day:ip:{ip_hash}", 86400)
        if ip_day > settings.OTP_IP_MAX_PER_DAY:
            raise AppError(
                code="RATE_LIMITED",
                message="Daily OTP limit reached from this network. Try again tomorrow.",
                http_status=429,
                details={"retryAfterSeconds": ip_day_ttl},
            )

    otp = generate_otp(6)
    otp_hash = hmac_sha256(f"{phone_e164}:{otp}", settings.otp_hmac_secret)
    now = datetime.now(UTC)

    db.add(
        OtpCode(
            phone_e164=phone_e164,
            otp_hash=otp_hash,
            purpose="login",
            attempts=0,
            expires_at=now + timedelta(seconds=settings.OTP_TTL_SECONDS),
        )
    )
    db.add(
        LoginAttempt(
            subject_key=mask_phone(phone_e164),
            subject_type="customer",
            success=True,
            reason="otp_sent",
            ip_hash=ip_hash,
        )
    )
    await db.flush()

    await redis.set(cooldown_key, "1", ex=settings.OTP_RESEND_COOLDOWN_SECONDS)

    if settings.OTP_DELIVERY_MODE == "dev_inbox":
        if settings.APP_ENV != "development":
            raise AppError(
                code="CONFIG_ERROR",
                message="dev_inbox OTP delivery is only allowed in development",
                http_status=500,
            )
        encrypted = encrypt_secret(otp, settings.totp_encryption_key)
        await redis.set(f"{_DEV_OTP_PREFIX}{phone_e164}", encrypted, ex=settings.OTP_TTL_SECONDS)
    else:
        await send_otp_sms(phone_e164, otp, settings)

    await db.commit()
    return {
        "sent": True,
        "expiresInSec": settings.OTP_TTL_SECONDS,
        "message": "If this mobile number is valid, a 6-digit OTP has been sent.",
    }


async def read_dev_otp_inbox(
    redis: Redis,
    settings: Settings,
    *,
    raw_phone: str,
) -> dict[str, Any]:
    if settings.APP_ENV != "development":
        raise AppError(code="NOT_FOUND", message="Not found", http_status=404)
    phone_e164 = normalize_indian_phone(raw_phone)
    encrypted = await redis.get(f"{_DEV_OTP_PREFIX}{phone_e164}")
    if not encrypted:
        raise AppError(
            code="OTP_NOT_FOUND",
            message="No active OTP found for this mobile number",
            http_status=404,
        )
    code = decrypt_secret(encrypted, settings.totp_encryption_key)
    return {"phone": mask_phone(phone_e164), "code": code}


async def verify_customer_otp(
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
    *,
    raw_phone: str,
    code: str,
    ip_address: str | None,
    user_agent: str | None,
) -> tuple[str, dict[str, Any]]:
    phone_e164 = normalize_indian_phone(raw_phone)
    ip_hash = hmac_sha256(ip_address, settings.SESSION_SECRET) if ip_address else None
    now = datetime.now(UTC)

    otp_row = await db.scalar(
        select(OtpCode)
        .where(
            OtpCode.phone_e164 == phone_e164,
            OtpCode.purpose == "login",
            OtpCode.consumed_at.is_(None),
            OtpCode.expires_at > now,
        )
        .order_by(OtpCode.created_at.desc())
        .limit(1)
    )

    if otp_row is None or otp_row.attempts >= settings.OTP_MAX_VERIFY_ATTEMPTS:
        db.add(
            LoginAttempt(
                subject_key=mask_phone(phone_e164),
                subject_type="customer",
                success=False,
                reason="otp_invalid_or_expired",
                ip_hash=ip_hash,
            )
        )
        await db.commit()
        raise AppError(
            code="INVALID_OTP",
            message="Invalid or expired OTP. Please request a new one.",
            http_status=401,
        )

    is_match = hmac_verify(
        f"{phone_e164}:{code.strip()}",
        otp_row.otp_hash,
        settings.otp_hmac_secret,
    )
    if not is_match:
        otp_row.attempts += 1
        if otp_row.attempts >= settings.OTP_MAX_VERIFY_ATTEMPTS:
            otp_row.consumed_at = now
        db.add(
            LoginAttempt(
                subject_key=mask_phone(phone_e164),
                subject_type="customer",
                success=False,
                reason="otp_mismatch",
                ip_hash=ip_hash,
            )
        )
        await db.commit()
        raise AppError(
            code="INVALID_OTP",
            message="Invalid or expired OTP. Please check and try again.",
            http_status=401,
        )

    otp_row.consumed_at = now

    customer = await db.scalar(select(Customer).where(Customer.phone_e164 == phone_e164))
    if customer is None:
        customer_code = await next_business_code(db, "CUST")
        customer = Customer(
            customer_code=customer_code,
            full_name=f"Customer {phone_e164[-4:]}",
            phone_e164=phone_e164,
            otp_verified=True,
            profile_completed=False,
        )
        db.add(customer)
        await db.flush()
    else:
        if customer.blocked:
            db.add(
                LoginAttempt(
                    subject_key=mask_phone(phone_e164),
                    subject_type="customer",
                    success=False,
                    reason="customer_blocked",
                    ip_hash=ip_hash,
                )
            )
            await db.commit()
            raise AppError(
                code="ACCOUNT_BLOCKED",
                message="Your account has been restricted. Please contact support.",
                http_status=403,
            )
        customer.otp_verified = True
        if not customer.full_name.strip() or (
            customer.full_name.startswith("Customer ") and customer.terms_accepted_at is None
        ):
            customer.profile_completed = False

    raw_sid, _ = await create_session(
        db,
        redis,
        subject_type="customer",
        subject_id=customer.id,
        role_code=None,
        tier=None,
        totp_verified=False,
        ip_address=ip_address,
        user_agent=user_agent,
        settings=settings,
    )
    db.add(
        LoginAttempt(
            subject_key=mask_phone(phone_e164),
            subject_type="customer",
            success=True,
            reason="otp_verified",
            ip_hash=ip_hash,
        )
    )

    addr_count = int(
        await db.scalar(
            select(func.count())
            .select_from(CustomerAddress)
            .where(CustomerAddress.customer_id == customer.id)
        )
        or 0
    )

    await db.commit()
    await redis.delete(f"{_DEV_OTP_PREFIX}{phone_e164}")
    return raw_sid, {"customer": customer_profile_dict(customer, addr_count)}


async def send_customer_email_otp(
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
    *,
    raw_email: str,
    ip_address: str | None,
) -> dict[str, Any]:
    email = normalize_email(raw_email)
    ip_hash = hmac_sha256(ip_address, settings.SESSION_SECRET) if ip_address else None

    cooldown_key = f"hm:otp:email_cooldown:{email}"
    cooldown_ttl = await redis.ttl(cooldown_key)
    if cooldown_ttl and cooldown_ttl > 0:
        raise AppError(
            code="RATE_LIMITED",
            message=f"Please wait {cooldown_ttl}s before requesting another OTP",
            http_status=429,
            details={"retryAfterSeconds": int(cooldown_ttl)},
        )

    email_count, email_ttl = await _incr_window(
        redis, f"hm:otp:email:{email}", settings.OTP_PHONE_WINDOW_SECONDS
    )
    if email_count > settings.OTP_PHONE_MAX_SENDS:
        raise AppError(
            code="RATE_LIMITED",
            message="Too many OTP requests for this email address. Try again later.",
            http_status=429,
            details={"retryAfterSeconds": email_ttl},
        )
    email_day, email_day_ttl = await _incr_window(redis, f"hm:otp:day:email:{email}", 86400)
    if email_day > settings.OTP_PHONE_MAX_PER_DAY:
        raise AppError(
            code="RATE_LIMITED",
            message="Daily OTP limit reached for this email address. Try again tomorrow.",
            http_status=429,
            details={"retryAfterSeconds": email_day_ttl},
        )

    if ip_hash:
        ip_count, ip_ttl = await _incr_window(
            redis, f"hm:otp:ip:{ip_hash}", settings.OTP_IP_WINDOW_SECONDS
        )
        if ip_count > settings.OTP_IP_MAX_SENDS:
            raise AppError(
                code="RATE_LIMITED",
                message="Too many OTP requests from this network. Try again later.",
                http_status=429,
                details={"retryAfterSeconds": ip_ttl},
            )
        ip_day, ip_day_ttl = await _incr_window(redis, f"hm:otp:day:ip:{ip_hash}", 86400)
        if ip_day > settings.OTP_IP_MAX_PER_DAY:
            raise AppError(
                code="RATE_LIMITED",
                message="Daily OTP limit reached from this network. Try again tomorrow.",
                http_status=429,
                details={"retryAfterSeconds": ip_day_ttl},
            )

    otp = generate_otp(6)
    otp_hash = hmac_sha256(f"{email}:{otp}", settings.otp_hmac_secret)
    now = datetime.now(UTC)

    db.add(
        OtpCode(
            phone_e164=None,
            email=email,
            otp_hash=otp_hash,
            purpose="login",
            attempts=0,
            expires_at=now + timedelta(seconds=settings.OTP_TTL_SECONDS),
        )
    )
    db.add(
        LoginAttempt(
            subject_key=mask_email(email) or "***",
            subject_type="customer",
            success=True,
            reason="email_otp_sent",
            ip_hash=ip_hash,
        )
    )
    await db.flush()
    await redis.set(cooldown_key, "1", ex=settings.OTP_RESEND_COOLDOWN_SECONDS)

    ttl_minutes = max(1, settings.OTP_TTL_SECONDS // 60)
    subject, text_body, html_body = render_otp_email(otp, ttl_minutes=ttl_minutes)
    await send_email(
        email,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        template_key="auth.email_otp",
        settings=settings,
        redis=redis,
    )

    await db.commit()
    return {
        "sent": True,
        "expiresInSec": settings.OTP_TTL_SECONDS,
        "message": "If this email address is valid, a 6-digit OTP has been sent.",
    }


async def verify_customer_email_otp(
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
    *,
    raw_email: str,
    code: str,
    ip_address: str | None,
    user_agent: str | None,
) -> tuple[str, dict[str, Any]]:
    email = normalize_email(raw_email)
    ip_hash = hmac_sha256(ip_address, settings.SESSION_SECRET) if ip_address else None
    now = datetime.now(UTC)
    masked = mask_email(email) or "***"

    otp_row = await db.scalar(
        select(OtpCode)
        .where(
            OtpCode.email == email,
            OtpCode.purpose == "login",
            OtpCode.consumed_at.is_(None),
            OtpCode.expires_at > now,
        )
        .order_by(OtpCode.created_at.desc())
        .limit(1)
    )

    if otp_row is None or otp_row.attempts >= settings.OTP_MAX_VERIFY_ATTEMPTS:
        db.add(
            LoginAttempt(
                subject_key=masked,
                subject_type="customer",
                success=False,
                reason="email_otp_invalid_or_expired",
                ip_hash=ip_hash,
            )
        )
        await db.commit()
        raise AppError(
            code="INVALID_OTP",
            message="Invalid or expired OTP. Please request a new one.",
            http_status=401,
        )

    is_match = hmac_verify(
        f"{email}:{code.strip()}",
        otp_row.otp_hash,
        settings.otp_hmac_secret,
    )
    if not is_match:
        otp_row.attempts += 1
        if otp_row.attempts >= settings.OTP_MAX_VERIFY_ATTEMPTS:
            otp_row.consumed_at = now
        db.add(
            LoginAttempt(
                subject_key=masked,
                subject_type="customer",
                success=False,
                reason="email_otp_mismatch",
                ip_hash=ip_hash,
            )
        )
        await db.commit()
        raise AppError(
            code="INVALID_OTP",
            message="Invalid or expired OTP. Please check and try again.",
            http_status=401,
        )

    otp_row.consumed_at = now

    customer = await db.scalar(select(Customer).where(func.lower(Customer.email) == email))
    if customer is None:
        customer_code = await next_business_code(db, "CUST")
        local_part = email.split("@", 1)[0][:12] or "User"
        customer = Customer(
            customer_code=customer_code,
            full_name=f"Customer {local_part}",
            phone_e164=None,
            email=email,
            email_verified=True,
            otp_verified=True,
            profile_completed=False,
        )
        db.add(customer)
        await db.flush()
    else:
        if customer.blocked:
            db.add(
                LoginAttempt(
                    subject_key=masked,
                    subject_type="customer",
                    success=False,
                    reason="customer_blocked",
                    ip_hash=ip_hash,
                )
            )
            await db.commit()
            raise AppError(
                code="ACCOUNT_BLOCKED",
                message="Your account has been restricted. Please contact support.",
                http_status=403,
            )
        customer.email_verified = True
        customer.otp_verified = True
        if not customer.full_name.strip() or (
            customer.full_name.startswith("Customer ") and customer.terms_accepted_at is None
        ):
            customer.profile_completed = False

    raw_sid, _ = await create_session(
        db,
        redis,
        subject_type="customer",
        subject_id=customer.id,
        role_code=None,
        tier=None,
        totp_verified=False,
        ip_address=ip_address,
        user_agent=user_agent,
        settings=settings,
    )
    db.add(
        LoginAttempt(
            subject_key=masked,
            subject_type="customer",
            success=True,
            reason="email_otp_verified",
            ip_hash=ip_hash,
        )
    )

    addr_count = int(
        await db.scalar(
            select(func.count())
            .select_from(CustomerAddress)
            .where(CustomerAddress.customer_id == customer.id)
        )
        or 0
    )

    await db.commit()
    return raw_sid, {"customer": customer_profile_dict(customer, addr_count)}
