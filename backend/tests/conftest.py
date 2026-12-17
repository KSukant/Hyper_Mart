from __future__ import annotations

import asyncio
import os
from collections.abc import AsyncIterator, Iterator
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import asyncpg
import pytest
from alembic import command
from alembic.config import Config
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.session import close_connections
from app.main import create_app
from app.seed.dev_credentials import run_dev_credentials
from app.seed.load_master import run_load_master

_BACKEND_DIR = Path(__file__).resolve().parents[1]
_REQUIRED_TEST_DB = "hypermart_test"


def _replace_db(dsn: str, db_name: str) -> str:
    parts = urlsplit(dsn)
    return urlunsplit((parts.scheme, parts.netloc, f"/{db_name}", parts.query, parts.fragment))


def _db_name_from_dsn(dsn: str) -> str:
    return urlsplit(dsn).path.lstrip("/").split("?")[0]


def _enforce_test_database() -> None:
    """Force DATABASE_URL and MIGRATION_DATABASE_URL to hypermart_test and refuse otherwise."""
    get_settings.cache_clear()
    base_settings = get_settings()
    test_app_url = _replace_db(base_settings.DATABASE_URL, _REQUIRED_TEST_DB)
    test_mig_url = _replace_db(base_settings.migration_database_url, _REQUIRED_TEST_DB)
    os.environ["DATABASE_URL"] = test_app_url
    os.environ["MIGRATION_DATABASE_URL"] = test_mig_url
    get_settings.cache_clear()

    active = get_settings()
    if _db_name_from_dsn(active.DATABASE_URL) != _REQUIRED_TEST_DB:
        raise RuntimeError(f"Refusing to run tests: DATABASE_URL must target '{_REQUIRED_TEST_DB}'")
    if _db_name_from_dsn(active.migration_database_url) != _REQUIRED_TEST_DB:
        raise RuntimeError(
            f"Refusing to run tests: MIGRATION_DATABASE_URL must target '{_REQUIRED_TEST_DB}'"
        )


def pytest_configure(config: pytest.Config) -> None:
    del config
    _enforce_test_database()


async def _ensure_and_seed_test_db() -> None:
    settings = get_settings()
    if _db_name_from_dsn(settings.DATABASE_URL) != _REQUIRED_TEST_DB:
        raise RuntimeError(f"Tests must use '{_REQUIRED_TEST_DB}' only")

    admin_url = _replace_db(settings.migration_database_url, "postgres").replace(
        "postgresql+asyncpg://", "postgresql://", 1
    )
    conn = await asyncpg.connect(admin_url)
    try:
        exists = await conn.fetchval(
            "SELECT 1 FROM pg_database WHERE datname = $1", _REQUIRED_TEST_DB
        )
        if not exists:
            await conn.execute(f"CREATE DATABASE {_REQUIRED_TEST_DB} OWNER hypermart")
    finally:
        await conn.close()


def _run_migrations_and_seed() -> None:
    cfg = Config(str(_BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("path_separator", "os")
    cfg.set_main_option("script_location", str(_BACKEND_DIR / "migrations"))
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")

    async def _seed() -> None:
        try:
            await run_load_master()
            await run_dev_credentials()
        finally:
            await close_connections()

    asyncio.run(_seed())


@pytest.fixture(scope="session", autouse=True)
def _prepare_test_database() -> Iterator[None]:
    _enforce_test_database()
    asyncio.run(_ensure_and_seed_test_db())
    _run_migrations_and_seed()
    yield


@pytest.fixture
async def client() -> AsyncIterator[AsyncClient]:
    """Provide an AsyncClient wired to a fresh FastAPI app instance."""
    from app.db.session import get_redis

    await close_connections()
    _enforce_test_database()
    r = get_redis()
    for pat in ("hm:rl:*", "hm:abuse:*"):
        for k in await r.keys(pat):
            await r.delete(k)
    application = create_app()
    transport = ASGITransport(app=application)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac
    await close_connections()
