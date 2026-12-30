from __future__ import annotations

import json
import os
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


async def reset_e2e_database() -> dict[str, object]:
    """Ensure local hypermart_e2e exists, drop/recreate schema, migrate, and seed."""
    settings = get_settings()
    if settings.APP_ENV != "development":
        raise RuntimeError(
            f"Refusing reset-e2e when APP_ENV={settings.APP_ENV!r} (must be 'development')."
        )

    base_admin = make_url(settings.MIGRATION_DATABASE_URL or settings.DATABASE_URL)
    base_app = make_url(settings.DATABASE_URL)
    e2e_admin_url = base_admin.set(database="hypermart_e2e").render_as_string(hide_password=False)
    e2e_app_url = base_app.set(database="hypermart_e2e").render_as_string(hide_password=False)

    validate_reset_target(
        app_env=settings.APP_ENV,
        db_url=e2e_admin_url,
        confirmed=True,
        allowed_db="hypermart_e2e",
    )

    postgres_url = base_admin.set(database="postgres").render_as_string(hide_password=False)
    pg_eng = create_async_engine(postgres_url, isolation_level="AUTOCOMMIT")
    try:
        async with pg_eng.connect() as conn:
            exists = await conn.scalar(
                text("SELECT 1 FROM pg_database WHERE datname = 'hypermart_e2e'")
            )
            if not exists:
                await conn.execute(text("CREATE DATABASE hypermart_e2e"))
    finally:
        await pg_eng.dispose()

    os.environ["DATABASE_URL"] = e2e_app_url
    os.environ["MIGRATION_DATABASE_URL"] = e2e_admin_url
    get_settings.cache_clear()
    summary = await reset_dev_database(confirmed=True, allowed_db="hypermart_e2e")

    from app.seed.seed_beauty_real_demo import run_seed as run_beauty_real_demo_seed
    from app.seed.seed_beauty_upgrades_demo import run_seed as run_beauty_upgrades_demo_seed
    from app.seed.seed_food_real_demo import run_seed as run_food_real_demo_seed
    from app.seed.seed_phone_orders_demo import run_seed as run_phone_orders_demo_seed
    from app.seed.seed_round3a_demo import run_seed as run_round3a_demo_seed
    from app.seed.seed_round3b_demo import run_seed as run_round3b_demo_seed

    summary["phoneOrdersDemo"] = await run_phone_orders_demo_seed(allow_dev=False)
    summary["round3aDemo"] = await run_round3a_demo_seed(allow_dev=False)
    summary["round3bDemo"] = await run_round3b_demo_seed(allow_dev=False)
    summary["beautyRealDemo"] = await run_beauty_real_demo_seed(allow_dev=False)
    summary["beautyUpgradesDemo"] = await run_beauty_upgrades_demo_seed(allow_dev=False)
    summary["foodRealDemo"] = await run_food_real_demo_seed(allow_dev=False)
    return summary
