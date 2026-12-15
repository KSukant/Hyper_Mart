import logging
from typing import Any

from arq import cron
from arq.connections import RedisSettings

from app.core.config import get_settings

logger = logging.getLogger("hypermart.worker")


async def heartbeat(_ctx: dict[str, Any]) -> str:
    """Periodic worker heartbeat task (every minute)."""
    logger.info("ARQ worker heartbeat ok")
    return "ok"


class WorkerSettings:
    """ARQ worker settings using Redis URL from application configuration."""

    redis_settings = RedisSettings.from_dsn(get_settings().REDIS_URL)
    cron_jobs = [cron(heartbeat, minute=set(range(60)), second=0)]  # type: ignore[arg-type]
