import contextlib
from collections.abc import AsyncIterator

import redis.asyncio as aioredis
from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.config import get_settings

_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None
_redis_client: aioredis.Redis | None = None


def get_engine() -> AsyncEngine:
    global _engine
    if _engine is None:
        settings = get_settings()
        _engine = create_async_engine(
            settings.DATABASE_URL,
            pool_size=5,
            max_overflow=10,
            pool_pre_ping=True,
        )
    return _engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    global _session_factory
    if _session_factory is None:
        _session_factory = async_sessionmaker(
            bind=get_engine(),
            class_=AsyncSession,
            expire_on_commit=False,
        )
    return _session_factory


async def get_session() -> AsyncIterator[AsyncSession]:
    """FastAPI dependency yielding an async database session."""
    factory = get_session_factory()
    async with factory() as session:
        yield session


def get_redis() -> aioredis.Redis:
    global _redis_client
    if _redis_client is None:
        settings = get_settings()
        _redis_client = aioredis.from_url(settings.REDIS_URL, decode_responses=True)  # type: ignore[no-untyped-call]
    return _redis_client


async def check_database() -> bool:
    """Verify PostgreSQL connectivity via SELECT 1."""
    async with get_engine().connect() as conn:
        await conn.execute(text("SELECT 1"))
    return True


async def check_redis() -> bool:
    """Verify Redis connectivity via PING."""
    client = get_redis()
    pong = await client.ping()
    return bool(pong)


async def close_connections() -> None:
    """Close shared DB engine and Redis client cleanly on shutdown."""
    global _engine, _session_factory, _redis_client
    if _redis_client is not None:
        with contextlib.suppress(RuntimeError):
            await _redis_client.aclose()
        _redis_client = None
    if _engine is not None:
        with contextlib.suppress(RuntimeError):
            await _engine.dispose()
        _engine = None
    _session_factory = None
