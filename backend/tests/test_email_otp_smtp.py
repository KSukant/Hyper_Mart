from __future__ import annotations

import re
import time
from datetime import UTC, datetime
from email.message import EmailMessage
from typing import Any

import pytest
from httpx import AsyncClient
from pydantic import SecretStr
from sqlalchemy import select

from app.core.config import get_settings
from app.db.session import get_redis, get_session_factory
from app.models.governance import NotificationOutbox
from app.models.identity import Customer
from app.services.notification_service import dispatch_outbox_in_session


class _FakeSMTP:
    sent_messages: list[dict[str, Any]] = []

    def __init__(self, host: str, port: int, timeout: float = 10.0) -> None:
        self.host = host
        self.port = port
        self.timeout = timeout
        self.started_tls = False
        self.logged_in = False

    def __enter__(self) -> _FakeSMTP:
        return self

    def __exit__(self, *args: object) -> None:
        return None

    def starttls(self, context: Any = None) -> None:
        self.started_tls = True

    def ehlo(self) -> None:
        return None

    def login(self, user: str, password: str) -> None:
        self.logged_in = True

    def send_message(self, msg: EmailMessage) -> None:
        _FakeSMTP.sent_messages.append(
            {
                "host": self.host,
                "port": self.port,
                "tls": self.started_tls,
                "logged_in": self.logged_in,
                "msg": msg,
            }
        )


def _extract_email_text(msg: EmailMessage) -> str:
    if msg.is_multipart():
        parts = [p.get_content() for p in msg.walk() if p.get_content_type() == "text/plain"]
        return "\n".join(str(p) for p in parts)
    return str(msg.get_content())


@pytest.mark.asyncio
async def test_email_otp_send_verify_wrong_code_and_profile(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _FakeSMTP.sent_messages.clear()
    monkeypatch.setattr("app.integrations.email_resend.smtplib.SMTP", _FakeSMTP)

    settings = get_settings()
    monkeypatch.setattr(settings, "EMAIL_DELIVERY_MODE", "smtp")
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.gmail.com")
    monkeypatch.setattr(settings, "SMTP_PORT", 587)
    monkeypatch.setattr(settings, "SMTP_USER", "sender@example.com")
    monkeypatch.setattr(settings, "SMTP_PASSWORD", SecretStr("test-app-password"))
    monkeypatch.setattr(settings, "EMAIL_FROM", "HyperMart <sender@example.com>")

    await client.get("/api/v1/auth/csrf")
    headers = {"X-CSRF-Token": client.cookies.get("hm_csrf", ""), "Origin": "http://localhost:3000"}

    email = f"otp-user-{int(time.time() * 1000)}@example.com"
    send_r = await client.post(
        "/api/v1/auth/customer/email-otp/send",
        headers=headers,
        json={"email": email},
    )
    assert send_r.status_code == 200, send_r.text
    assert send_r.json()["data"]["sent"] is True
    assert len(_FakeSMTP.sent_messages) == 1
    captured = _FakeSMTP.sent_messages[0]
    assert captured["port"] == 587
    assert captured["tls"] is True
    assert captured["logged_in"] is True

    plain = _extract_email_text(captured["msg"])
    m = re.search(r"\b(\d{6})\b", plain)
    assert m is not None, f"OTP not found in email text: {plain}"
    otp_code = m.group(1)

    wrong_code = "000000" if otp_code != "000000" else "111111"
    bad_r = await client.post(
        "/api/v1/auth/customer/email-otp/verify",
        headers=headers,
        json={"email": email, "code": wrong_code},
    )
    assert bad_r.status_code == 401

    ok_r = await client.post(
        "/api/v1/auth/customer/email-otp/verify",
        headers=headers,
        json={"email": email, "code": otp_code},
    )
    assert ok_r.status_code == 200, ok_r.text
    cust = ok_r.json()["data"]["customer"]
    assert cust["email"] == email
    assert cust["emailVerified"] is True
    assert cust["phone"] is None
    assert cust["profileCompleted"] is False

    headers = {"X-CSRF-Token": client.cookies.get("hm_csrf", ""), "Origin": "http://localhost:3000"}
    phone = f"97{int(time.time() * 10) % 100000000:08d}"
    prof_r = await client.patch(
        "/api/v1/customer/profile",
        headers=headers,
        json={"fullName": "Email Test Shopper", "phone": phone, "acceptTerms": True},
    )
    assert prof_r.status_code == 200, prof_r.text
    prof = prof_r.json()["data"]
    assert prof["profileCompleted"] is True
    assert prof["email"] == email
    assert prof["phone"] is not None


@pytest.mark.asyncio
async def test_outbox_sends_order_confirmed_email_in_smtp_mode(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _FakeSMTP.sent_messages.clear()
    monkeypatch.setattr("app.integrations.email_resend.smtplib.SMTP", _FakeSMTP)

    settings = get_settings()
    monkeypatch.setattr(settings, "EMAIL_DELIVERY_MODE", "smtp")
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.gmail.com")
    monkeypatch.setattr(settings, "SMTP_PORT", 587)
    monkeypatch.setattr(settings, "SMTP_USER", "sender@example.com")
    monkeypatch.setattr(settings, "SMTP_PASSWORD", SecretStr("test-app-password"))
    monkeypatch.setattr(settings, "EMAIL_FROM", "HyperMart <sender@example.com>")

    factory = get_session_factory()
    redis = get_redis()

    daytime = datetime(2026, 12, 19, 10, 0, tzinfo=UTC)
    async with factory() as db:
        cust = await db.scalar(select(Customer).limit(1))
        assert cust is not None
        cust.email = "outbox-order-test@example.com"
        row = NotificationOutbox(
            channel="email",
            recipient_type="customer",
            recipient_id=cust.customer_code,
            event_type="order.confirmed",
            template_key="order.confirmed",
            data_json={"orderCode": "HM-261219-9999", "amountRupees": 499},
            status="queued",
            dedupe_key=f"test-email-smtp-{int(time.time() * 1000)}",
            next_attempt_at=daytime,
        )
        db.add(row)
        await db.commit()
        row_id = row.id

        stats = await dispatch_outbox_in_session(db, redis=redis, settings=settings, at=daytime)
        assert stats["sent"] >= 1

        refreshed = await db.scalar(
            select(NotificationOutbox).where(NotificationOutbox.id == row_id)
        )
        assert refreshed is not None
        assert refreshed.status == "sent"

    assert len(_FakeSMTP.sent_messages) == 1
    msg: EmailMessage = _FakeSMTP.sent_messages[0]["msg"]
    assert msg["To"] == "outbox-order-test@example.com"
    assert "HM-261219-9999" in msg["Subject"]
    assert msg.is_multipart()
