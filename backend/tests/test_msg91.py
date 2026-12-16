import io
import logging

import httpx
import pytest
from cryptography.fernet import Fernet

from app.core.config import Settings
from app.core.errors import AppError
from app.integrations.msg91 import send_otp_sms

_FERNET_KEY = Fernet.generate_key().decode("ascii")


def _msg91_settings(*, configured: bool = True) -> Settings:
    return Settings(
        _env_file=None,  # type: ignore[call-arg]
        APP_ENV="development",
        DATABASE_URL="postgresql+asyncpg://u:p@localhost:5433/hypermart",
        REDIS_URL="redis://127.0.0.1:6379/0",
        SESSION_SECRET="s" * 40,
        OTP_HMAC_SECRET="h" * 40,
        TOTP_ENCRYPTION_KEY=_FERNET_KEY,
        OTP_DELIVERY_MODE="msg91",
        MSG91_AUTH_KEY="super-secret-msg91-key" if configured else None,
        MSG91_TEMPLATE_ID="tmpl-123" if configured else None,
    )


async def test_msg91_send_success_and_no_secret_leak() -> None:
    captured_payload: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured_payload["authkey"] = request.headers.get("authkey")
        captured_payload["body"] = request.content.decode("utf-8")
        return httpx.Response(200, json={"type": "success"})

    buf = io.StringIO()
    stream_handler = logging.StreamHandler(buf)
    msg91_logger = logging.getLogger("hypermart.integrations.msg91")
    prev_level = msg91_logger.level
    prev_disabled = msg91_logger.disabled
    msg91_logger.disabled = False
    msg91_logger.setLevel(logging.INFO)
    msg91_logger.addHandler(stream_handler)
    try:
        await send_otp_sms(
            "+919876543210",
            "654321",
            _msg91_settings(),
            transport=httpx.MockTransport(handler),
        )
    finally:
        msg91_logger.removeHandler(stream_handler)
        msg91_logger.setLevel(prev_level)
        msg91_logger.disabled = prev_disabled

    log_text = buf.getvalue()
    assert captured_payload["authkey"] == "super-secret-msg91-key"
    assert "654321" not in log_text
    assert "super-secret-msg91-key" not in log_text
    assert "9876543210" not in log_text
    assert "98xxxxxx10" in log_text


async def test_msg91_retries_on_5xx_then_succeeds() -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx.Response(502, json={"error": "upstream"})
        return httpx.Response(200, json={"type": "success"})

    await send_otp_sms(
        "+919876543210",
        "112233",
        _msg91_settings(),
        transport=httpx.MockTransport(handler),
    )
    assert calls == 2


async def test_msg91_raises_502_after_retries_exhausted() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"error": "down"})

    with pytest.raises(AppError) as exc_info:
        await send_otp_sms(
            "+919876543210",
            "112233",
            _msg91_settings(),
            transport=httpx.MockTransport(handler),
        )
    assert exc_info.value.http_status == 502
    assert exc_info.value.code == "SMS_DELIVERY_FAILED"


async def test_msg91_unconfigured_raises_503() -> None:
    with pytest.raises(AppError) as exc_info:
        await send_otp_sms("+919876543210", "112233", _msg91_settings(configured=False))
    assert exc_info.value.http_status == 503
    assert exc_info.value.code == "SMS_NOT_CONFIGURED"
