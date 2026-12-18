from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import APIRouter, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy import func, select, text
from sqlalchemy.engine import make_url

from app.auth.permissions import public
from app.core.config import get_settings
from app.core.errors import error_payload
from app.core.logging import get_request_id
from app.db.session import check_database, check_redis, get_session_factory
from app.models import Product
from app.schemas.common import ok_response

router = APIRouter(tags=["health"])

_ALEMBIC_INI = Path(__file__).resolve().parents[3] / "alembic.ini"


def _head_revision() -> str | None:
    if not _ALEMBIC_INI.exists():
        return None
    cfg = Config(str(_ALEMBIC_INI))
    cfg.set_main_option("path_separator", "os")
    cfg.set_main_option("script_location", str(_ALEMBIC_INI.parent / "migrations"))
    return ScriptDirectory.from_config(cfg).get_current_head()


@router.get("/health")
async def health_live(_: None = public()) -> dict[str, object]:
    """Lightweight liveness check for load balancers (no DB or Redis calls)."""
    settings = get_settings()
    data: dict[str, object] = {
        "status": "ok",
        "version": settings.APP_VERSION,
        "env": settings.APP_ENV,
    }
    if settings.APP_ENV == "development":
        # Lets the e2e harness refuse to run against anything but hypermart_e2e.
        data["database"] = make_url(settings.DATABASE_URL).database
    return ok_response(data)


@router.get("/health/ready")
async def health_ready(request: Request, _: None = public()) -> JSONResponse:
    """Readiness probe checking PostgreSQL, Redis, Alembic revision, and master seed status."""
    components: dict[str, str] = {"postgres": "error", "redis": "error"}
    migrations_info: dict[str, object] = {
        "current": None,
        "head": _head_revision(),
        "upToDate": False,
    }
    seed_info: dict[str, object] = {"loaded": False, "products": 0}

    try:
        if await check_database():
            components["postgres"] = "ok"
            async with get_session_factory()() as session:
                rev_res = await session.execute(
                    text("SELECT version_num FROM alembic_version LIMIT 1")
                )
                current_rev = rev_res.scalar_one_or_none()
                migrations_info["current"] = current_rev
                migrations_info["upToDate"] = (
                    current_rev is not None and current_rev == migrations_info["head"]
                )
                prod_count = int(
                    (await session.execute(select(func.count()).select_from(Product))).scalar_one()
                )
                seed_info = {"loaded": prod_count > 0, "products": prod_count}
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
            content=ok_response(
                {
                    "status": "ready",
                    "components": components,
                    "migrations": migrations_info,
                    "seed": seed_info,
                }
            ),
        )

    failed = [name for name, st in components.items() if st != "ok"]
    req_id = getattr(request.state, "request_id", None) or get_request_id()
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content=error_payload(
            "SERVICE_UNAVAILABLE",
            f"Dependency check failed: {', '.join(failed)}.",
            req_id,
            {"components": components, "migrations": migrations_info, "seed": seed_info},
        ),
    )
