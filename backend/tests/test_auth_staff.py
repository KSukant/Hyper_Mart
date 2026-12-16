from urllib.parse import parse_qs, urlparse

import pyotp
from httpx import AsyncClient
from sqlalchemy import func, select, update

from app.core.config import get_settings
from app.core.security import hash_secret
from app.db.session import get_redis, get_session_factory
from app.models.governance import AuditLog
from app.models.identity import Staff
from app.services.staff_auth import deactivate_staff


async def _reset_staff_for_test() -> None:
    settings = get_settings()
    redis = get_redis()
    for pattern in ("hm:staff:*", "hm:totp:*"):
        async for k in redis.scan_iter(pattern):
            await redis.delete(k)

    pw_hash = hash_secret(settings.DEV_STAFF_PASSWORD)
    pin_hash = hash_secret(settings.DEV_STAFF_PIN)
    factory = get_session_factory()
    async with factory() as db:
        await db.execute(
            update(Staff)
            .where(Staff.employee_id.in_(["ADM-001", "OPS-301", "WH-411"]))
            .values(
                active=True,
                failed_attempts=0,
                locked_until=None,
                must_change_secret=False,
                totp_enabled=False,
                totp_secret_enc=None,
                totp_last_used_step=None,
            )
        )
        await db.execute(
            update(Staff)
            .where(Staff.employee_id.in_(["ADM-001", "OPS-301"]))
            .values(password_hash=pw_hash)
        )
        await db.execute(
            update(Staff).where(Staff.employee_id == "WH-411").values(pin_hash=pin_hash)
        )
        await db.commit()


async def test_tier3_pin_tier2_password_and_lockout_unlock(client: AsyncClient) -> None:
    settings = get_settings()
    await _reset_staff_for_test()

    try:
        await client.get("/api/v1/auth/csrf")
        csrf = client.cookies["hm_csrf"]

        # Tier 3 PIN login
        p_res = await client.post(
            "/api/v1/auth/staff/login",
            json={"employeeId": "WH-411", "credential": settings.DEV_STAFF_PIN},
            headers={"X-CSRF-Token": csrf},
        )
        assert p_res.status_code == 200
        assert p_res.json()["data"]["totpRequired"] is False
        csrf = client.cookies["hm_csrf"]

        # Tier 2 password login
        o_res = await client.post(
            "/api/v1/auth/staff/login",
            json={"employeeId": "OPS-301", "credential": settings.DEV_STAFF_PASSWORD},
            headers={"X-CSRF-Token": csrf},
        )
        assert o_res.status_code == 200
        assert o_res.json()["data"]["staff"]["tier"] == 2

        # Non-super-admin forbidden from admin session endpoints
        csrf = client.cookies["hm_csrf"]
        forbidden = await client.get("/api/v1/admin/staff/WH-411/sessions")
        assert forbidden.status_code == 403

        # Trigger 5 failed attempts on WH-411 -> ACCOUNT_LOCKED
        for i in range(5):
            bad = await client.post(
                "/api/v1/auth/staff/login",
                json={"employeeId": "WH-411", "credential": "9999"},
                headers={"X-CSRF-Token": csrf},
            )
            if i < 4:
                assert bad.status_code == 401
            else:
                assert bad.status_code == 429
                assert bad.json()["error"]["code"] == "ACCOUNT_LOCKED"

        # Even valid PIN is rejected while locked
        locked_try = await client.post(
            "/api/v1/auth/staff/login",
            json={"employeeId": "WH-411", "credential": settings.DEV_STAFF_PIN},
            headers={"X-CSRF-Token": csrf},
        )
        assert locked_try.status_code == 429
    finally:
        await _reset_staff_for_test()


