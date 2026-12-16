from __future__ import annotations

import hmac
from collections.abc import Awaitable, Callable

from fastapi import Request, Response
from fastapi.responses import JSONResponse

from app.auth.sessions import CSRF_COOKIE_NAME
from app.core.config import Settings
from app.core.errors import error_payload
from app.core.security import generate_csrf_token

_SAFE_METHODS: frozenset[str] = frozenset({"GET", "HEAD", "OPTIONS"})
_CSRF_EXEMPT_PATHS: frozenset[str] = frozenset({"/api/v1/payments/webhooks/razorpay"})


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
