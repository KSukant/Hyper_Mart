import logging

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, update

from app.core.config import get_settings
from app.db.session import get_redis, get_session_factory
from app.main import create_app
from app.models.identity import Customer, LoginAttempt, OtpCode


async def _clear_customer_test_state(phone_e164: str) -> None:
    redis = get_redis()
    keys = [
        f"hm:otp:cooldown:{phone_e164}",
        f"hm:otp:phone:{phone_e164}",
        f"hm:dev_otp:{phone_e164}",
    ]
    await redis.delete(*keys)
    async for k in redis.scan_iter("hm:otp:ip:*"):
        await redis.delete(k)

    factory = get_session_factory()
    async with factory() as db:
        await db.execute(delete(OtpCode).where(OtpCode.phone_e164 == phone_e164))
        await db.execute(delete(LoginAttempt).where(LoginAttempt.subject_key == "91xxxxxx99"))
        await db.execute(delete(Customer).where(Customer.phone_e164 == phone_e164))
        await db.commit()


async def test_customer_otp_login_flow_and_no_secret_logs(
    client: AsyncClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    phone = "9123456799"
    phone_e164 = f"+91{phone}"
    await _clear_customer_test_state(phone_e164)
    caplog.set_level(logging.INFO)

    try:
        await client.get("/api/v1/auth/csrf")
        csrf = client.cookies["hm_csrf"]

        send_res = await client.post(
            "/api/v1/auth/customer/otp/send",
            json={"phone": phone},
            headers={"X-CSRF-Token": csrf},
        )
        assert send_res.status_code == 200
        assert send_res.json()["data"]["sent"] is True

        # Immediate resend hits 30s cooldown
        resend_res = await client.post(
            "/api/v1/auth/customer/otp/send",
            json={"phone": phone},
            headers={"X-CSRF-Token": csrf},
        )
        assert resend_res.status_code == 429
        assert resend_res.json()["error"]["code"] == "RATE_LIMITED"

        inbox_res = await client.get(f"/api/v1/dev/otp-inbox?phone={phone}")
        assert inbox_res.status_code == 200
        otp_code = inbox_res.json()["data"]["code"]
        assert len(otp_code) == 6
        assert otp_code.isdigit()

        verify_res = await client.post(
            "/api/v1/auth/customer/otp/verify",
            json={"phone": phone, "code": otp_code},
            headers={"X-CSRF-Token": csrf},
        )
        assert verify_res.status_code == 200
        customer_data = verify_res.json()["data"]["customer"]
        assert customer_data["otpVerified"] is True
        assert customer_data["phone"] == "91xxxxxx99"
        assert "hm_cust_sid" in verify_res.cookies
        raw_sid = verify_res.cookies["hm_cust_sid"]

        me_res = await client.get("/api/v1/auth/me")
        assert me_res.status_code == 200
        assert me_res.json()["data"]["actorType"] == "customer"

        # Blocked customer cannot stay authenticated
        factory = get_session_factory()
        async with factory() as db:
            await db.execute(
                update(Customer).where(Customer.phone_e164 == phone_e164).values(blocked=True)
            )
            await db.commit()

        blocked_me = await client.get("/api/v1/auth/me")
        assert blocked_me.status_code == 401

        assert otp_code not in caplog.text
        assert raw_sid not in caplog.text
    finally:
        await _clear_customer_test_state(phone_e164)


async def test_customer_otp_invalidated_after_five_wrong_attempts(client: AsyncClient) -> None:
    phone = "9123456799"
    phone_e164 = f"+91{phone}"
    await _clear_customer_test_state(phone_e164)

    try:
        await client.get("/api/v1/auth/csrf")
        csrf = client.cookies["hm_csrf"]
        await client.post(
            "/api/v1/auth/customer/otp/send",
            json={"phone": phone},
            headers={"X-CSRF-Token": csrf},
        )
        real_code = (await client.get(f"/api/v1/dev/otp-inbox?phone={phone}")).json()["data"][
            "code"
        ]
        wrong_code = "000000" if real_code != "000000" else "999999"

        for _ in range(5):
            bad = await client.post(
                "/api/v1/auth/customer/otp/verify",
                json={"phone": phone, "code": wrong_code},
                headers={"X-CSRF-Token": csrf},
            )
            assert bad.status_code == 401

        # Even the real OTP is now invalidated
        after = await client.post(
            "/api/v1/auth/customer/otp/verify",
            json={"phone": phone, "code": real_code},
            headers={"X-CSRF-Token": csrf},
        )
        assert after.status_code == 401
        assert after.json()["error"]["code"] == "INVALID_OTP"
    finally:
        await _clear_customer_test_state(phone_e164)


async def test_dev_otp_inbox_not_registered_in_staging(monkeypatch: pytest.MonkeyPatch) -> None:
    from cryptography.fernet import Fernet

    get_settings.cache_clear()
    monkeypatch.setenv("APP_ENV", "staging")
    monkeypatch.setenv("OTP_DELIVERY_MODE", "msg91")
    monkeypatch.setenv("OTP_HMAC_SECRET", "h" * 40)
    monkeypatch.setenv("TOTP_ENCRYPTION_KEY", Fernet.generate_key().decode("ascii"))
    try:
        staging_settings = get_settings()
        assert staging_settings.APP_ENV == "staging"
        app = create_app()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
            res = await ac.get("/api/v1/dev/otp-inbox?phone=9123456799")
            assert res.status_code == 404
    finally:
        get_settings.cache_clear()
