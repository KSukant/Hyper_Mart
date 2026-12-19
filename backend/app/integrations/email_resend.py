from __future__ import annotations

import asyncio
import html
import json
import logging
import smtplib
import ssl
from collections.abc import Awaitable
from datetime import UTC, datetime
from email.message import EmailMessage
from typing import Any, cast

import httpx
from redis.asyncio import Redis

from app.core.config import Settings
from app.core.errors import AppError

logger = logging.getLogger("hypermart.integrations.resend")

_RESEND_EMAIL_URL = "https://api.resend.com/emails"
DEV_EMAIL_OUTBOX_KEY = "hm:dev:email_outbox"


def mask_email(email: str) -> str:
    if "@" not in email:
        return "***"
    local, domain = email.split("@", 1)
    if len(local) <= 2:
        return f"**@{domain}"
    return f"{local[:2]}***@{domain}"


def render_order_email(
    template_key: str,
    *,
    customer_name: str,
    order_code: str,
    amount_inr: str | None = None,
    refund_code: str | None = None,
) -> tuple[str, str, str]:
    """Render (subject, text_body, html_body) for order/refund transactional emails."""
    safe_name = html.escape(customer_name or "Customer")
    safe_order = html.escape(order_code)
    if template_key == "order_confirmed":
        subject = f"HyperMart order {order_code} confirmed"
        amt = f" for {amount_inr}" if amount_inr else ""
        text_body = (
            f"Hi {customer_name or 'Customer'},\n\n"
            f"Your HyperMart order {order_code}{amt} is confirmed and queued for packing.\n"
            "Track live status anytime in My Orders.\n\n- HyperMart Coimbatore"
        )
        box_style = (
            "font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;"
            "padding:24px;border:1px solid #e1e8e1;border-radius:16px"
        )
        html_body = (
            f"<div style='{box_style}'>"
            f"<h2 style='color:#0B5132;margin:0 0 12px'>Order {safe_order} Confirmed</h2>"
            f"<p style='color:#202a25'>Hi {safe_name},</p>"
            f"<p style='color:#202a25'>Your HyperMart order <strong>{safe_order}</strong>"
            f"{html.escape(amt)} is confirmed and queued for warehouse packing.</p>"
            "<p style='color:#6b756f;font-size:13px'>"
            "Track your live order timeline anytime in My Orders.</p>"
            "</div>"
        )
        return subject, text_body, html_body

    if template_key == "order_delivered":
        subject = f"HyperMart order {order_code} delivered"
        text_body = (
            f"Hi {customer_name or 'Customer'},\n\n"
            f"Your HyperMart order {order_code} has been delivered.\n"
            "Thank you for shopping with HyperMart!\n\n- HyperMart Coimbatore"
        )
        box_style = (
            "font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;"
            "padding:24px;border:1px solid #e1e8e1;border-radius:16px"
        )
        html_body = (
            f"<div style='{box_style}'>"
            f"<h2 style='color:#0B5132;margin:0 0 12px'>Order {safe_order} Delivered</h2>"
            f"<p style='color:#202a25'>Hi {safe_name},</p>"
            f"<p style='color:#202a25'>Your HyperMart order <strong>{safe_order}</strong>"
            " has been delivered.</p>"
            "<p style='color:#6b756f;font-size:13px'>Need help or want to download your "
            "GST invoice? Visit My Orders or the Help Center.</p>"
            "</div>"
        )
        return subject, text_body, html_body

    subject = f"HyperMart refund {refund_code or ''} processed for {order_code}".strip()
    amt = f" of {amount_inr}" if amount_inr else ""
    rf = f" ({refund_code})" if refund_code else ""
    text_body = (
        f"Hi {customer_name or 'Customer'},\n\n"
        f"Your refund{rf}{amt} for order {order_code} has been processed.\n\n- HyperMart Coimbatore"
    )
    box_style = (
        "font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;"
        "padding:24px;border:1px solid #e1e8e1;border-radius:16px"
    )
    html_body = (
        f"<div style='{box_style}'>"
        "<h2 style='color:#0B5132;margin:0 0 12px'>Refund Processed</h2>"
        f"<p style='color:#202a25'>Hi {safe_name},</p>"
        f"<p style='color:#202a25'>Your refund{html.escape(rf)}{html.escape(amt)} "
        f"for order <strong>{safe_order}</strong> has been processed.</p>"
        "</div>"
    )
    return subject, text_body, html_body


