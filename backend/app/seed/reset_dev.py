from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.config import get_settings
from app.seed.dev_credentials import run_dev_credentials
from app.seed.load_master import run_load_master, run_verify

_BACKEND_DIR = Path(__file__).resolve().parents[2]
_ALLOWED_HOSTS = {"localhost", "127.0.0.1", "postgres"}
_ALLOWED_DEV_DB = "hypermart"


def validate_reset_target(
    *,
    app_env: str,
    db_url: str,
    confirmed: bool,
    allowed_db: str = _ALLOWED_DEV_DB,
) -> str:
    """Enforce strict dev-only safety guards before dropping any schema."""
    if not confirmed:
        raise RuntimeError("Refusing to reset database without --yes flag.")
    if app_env != "development":
        raise RuntimeError(f"Refusing reset-dev when APP_ENV={app_env!r} (must be 'development').")

    parsed = make_url(db_url)
    db_name = parsed.database or ""
    host = (parsed.host or "").lower()

    if db_name == "hypermart_test" or db_name != allowed_db:
        raise RuntimeError(
            f"Refusing reset-dev for database {db_name!r}; only local {allowed_db!r} is allowed."
        )
    if host not in _ALLOWED_HOSTS:
        raise RuntimeError(f"Refusing reset-dev for non-local host {host!r}.")
    return db_name


async def reset_dev_database(
    *, confirmed: bool, allowed_db: str = _ALLOWED_DEV_DB
) -> dict[str, object]:
    """Drop and recreate public schema, run Alembic migrations, and reload master + dev data."""
    settings = get_settings()
    admin_url = settings.MIGRATION_DATABASE_URL or settings.DATABASE_URL
    db_name = validate_reset_target(
        app_env=settings.APP_ENV,
        db_url=admin_url,
        confirmed=confirmed,
        allowed_db=allowed_db,
    )

    engine = create_async_engine(admin_url, future=True)
    try:
        async with engine.begin() as conn:
            await conn.execute(text("DROP SCHEMA IF EXISTS public CASCADE"))
            await conn.execute(text("CREATE SCHEMA public"))
            await conn.execute(text("GRANT ALL ON SCHEMA public TO public"))
    finally:
        await engine.dispose()

    subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=str(_BACKEND_DIR),
        check=True,
    )

    master_counts = await run_load_master()
    dev_counts = await run_dev_credentials()
    ok, verify_report = await run_verify()
    if not ok:
        raise RuntimeError(f"Post-reset verification failed: {json.dumps(verify_report)}")

    return {
        "database": db_name,
        "master": master_counts,
        "devCredentials": dev_counts,
        "verify": verify_report["counts"],
    }
