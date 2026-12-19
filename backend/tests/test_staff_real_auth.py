from __future__ import annotations

import pyotp
import pytest
from httpx import AsyncClient
from sqlalchemy import select, update

from app.core.config import get_settings
from app.core.security import hash_secret
from app.db.session import close_connections, get_session_factory
from app.models.identity import Staff


@pytest.mark.asyncio
async def test_temp_password_forces_change_strength_and_totp_reset(client: AsyncClient) -> None:
    await close_connections()
    settings = get_settings()
    factory = get_session_factory()

    # Give OPS-301 a temporary password with must_change_secret=True
    temp_pw = "TempOps#2026A"
    async with factory() as db:
        await db.execute(
            update(Staff)
            .where(Staff.employee_id == "OPS-301")
            .values(password_hash=hash_secret(temp_pw), must_change_secret=True)
        )
        await db.commit()

    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies.get("hm_csrf", "")
    h = {"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"}

    # Login returns mustChangeSecret=True
    login_r = await client.post(
        "/api/v1/auth/staff/login",
        headers=h,
        json={"employeeId": "OPS-301", "credential": temp_pw},
    )
    assert login_r.status_code == 200, login_r.text
    assert login_r.json()["data"]["staff"]["mustChangeSecret"] is True
    h["X-CSRF-Token"] = client.cookies.get("hm_csrf", "")

    # Same password rejected
    same_r = await client.post(
        "/api/v1/auth/staff/password/change",
        headers=h,
        json={"currentCredential": temp_pw, "newCredential": temp_pw},
    )
    assert same_r.status_code == 422

    # Letters-only password rejected
    weak_r = await client.post(
        "/api/v1/auth/staff/password/change",
        headers=h,
        json={"currentCredential": temp_pw, "newCredential": "OnlyLettersHere"},
    )
    assert weak_r.status_code == 422

    # Strong password accepted
    ok_r = await client.post(
        "/api/v1/auth/staff/password/change",
        headers=h,
        json={"currentCredential": temp_pw, "newCredential": "RealOpsPass99"},
    )
    assert ok_r.status_code == 200, ok_r.text
    assert ok_r.json()["data"]["changed"] is True

    # Tier 2 cannot reset ADM-001's TOTP (403)
    forbid_r = await client.post(
        "/api/v1/admin/staff/ADM-001/reset-totp",
        headers=h,
        json={"reason": "Unauthorized attempt"},
    )
    assert forbid_r.status_code == 403

    # Tier 1 ADM-001 TOTP enrollment: wrong code fails, valid code activates, Super Admin can reset
    adm_pw = settings.DEV_STAFF_PASSWORD or "AdminDev#2026A"
    async with factory() as db:
        await db.execute(
            update(Staff)
            .where(Staff.employee_id == "ADM-001")
            .values(
                password_hash=hash_secret(adm_pw),
                totp_enabled=False,
                totp_secret_enc=None,
                totp_last_used_step=None,
            )
        )
        await db.commit()

    adm_login = await client.post(
        "/api/v1/auth/staff/login",
        headers=h,
        json={"employeeId": "ADM-001", "credential": adm_pw},
    )
    assert adm_login.status_code == 200, adm_login.text
    assert adm_login.json()["data"]["totpSetupRequired"] is True
    h["X-CSRF-Token"] = client.cookies.get("hm_csrf", "")

    setup_r = await client.post("/api/v1/auth/staff/totp/setup", headers=h, json={})
    assert setup_r.status_code == 200, setup_r.text
    secret_key = setup_r.json()["data"]["secretKey"]
    assert len(secret_key) >= 16

    bad_confirm = await client.post(
        "/api/v1/auth/staff/totp/confirm", headers=h, json={"code": "000000"}
    )
    assert bad_confirm.status_code == 401

    good_code = pyotp.TOTP(secret_key).now()
    good_confirm = await client.post(
        "/api/v1/auth/staff/totp/confirm", headers=h, json={"code": good_code}
    )
    assert good_confirm.status_code == 200, good_confirm.text
    h["X-CSRF-Token"] = client.cookies.get("hm_csrf", "")

    # Super Admin resets TOTP for ADM-001 -> clears totp_enabled
    reset_r = await client.post(
        "/api/v1/admin/staff/ADM-001/reset-totp",
        headers=h,
        json={"reason": "Lost phone test"},
    )
    assert reset_r.status_code == 200, reset_r.text
    assert reset_r.json()["data"]["totpEnabled"] is False

    async with factory() as db:
        adm = await db.scalar(select(Staff).where(Staff.employee_id == "ADM-001"))
        assert adm is not None and adm.totp_enabled is False and adm.totp_secret_enc is None
