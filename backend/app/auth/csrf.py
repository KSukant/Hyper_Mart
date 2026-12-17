from __future__ import annotations

import hmac
from collections.abc import Awaitable, Callable
from urllib.parse import urlsplit

from fastapi import Request, Response
from fastapi.responses import JSONResponse

from app.auth.sessions import CSRF_COOKIE_NAME
from app.core.config import Settings
from app.core.errors import error_payload
from app.core.security import generate_csrf_token

_SAFE_METHODS: frozenset[str] = frozenset({"GET", "HEAD", "OPTIONS"})
_CSRF_EXEMPT_PATHS: frozenset[str] = frozenset({"/api/v1/payments/webhooks/razorpay"})


def is_allowed_origin(request: Request, settings: Settings) -> bool:
    """Validate Origin / Referer header if present against CORS_ALLOWED_ORIGINS or request host."""
    raw = request.headers.get("Origin") or request.headers.get("Referer")
    if not raw:
        return True
    parts = urlsplit(raw)
    if not parts.scheme or not parts.netloc:
        return False
    origin = f"{parts.scheme}://{parts.netloc}"
    if origin in settings.CORS_ALLOWED_ORIGINS:
        return True
    req_origin = f"{request.url.scheme}://{request.url.netloc}"
    return origin == req_origin


def set_csrf_cookie(response: Response, settings: Settings, token: str | None = None) -> str:
    """Issue or refresh the non-HttpOnly hm_csrf double-submit cookie."""
    csrf_value = token or generate_csrf_token()
    secure = settings.APP_ENV in ("staging", "production")
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_value,
        httponly=False,
        samesite="lax",
        secure=secure,
        path="/",
    )
    return csrf_value


def register_csrf_middleware(application: object, settings: Settings) -> None:
    """Register global double-submit CSRF verification middleware on FastAPI app."""
    from fastapi import FastAPI

    assert isinstance(application, FastAPI)

    @application.middleware("http")
    async def csrf_protection_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        if request.method in _SAFE_METHODS or request.url.path in _CSRF_EXEMPT_PATHS:
            return await call_next(request)

        req_id = getattr(request.state, "request_id", None)
        if not is_allowed_origin(request, settings):
            return JSONResponse(
                status_code=403,
                content=error_payload(
                    code="ORIGIN_MISMATCH",
                    message="Request origin is not allowed",
                    request_id=req_id,
                ),
            )

        cookie_token = request.cookies.get(CSRF_COOKIE_NAME)
        header_token = request.headers.get("X-CSRF-Token")
        if (
            not cookie_token
            or not header_token
            or not hmac.compare_digest(cookie_token, header_token)
        ):
            req_id = getattr(request.state, "request_id", None)
            return JSONResponse(
                status_code=403,
                content=error_payload(
                    code="CSRF_FAILED",
                    message="CSRF token missing or invalid",
                    request_id=req_id,
                ),
            )

        return await call_next(request)
