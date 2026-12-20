from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.config import Settings

if TYPE_CHECKING:
    from sentry_sdk.types import Event, Hint

_SENSITIVE_HEADERS = {
    "authorization",
    "cookie",
    "set-cookie",
    "x-csrf-token",
    "x-razorpay-signature",
}
_SENSITIVE_KEYS = ("phone", "email", "otp", "pin", "password", "secret", "token", "csrf")


def _scrub_dict(data: Any) -> Any:
    if isinstance(data, dict):
        out: dict[str, Any] = {}
        for k, v in data.items():
            kl = str(k).lower()
            if any(s in kl for s in _SENSITIVE_KEYS):
                out[k] = "[REDACTED]"
            else:
                out[k] = _scrub_dict(v)
        return out
    if isinstance(data, list):
        return [_scrub_dict(x) for x in data]
    return data


def scrub_sentry_event(event: Event, _hint: Hint) -> Event | None:
    """Strip PII, cookies, CSRF tokens, and auth headers before sending to Sentry."""
    req = event.get("request")
    if isinstance(req, dict):
        headers = req.get("headers")
        if isinstance(headers, dict):
            req["headers"] = {
                k: ("[REDACTED]" if k.lower() in _SENSITIVE_HEADERS else v)
                for k, v in headers.items()
            }
        if "cookies" in req:
            req["cookies"] = "[REDACTED]"
        if "data" in req:
            req["data"] = _scrub_dict(req["data"])
    if "user" in event:
        u = event["user"]
        event["user"] = {"id": u.get("id")} if isinstance(u, dict) else {}
    return event


def init_sentry(settings: Settings) -> bool:
    """Initialize Sentry SDK only when SENTRY_DSN is explicitly configured."""
    if not settings.SENTRY_DSN:
        return False
    import sentry_sdk

    sentry_sdk.init(
        dsn=settings.SENTRY_DSN,
        environment=settings.APP_ENV,
        release=settings.APP_VERSION,
        before_send=scrub_sentry_event,
    )
    return True
