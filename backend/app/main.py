import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from app.api.v1.dev import router as dev_router
from app.api.v1.router import api_router
from app.auth.csrf import register_csrf_middleware
from app.core.config import get_settings
from app.core.errors import register_exception_handlers
from app.core.logging import configure_logging, reset_request_id, set_request_id
from app.core.rate_limit import register_rate_limit_middleware
from app.core.request_limits import register_request_limit_middleware
from app.db.session import check_database, check_redis, close_connections
from app.services.notification_service import register_staff_live_hooks

logger = logging.getLogger("hypermart.http")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Verify database & Redis connectivity at startup and dispose pools on shutdown."""
    settings = get_settings()
    configure_logging(settings.APP_ENV, settings.LOG_LEVEL)
    if settings.SENTRY_DSN:
        import sentry_sdk

        sentry_sdk.init(dsn=settings.SENTRY_DSN, environment=settings.APP_ENV)

    try:
        await check_database()
        logger.info("PostgreSQL connectivity verified")
    except Exception as exc:
        logger.warning("PostgreSQL unavailable on startup: %s", exc)

    try:
        await check_redis()
        logger.info("Redis connectivity verified")
    except Exception as exc:
        logger.warning("Redis unavailable on startup: %s", exc)

    get_settings().validate_msg91_startup()

    yield
    await close_connections()


_LOCAL_ONLY_HOSTS = {"localhost", "127.0.0.1", "[::1]", "testserver"}


def _extract_hostname(header_val: str | None) -> str:
    if not header_val:
        return ""
    first = header_val.split(",")[0].strip().lower()
    if first.startswith("["):
        return first.split("]")[0] + "]"
    return first.split(":")[0]


def _is_local_host_request(request: Request) -> bool:
    fwd_host = _extract_hostname(request.headers.get("x-forwarded-host"))
    if fwd_host and fwd_host not in _LOCAL_ONLY_HOSTS:
        return False
    host = _extract_hostname(request.headers.get("host"))
    return not host or host in _LOCAL_ONLY_HOSTS


def create_app() -> FastAPI:
    """Create and configure the HyperMart FastAPI application."""
    settings = get_settings()
    configure_logging(settings.APP_ENV, settings.LOG_LEVEL)

    register_staff_live_hooks()
    expose_docs = settings.APP_ENV != "production" or settings.ENABLE_DOCS_IN_PROD
    application = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        lifespan=lifespan,
        docs_url="/docs" if expose_docs else None,
        redoc_url="/redoc" if expose_docs else None,
        openapi_url="/openapi.json" if expose_docs else None,
    )

    register_csrf_middleware(application, settings)
    register_rate_limit_middleware(application)
    register_request_limit_middleware(application)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.CORS_ALLOWED_ORIGINS,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-CSRF-Token",
            "Idempotency-Key",
            "X-Request-ID",
        ],
    )
    application.add_middleware(GZipMiddleware, minimum_size=1024)

    @application.middleware("http")
    async def request_context_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        req_id = request.headers.get("X-Request-ID") or uuid4().hex
        request.state.request_id = req_id
        token = set_request_id(req_id)
        started = time.perf_counter()
        try:
            dev_prefix = f"{settings.API_PREFIX}/dev"
            samples_prefix = f"{settings.API_PREFIX}/admin/samples"
            if (
                request.url.path.startswith(dev_prefix)
                or request.url.path.startswith(samples_prefix)
            ) and not _is_local_host_request(request):
                response: Response = JSONResponse(
                    status_code=404,
                    content={"ok": False, "error": {"code": "NOT_FOUND", "message": "Not found"}},
                )
            else:
                response = await call_next(request)
        finally:
            duration_ms = round((time.perf_counter() - started) * 1000, 2)
            reset_request_id(token)

        response.headers["X-Request-ID"] = req_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Permissions-Policy"] = (
            "geolocation=(), microphone=(), camera=(), payment=()"
        )
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["Server"] = "HyperMart"
        if settings.APP_ENV == "production":
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        if request.url.path in ("/docs", "/redoc", "/openapi.json") and expose_docs:
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; "
                "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
                "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
                "img-src 'self' data: https://fastapi.tiangolo.com; "
                "frame-ancestors 'none'"
            )
        else:
            response.headers["Content-Security-Policy"] = (
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
            )

        # Never log auth request bodies; log structured request summary only.
        logger.info(
            "%s %s -> %s (%.2fms)",
            request.method,
            request.url.path,
            response.status_code,
            duration_ms,
            extra={
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "durationMs": duration_ms,
            },
        )
        return response

    register_exception_handlers(application)
    application.include_router(api_router, prefix=settings.API_PREFIX)
    if settings.APP_ENV == "development":
        application.include_router(dev_router, prefix=settings.API_PREFIX)
    return application


app = create_app()
