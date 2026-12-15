from fastapi import APIRouter, Request, status
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.core.errors import error_payload
from app.core.logging import get_request_id
from app.db.session import check_database, check_redis
from app.schemas.common import ok_response

router = APIRouter(tags=["health"])


@router.get("/health")
async def health_live() -> dict[str, object]:
    """Lightweight liveness check for load balancers (no DB or Redis calls)."""
    settings = get_settings()
    return ok_response(
        {
            "status": "ok",
            "version": settings.APP_VERSION,
            "env": settings.APP_ENV,
        }
    )


@router.get("/health/ready")
async def health_ready(request: Request) -> JSONResponse:
    """Readiness probe checking PostgreSQL and Redis connectivity."""
    components: dict[str, str] = {"postgres": "error", "redis": "error"}

    try:
        if await check_database():
            components["postgres"] = "ok"
    except Exception:
        components["postgres"] = "error"

    try:
        if await check_redis():
            components["redis"] = "ok"
    except Exception:
        components["redis"] = "error"

    all_ok = components["postgres"] == "ok" and components["redis"] == "ok"
    if all_ok:
        return JSONResponse(
            status_code=status.HTTP_200_OK,
            content=ok_response({"status": "ready", "components": components}),
        )

    failed = [name for name, st in components.items() if st != "ok"]
    req_id = getattr(request.state, "request_id", None) or get_request_id()
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content=error_payload(
            "SERVICE_UNAVAILABLE",
            f"Dependency check failed: {', '.join(failed)}.",
            req_id,
            {"components": components},
        ),
    )