def render_otp_email(code: str, ttl_minutes: int) -> tuple[str, str, str]:
    """Render (subject, text_body, html_body) for email OTP verification."""
    subject = "Your HyperMart sign-in code"
    text_body = (
        f"Your HyperMart verification code is {code}.\n"
        f"It expires in {ttl_minutes} minutes. Do not share this code with anyone."
    )
    box_style = (
        "font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;"
        "padding:24px;border:1px solid #e1e8e1;border-radius:16px"
    )
    html_body = (
        f"<div style='{box_style}'>"
        "<h2 style='color:#0B5132;margin:0 0 12px'>HyperMart Sign-In Code</h2>"
        "<p style='color:#202a25'>Use this 6-digit code to sign in to your HyperMart account:</p>"
        "<p style='font-size:28px;font-weight:800;letter-spacing:6px;"
        f"color:#0B5132;margin:16px 0'>{html.escape(code)}</p>"
        "<p style='color:#6b756f;font-size:13px'>"
        f"Expires in {ttl_minutes} minutes. Never share this code.</p>"
        "</div>"
    )
    return subject, text_body, html_body


def _send_smtp_sync(
    *,
    host: str,
    port: int,
    user: str,
    password: str,
    from_addr: str,
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str | None,
) -> None:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = from_addr
    msg["To"] = to_email
    msg.set_content(text_body)
    if html_body:
        msg.add_alternative(html_body, subtype="html")
    ctx = ssl.create_default_context()
    with smtplib.SMTP(host, port, timeout=10.0) as server:
        server.ehlo()
        server.starttls(context=ctx)
        server.ehlo()
        server.login(user, password)
        server.send_message(msg)


async def send_email(
    to_email: str,
    *,
    subject: str,
    text_body: str,
    html_body: str | None = None,
    template_key: str,
    settings: Settings,
    redis: Redis | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> None:
    """Send an email via dev_outbox (Redis), SMTP (TLS 587), or Resend API."""
    if settings.EMAIL_DELIVERY_MODE == "dev_outbox":
        if settings.APP_ENV in ("staging", "production"):
            raise RuntimeError("dev_outbox email mode is forbidden in staging/production")
        if redis is not None:
            entry = {
                "toMasked": mask_email(to_email),
                "from": settings.email_from_address,
                "templateKey": template_key,
                "subject": subject,
                "text": text_body,
                "html": html_body,
                "at": datetime.now(UTC).isoformat(),
            }
            await cast(Awaitable[Any], redis.lpush(DEV_EMAIL_OUTBOX_KEY, json.dumps(entry)))
            await cast(Awaitable[Any], redis.ltrim(DEV_EMAIL_OUTBOX_KEY, 0, 99))
        logger.info("Dev email recorded for %s (template=%s)", mask_email(to_email), template_key)
        return

    if settings.EMAIL_DELIVERY_MODE == "smtp":
        host = (settings.SMTP_HOST or "").strip()
        user = (settings.SMTP_USER or "").strip()
        pw = settings.SMTP_PASSWORD.get_secret_value().strip() if settings.SMTP_PASSWORD else ""
        if not host or not user or not pw:
            raise AppError(
                code="EMAIL_NOT_CONFIGURED",
                message="SMTP email delivery is not configured",
                http_status=503,
            )
        try:
            await asyncio.to_thread(
                _send_smtp_sync,
                host=host,
                port=settings.SMTP_PORT,
                user=user,
                password=pw,
                from_addr=settings.email_from_address,
                to_email=to_email,
                subject=subject,
                text_body=text_body,
                html_body=html_body,
            )
            logger.info("SMTP email sent to %s (template=%s)", mask_email(to_email), template_key)
            return
        except (smtplib.SMTPException, OSError) as exc:
            logger.warning(
                "SMTP email failed for %s (template=%s err=%s)",
                mask_email(to_email),
                template_key,
                type(exc).__name__,
            )
            raise AppError(
                code="EMAIL_DELIVERY_FAILED",
                message="Unable to send email right now",
                http_status=502,
            ) from exc

    if not settings.RESEND_API_KEY:
        raise AppError(
            code="EMAIL_NOT_CONFIGURED",
            message="Email delivery is not configured",
            http_status=503,
        )

    payload: dict[str, Any] = {
        "from": settings.email_from_address,
        "to": [to_email],
        "subject": subject,
        "text": text_body,
    }
    if html_body:
        payload["html"] = html_body
    headers = {
        "Authorization": f"Bearer {settings.RESEND_API_KEY.get_secret_value()}",
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(5.0, connect=2.0),
        transport=transport,
    ) as client:
        resp = await client.post(_RESEND_EMAIL_URL, json=payload, headers=headers)
        if 200 <= resp.status_code < 300:
            logger.info("Resend email sent to %s (template=%s)", mask_email(to_email), template_key)
            return

    raise AppError(
        code="EMAIL_DELIVERY_FAILED",
        message="Unable to send email right now",
        http_status=502,
    )