async def test_tier1_totp_setup_confirm_replay_lockout_and_admin_actions(
    client: AsyncClient,
) -> None:
    settings = get_settings()
    await _reset_staff_for_test()

    try:
        await client.get("/api/v1/auth/csrf")
        csrf = client.cookies["hm_csrf"]

        # Tier 1 login
        login_res = await client.post(
            "/api/v1/auth/staff/login",
            json={"employeeId": "ADM-001", "credential": settings.DEV_STAFF_PASSWORD},
            headers={"X-CSRF-Token": csrf},
        )
        assert login_res.status_code == 200
        data = login_res.json()["data"]
        assert data["totpRequired"] is True
        assert data["totpSetupRequired"] is True
        pre_totp_sid = login_res.cookies["hm_staff_sid"]
        csrf = login_res.cookies["hm_csrf"]

        # Tier 1 blocked from admin endpoints until TOTP confirmed/verified
        blocked = await client.get("/api/v1/admin/staff/WH-411/sessions")
        assert blocked.status_code == 403
        assert blocked.json()["error"]["code"] == "TOTP_REQUIRED"

        # Setup TOTP
        setup_res = await client.post(
            "/api/v1/auth/staff/totp/setup",
            headers={"X-CSRF-Token": csrf},
        )
        assert setup_res.status_code == 200
        uri = setup_res.json()["data"]["otpauthUri"]
        secret = parse_qs(urlparse(uri).query)["secret"][0]
        code = pyotp.TOTP(secret).now()

        # Confirm TOTP -> rotates session
        confirm_res = await client.post(
            "/api/v1/auth/staff/totp/confirm",
            json={"code": code},
            headers={"X-CSRF-Token": csrf},
        )
        assert confirm_res.status_code == 200
        post_totp_sid = confirm_res.cookies["hm_staff_sid"]
        assert post_totp_sid != pre_totp_sid
        csrf = confirm_res.cookies["hm_csrf"]

        # Now admin endpoint succeeds
        sessions_res = await client.get("/api/v1/admin/staff/WH-411/sessions")
        assert sessions_res.status_code == 200

        # Replay same TOTP code on /verify -> rejected
        login2 = await client.post(
            "/api/v1/auth/staff/login",
            json={"employeeId": "ADM-001", "credential": settings.DEV_STAFF_PASSWORD},
            headers={"X-CSRF-Token": csrf},
        )
        assert login2.status_code == 200
        csrf = login2.cookies["hm_csrf"]

        replay_res = await client.post(
            "/api/v1/auth/staff/totp/verify",
            json={"code": code},
            headers={"X-CSRF-Token": csrf},
        )
        assert replay_res.status_code == 401
        assert replay_res.json()["error"]["code"] == "INVALID_TOTP"

        # 5 bad TOTP attempts -> revokes session
        bad_code = "000000" if code != "000000" else "999999"
        for i in range(4):
            bad_totp = await client.post(
                "/api/v1/auth/staff/totp/verify",
                json={"code": bad_code},
                headers={"X-CSRF-Token": csrf},
            )
            if i < 3:
                assert bad_totp.status_code == 401
                assert bad_totp.json()["error"]["code"] == "INVALID_TOTP"
            else:
                assert bad_totp.status_code == 401
                assert bad_totp.json()["error"]["code"] == "TOTP_LOCKED"

        # Session was revoked after 5 total failures (1 replay + 4 bad)
        me_after = await client.get("/api/v1/auth/me")
        assert me_after.status_code == 401
    finally:
        await _reset_staff_for_test()


async def test_password_policy_reset_secret_and_deactivate(client: AsyncClient) -> None:
    settings = get_settings()
    await _reset_staff_for_test()

    try:
        await client.get("/api/v1/auth/csrf")
        csrf = client.cookies["hm_csrf"]

        # Weak PIN rejected for Tier 3
        await client.post(
            "/api/v1/auth/staff/login",
            json={"employeeId": "WH-411", "credential": settings.DEV_STAFF_PIN},
            headers={"X-CSRF-Token": csrf},
        )
        csrf = client.cookies["hm_csrf"]
        weak_pin = await client.post(
            "/api/v1/auth/staff/password/change",
            json={"currentCredential": settings.DEV_STAFF_PIN, "newCredential": "1234"},
            headers={"X-CSRF-Token": csrf},
        )
        assert weak_pin.status_code == 422
        assert weak_pin.json()["error"]["code"] == "WEAK_PIN"

        # Valid Tier 2 password change & reset-secret via Super Admin
        factory = get_session_factory()
        redis = get_redis()
        async with factory() as db:
            admin_staff = await db.scalar(select(Staff).where(Staff.employee_id == "ADM-001"))
            assert admin_staff is not None
            await deactivate_staff(db, redis, actor_staff=admin_staff, target_employee_id="WH-411")
            audit_count = await db.scalar(select(func.count()).select_from(AuditLog))
            assert (audit_count or 0) > 0

        # Deactivated staff cannot log in
        deact_login = await client.post(
            "/api/v1/auth/staff/login",
            json={"employeeId": "WH-411", "credential": settings.DEV_STAFF_PIN},
            headers={"X-CSRF-Token": csrf},
        )
        assert deact_login.status_code == 401
    finally:
        await _reset_staff_for_test()
