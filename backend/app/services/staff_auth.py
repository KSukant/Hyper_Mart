from __future__ import annotations

import hmac
import io
import json
import re
import secrets
import time
from datetime import UTC, datetime, timedelta
from typing import Any

import pyotp
import qrcode
import qrcode.image.svg
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import invalidate_staff_permissions_cache
from app.auth.sessions import (
    ActiveSession,
    create_session,
    revoke_all_subject_sessions,
    revoke_session_by_id,
    rotate_session,
)
from app.auth.tiers import get_role_tier, get_staff_timeouts
from app.core.config import Settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.security import (
    decrypt_secret,
    encrypt_secret,
    hash_secret,
    hmac_sha256,
    verify_and_update_secret,
)
from app.models.governance import AuditLog
from app.models.identity import LoginAttempt, Session, Staff

_COMMON_PASSWORDS: frozenset[str] = frozenset(
    {
        "password",
        "password123",
        "password@123",
        "1234567890",
        "123456789012",
        "qwerty12345",
        "hypermart123",
        "admin123456",
        "welcome1234",
        "letmein1234",
    }
)
_PIN_RE = re.compile(r"^\d{6}$")


def _is_weak_pin(pin: str) -> bool:
    if not _PIN_RE.match(pin):
        return True
    if len(set(pin)) == 1:
        return True
    digits = [int(c) for c in pin]
    asc = all(digits[i + 1] - digits[i] == 1 for i in range(len(digits) - 1))
    desc = all(digits[i] - digits[i + 1] == 1 for i in range(len(digits) - 1))
    return asc or desc


def validate_new_secret(tier: int, employee_id: str, new_secret: str) -> None:
    if tier == 3:
        if _is_weak_pin(new_secret):
            raise AppError(
                code="WEAK_PIN",
                message="PIN must be 6 digits and cannot be repeated or sequential digits",
                http_status=422,
            )
        return

    min_len = 12 if tier == 1 else 10
    if len(new_secret) < min_len:
        raise AppError(
            code="WEAK_PASSWORD",
            message=f"Password must be at least {min_len} characters for Tier {tier} staff",
            http_status=422,
        )
    if not any(c.isalpha() for c in new_secret) or not any(c.isdigit() for c in new_secret):
        raise AppError(
            code="WEAK_PASSWORD",
            message="Password must include both letters and numbers",
            http_status=422,
        )
    lowered = new_secret.strip().lower()
    if employee_id.lower() in lowered or lowered in _COMMON_PASSWORDS:
        raise AppError(
            code="WEAK_PASSWORD",
            message="Password cannot contain your employee ID or be a common password",
            http_status=422,
        )


def _staff_profile_dict(staff: Staff, tier: int, totp_verified: bool) -> dict[str, Any]:
    return {
        "id": str(staff.id),
        "employeeId": staff.employee_id,
        "name": staff.name,
        "roleCode": staff.role_code,
        "portal": staff.portal,
        "warehouseCode": staff.warehouse_code,
        "tier": tier,
        "totpEnabled": staff.totp_enabled,
        "totpVerified": totp_verified,
        "mustChangeSecret": staff.must_change_secret,
    }


async def _emit_audit(
    db: AsyncSession,
    *,
    actor: Staff,
    action: str,
    entity_type: str,
    entity_id: str,
    details: dict[str, Any] | None = None,
) -> None:
    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action=action,
            entity=entity_type,
            entity_code=entity_id,
            after_state=json.dumps(details) if details else None,
        )
    )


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


def _verify_totp_with_replay(
    secret: str,
    code: str,
    last_used_step: int | None,
) -> int | None:
    cleaned = code.strip()
    if not cleaned.isdigit() or len(cleaned) != 6:
        return None
    totp = pyotp.TOTP(secret)
    current_step = int(time.time() // 30)
    for offset in (-1, 0, 1):
        step = current_step + offset
        expected = totp.at(step * 30)
        if hmac.compare_digest(expected, cleaned):
            if last_used_step is not None and step <= last_used_step:
                return None
            return step
    return None


async def login_staff(
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
    *,
    employee_id: str,
    credential: str,
    portal: str | None,
    ip_address: str | None,
    user_agent: str | None,
) -> tuple[str, int, dict[str, Any]]:
    emp_code = employee_id.strip().upper()
    ip_hash = hmac_sha256(ip_address, settings.SESSION_SECRET) if ip_address else None
    now = datetime.now(UTC)

    if ip_hash:
        ip_count, ip_ttl = await _incr_window(
            redis, f"hm:staff:ip:{ip_hash}", settings.STAFF_IP_WINDOW_SECONDS
        )
        if ip_count > settings.STAFF_IP_MAX_ATTEMPTS:
            raise AppError(
                code="RATE_LIMITED",
                message="Too many login attempts from this network. Try again later.",
                http_status=429,
                details={"retryAfterSeconds": ip_ttl},
            )

    staff = await db.scalar(select(Staff).where(Staff.employee_id == emp_code))
    if staff is None or not staff.active or (portal and staff.portal != portal):
        db.add(
            LoginAttempt(
                subject_key=emp_code,
                subject_type="staff",
                success=False,
                reason="invalid_or_inactive",
                ip_hash=ip_hash,
            )
        )
        await db.commit()
        raise AppError(
            code="INVALID_CREDENTIALS",
            message="Invalid employee ID or credentials",
            http_status=401,
        )

    if staff.locked_until is not None and staff.locked_until > now:
        retry_sec = max(1, int((staff.locked_until - now).total_seconds()))
        db.add(
            LoginAttempt(
                subject_key=emp_code,
                subject_type="staff",
                success=False,
                reason="account_locked",
                ip_hash=ip_hash,
            )
        )
        await db.commit()
        raise AppError(
            code="ACCOUNT_LOCKED",
            message="Account is temporarily locked due to failed login attempts",
            http_status=429,
            details={"retryAfterSeconds": retry_sec},
        )

    tier = get_role_tier(staff.role_code)
    stored_hash = staff.pin_hash if tier == 3 else staff.password_hash
    verified, upgraded_hash = (
        verify_and_update_secret(credential, stored_hash) if stored_hash else (False, None)
    )

    if not verified:
        fail_count, _ = await _incr_window(
            redis, f"hm:staff:fail:{emp_code}", settings.STAFF_LOCKOUT_WINDOW_SECONDS
        )
        staff.failed_attempts = max(staff.failed_attempts + 1, fail_count)
        if staff.failed_attempts >= settings.STAFF_LOCKOUT_THRESHOLD:
            staff.locked_until = now + timedelta(seconds=settings.STAFF_LOCKOUT_DURATION_SECONDS)
            db.add(
                LoginAttempt(
                    subject_key=emp_code,
                    subject_type="staff",
                    success=False,
                    reason="account_locked",
                    ip_hash=ip_hash,
                )
            )
            await _emit_audit(
                db,
                actor=staff,
                action="staff.locked_out",
                entity_type="staff",
                entity_id=staff.employee_id,
                details={"failedAttempts": staff.failed_attempts},
            )
            await db.commit()
            raise AppError(
                code="ACCOUNT_LOCKED",
                message="Account is temporarily locked due to failed login attempts",
                http_status=429,
                details={"retryAfterSeconds": settings.STAFF_LOCKOUT_DURATION_SECONDS},
            )

        db.add(
            LoginAttempt(
                subject_key=emp_code,
                subject_type="staff",
                success=False,
                reason="bad_credentials",
                ip_hash=ip_hash,
            )
        )
        await db.commit()
        raise AppError(
            code="INVALID_CREDENTIALS",
            message="Invalid employee ID or credentials",
            http_status=401,
        )

    if upgraded_hash:
        if tier == 3:
            staff.pin_hash = upgraded_hash
        else:
            staff.password_hash = upgraded_hash

    staff.failed_attempts = 0
    staff.locked_until = None
    await redis.delete(f"hm:staff:fail:{emp_code}")

    requires_totp = tier == 1 or staff.totp_enabled
    totp_verified = not requires_totp

    raw_sid, _ = await create_session(
        db,
        redis,
        subject_type="staff",
        subject_id=staff.id,
        role_code=staff.role_code,
        tier=tier,
        totp_verified=totp_verified,
        ip_address=ip_address,
        user_agent=user_agent,
        settings=settings,
    )
    db.add(
        LoginAttempt(
            subject_key=emp_code,
            subject_type="staff",
            success=True,
            reason="login_success",
            ip_hash=ip_hash,
        )
    )
    await _emit_audit(
        db,
        actor=staff,
        action="staff.login",
        entity_type="staff",
        entity_id=staff.employee_id,
        details={"tier": tier, "totpRequired": requires_totp},
    )
    await db.commit()

    _, abs_sec = get_staff_timeouts(tier, settings)
    return (
        raw_sid,
        abs_sec,
        {
            "staff": _staff_profile_dict(staff, tier, totp_verified),
            "totpRequired": requires_totp,
            "totpSetupRequired": tier == 1 and not staff.totp_enabled,
            "mustChangeSecret": staff.must_change_secret,
        },
    )


async def setup_staff_totp(
    db: AsyncSession,
    settings: Settings,
    *,
    staff: Staff,
) -> dict[str, Any]:
    if staff.totp_enabled:
        raise AppError(
            code="TOTP_ALREADY_ENABLED",
            message="Two-factor authentication is already enabled",
            http_status=409,
        )

    secret = pyotp.random_base32()
    staff.totp_secret_enc = encrypt_secret(secret, settings.totp_encryption_key)
    totp = pyotp.TOTP(secret)
    uri = totp.provisioning_uri(name=staff.employee_id, issuer_name="HyperMart Staff")

    buf = io.BytesIO()
    img = qrcode.make(uri, image_factory=qrcode.image.svg.SvgPathImage)
    img.save(buf)
    svg_str = buf.getvalue().decode("utf-8")

    await _emit_audit(
        db,
        actor=staff,
        action="staff.totp_setup_initiated",
        entity_type="staff",
        entity_id=staff.employee_id,
    )
    await db.commit()

    masked = f"{secret[:4]}****{secret[-4:]}"
    return {
        "otpauthUri": uri,
        "qrSvg": svg_str,
        "secretKey": secret,
        "secretMasked": masked,
    }


async def confirm_staff_totp(
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
    *,
    staff: Staff,
    session: ActiveSession,
    code: str,
    ip_address: str | None,
    user_agent: str | None,
) -> tuple[str, int, dict[str, Any]]:
    if not staff.totp_secret_enc:
        raise AppError(
            code="TOTP_NOT_INITIALIZED",
            message="Run TOTP setup before confirming",
            http_status=400,
        )

    secret = decrypt_secret(staff.totp_secret_enc, settings.totp_encryption_key)
    matched_step = _verify_totp_with_replay(secret, code, staff.totp_last_used_step)
    if matched_step is None:
        raise AppError(
            code="INVALID_TOTP",
            message="Invalid or already-used 2FA code",
            http_status=401,
        )

    staff.totp_enabled = True
    staff.totp_last_used_step = matched_step

    new_sid, new_session = await rotate_session(
        db,
        redis,
        session,
        totp_verified=True,
        ip_address=ip_address,
        user_agent=user_agent,
        settings=settings,
    )
    await _emit_audit(
        db,
        actor=staff,
        action="staff.totp_confirmed",
        entity_type="staff",
        entity_id=staff.employee_id,
    )
    await db.commit()

    tier = new_session.tier or get_role_tier(staff.role_code)
    _, abs_sec = get_staff_timeouts(tier, settings)
    return new_sid, abs_sec, {"staff": _staff_profile_dict(staff, tier, True)}


async def verify_staff_totp(
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
    *,
    staff: Staff,
    session: ActiveSession,
    code: str,
    ip_address: str | None,
    user_agent: str | None,
) -> tuple[str, int, dict[str, Any]]:
    if not staff.totp_enabled or not staff.totp_secret_enc:
        raise AppError(
            code="TOTP_NOT_ENABLED",
            message="Two-factor authentication is not enabled for this account",
            http_status=400,
        )

    fail_key = f"hm:totp:fail:{session.id}"
    secret = decrypt_secret(staff.totp_secret_enc, settings.totp_encryption_key)
    matched_step = _verify_totp_with_replay(secret, code, staff.totp_last_used_step)

    if matched_step is None:
        fails, _ = await _incr_window(redis, fail_key, 900)
        if fails >= settings.TOTP_MAX_VERIFY_ATTEMPTS:
            await revoke_session_by_id(db, redis, session.id, session.token_hash)
            await redis.delete(fail_key)
            await _emit_audit(
                db,
                actor=staff,
                action="staff.totp_session_revoked",
                entity_type="staff",
                entity_id=staff.employee_id,
                details={"attempts": fails},
            )
            await db.commit()
            raise AppError(
                code="TOTP_LOCKED",
                message="Too many invalid 2FA attempts. Please sign in again.",
                http_status=401,
            )
        await db.commit()
        raise AppError(
            code="INVALID_TOTP",
            message="Invalid or already-used 2FA code",
            http_status=401,
        )

    await redis.delete(fail_key)
    staff.totp_last_used_step = matched_step
    new_sid, new_session = await rotate_session(
        db,
        redis,
        session,
        totp_verified=True,
        ip_address=ip_address,
        user_agent=user_agent,
        settings=settings,
    )
    await _emit_audit(
        db,
        actor=staff,
        action="staff.totp_verified",
        entity_type="staff",
        entity_id=staff.employee_id,
    )
    await db.commit()

    tier = new_session.tier or get_role_tier(staff.role_code)
    _, abs_sec = get_staff_timeouts(tier, settings)
    return new_sid, abs_sec, {"staff": _staff_profile_dict(staff, tier, True)}


async def change_staff_secret(
    db: AsyncSession,
    redis: Redis,
    *,
    staff: Staff,
    session: ActiveSession,
    current_credential: str,
    new_credential: str,
) -> dict[str, Any]:
    tier = get_role_tier(staff.role_code)
    stored_hash = staff.pin_hash if tier == 3 else staff.password_hash
    verified, _ = verify_and_update_secret(current_credential, stored_hash or "")
    if not verified:
        raise AppError(
            code="INVALID_CREDENTIALS",
            message="Current password or PIN is incorrect",
            http_status=401,
        )

    if new_credential == current_credential:
        raise AppError(
            code="WEAK_PIN" if tier == 3 else "WEAK_PASSWORD",
            message="New password or PIN must be different from your current one",
            http_status=422,
        )
    validate_new_secret(tier, staff.employee_id, new_credential)
    new_hash = hash_secret(new_credential)
    if tier == 3:
        staff.pin_hash = new_hash
    else:
        staff.password_hash = new_hash
    staff.must_change_secret = False

    revoked_count = await revoke_all_subject_sessions(
        db, redis, "staff", staff.id, except_session_id=session.id
    )
    await _emit_audit(
        db,
        actor=staff,
        action="staff.secret_changed",
        entity_type="staff",
        entity_id=staff.employee_id,
        details={"revokedOtherSessions": revoked_count},
    )
    await db.commit()
    return {"changed": True, "revokedOtherSessions": revoked_count}


async def list_staff_sessions(
    db: AsyncSession,
    *,
    target_employee_id: str,
) -> list[dict[str, Any]]:
    emp_code = target_employee_id.strip().upper()
    staff = await db.scalar(select(Staff).where(Staff.employee_id == emp_code))
    if staff is None:
        raise AppError(code="NOT_FOUND", message="Staff account not found", http_status=404)

    now = datetime.now(UTC)
    rows = (
        await db.scalars(
            select(Session)
            .where(
                Session.subject_type == "staff",
                Session.subject_id == staff.id,
                Session.revoked_at.is_(None),
                Session.expires_at > now,
                Session.idle_expires_at > now,
            )
            .order_by(Session.created_at.desc())
        )
    ).all()

    return [
        {
            "id": str(row.id),
            "roleCode": row.role_code,
            "tier": row.tier,
            "totpVerified": row.totp_verified,
            "userAgent": row.user_agent,
            "lastSeenAt": row.last_seen_at.isoformat(),
            "idleExpiresAt": row.idle_expires_at.isoformat(),
            "expiresAt": row.expires_at.isoformat(),
            "createdAt": row.created_at.isoformat(),
        }
        for row in rows
    ]


async def admin_revoke_all_staff_sessions(
    db: AsyncSession,
    redis: Redis,
    *,
    actor_staff: Staff,
    target_employee_id: str,
) -> dict[str, Any]:
    emp_code = target_employee_id.strip().upper()
    target = await db.scalar(select(Staff).where(Staff.employee_id == emp_code))
    if target is None:
        raise AppError(code="NOT_FOUND", message="Staff account not found", http_status=404)

    revoked = await revoke_all_subject_sessions(db, redis, "staff", target.id)
    await _emit_audit(
        db,
        actor=actor_staff,
        action="staff.sessions_revoked_all",
        entity_type="staff",
        entity_id=target.employee_id,
        details={"revokedCount": revoked},
    )
    await db.commit()
    return {"revokedCount": revoked}


async def admin_reset_staff_secret(
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
    *,
    actor_staff: Staff,
    target_employee_id: str,
    new_secret: str | None = None,
    reason: str | None = None,
) -> dict[str, Any]:
    emp_code = target_employee_id.strip().upper()
    target = await db.scalar(select(Staff).where(Staff.employee_id == emp_code))
    if target is None:
        raise AppError(code="NOT_FOUND", message="Staff account not found", http_status=404)

    tier = get_role_tier(target.role_code)
    if new_secret:
        validate_new_secret(tier, target.employee_id, new_secret)
        temp_secret = new_secret
    elif tier == 3:
        while True:
            candidate = f"{secrets.randbelow(900000) + 100000}"
            if not _is_weak_pin(candidate):
                temp_secret = candidate
                break
    else:
        temp_secret = f"Hm#{secrets.token_urlsafe(12)}"

    hashed = hash_secret(temp_secret)
    if tier == 3:
        target.pin_hash = hashed
    else:
        target.password_hash = hashed

    target.must_change_secret = True
    target.failed_attempts = 0
    target.locked_until = None
    await redis.delete(f"hm:staff:fail:{target.employee_id}")
    revoked = await revoke_all_subject_sessions(db, redis, "staff", target.id)

    await _emit_audit(
        db,
        actor=actor_staff,
        action="staff.secret_reset",
        entity_type="staff",
        entity_id=target.employee_id,
        details={"reason": reason or "", "revokedSessions": revoked},
    )
    await db.commit()

    payload: dict[str, Any] = {"reset": True, "mustChangeSecret": True, "revokedSessions": revoked}
    if settings.APP_ENV == "development":
        payload["temporarySecret"] = temp_secret
    return payload


async def admin_reset_staff_totp(
    db: AsyncSession,
    redis: Redis,
    *,
    actor_staff: Staff,
    target_employee_id: str,
    reason: str | None = None,
) -> dict[str, Any]:
    emp_id = target_employee_id.strip().upper()
    staff = await db.scalar(select(Staff).where(Staff.employee_id == emp_id))
    if staff is None:
        raise AppError(code="STAFF_NOT_FOUND", message="Staff member not found", http_status=404)

    staff.totp_enabled = False
    staff.totp_secret_enc = None
    staff.totp_last_used_step = None
    revoked = await revoke_all_subject_sessions(db, redis, "staff", staff.id)
    await _emit_audit(
        db,
        actor=actor_staff,
        action="staff.totp_reset",
        entity_type="staff",
        entity_id=staff.employee_id,
        details={"reason": reason or "admin_reset", "revokedSessions": revoked},
    )
    await db.commit()
    return {
        "employeeId": staff.employee_id,
        "totpEnabled": False,
        "revokedSessions": revoked,
    }


async def admin_unlock_staff(
    db: AsyncSession,
    redis: Redis,
    *,
    actor_staff: Staff,
    target_employee_id: str,
    reason: str | None = None,
) -> dict[str, Any]:
    emp_code = target_employee_id.strip().upper()
    target = await db.scalar(select(Staff).where(Staff.employee_id == emp_code))
    if target is None:
        raise AppError(code="NOT_FOUND", message="Staff account not found", http_status=404)

    target.failed_attempts = 0
    target.locked_until = None
    await redis.delete(f"hm:staff:fail:{target.employee_id}")

    await _emit_audit(
        db,
        actor=actor_staff,
        action="staff.unlocked",
        entity_type="staff",
        entity_id=target.employee_id,
        details={"reason": reason or ""},
    )
    await db.commit()
    return {"unlocked": True, "employeeId": target.employee_id}


async def deactivate_staff(
    db: AsyncSession,
    redis: Redis,
    *,
    actor_staff: Staff,
    target_employee_id: str,
) -> dict[str, Any]:
    emp_code = target_employee_id.strip().upper()
    target = await db.scalar(select(Staff).where(Staff.employee_id == emp_code))
    if target is None:
        raise AppError(code="NOT_FOUND", message="Staff account not found", http_status=404)

    target.active = False
    revoked = await revoke_all_subject_sessions(db, redis, "staff", target.id)
    await invalidate_staff_permissions_cache(redis, target.id)
    await _emit_audit(
        db,
        actor=actor_staff,
        action="staff.deactivated",
        entity_type="staff",
        entity_id=target.employee_id,
        details={"revokedSessions": revoked},
    )
    await db.commit()
    return {"deactivated": True, "revokedSessions": revoked}
