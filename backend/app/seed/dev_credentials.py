from __future__ import annotations

from sqlalchemy import select

from app.auth.tiers import get_role_tier
from app.core.config import get_settings
from app.core.security import hash_secret
from app.db.session import get_session_factory
from app.models.identity import Staff


async def run_dev_credentials() -> dict[str, int]:
    """Seed development-only PIN/password hashes for all staff rows."""
    settings = get_settings()
    if settings.APP_ENV != "development":
        raise RuntimeError("dev-credentials can only run when APP_ENV=development")

    pw_hash = hash_secret(settings.DEV_STAFF_PASSWORD)
    pin_hash = hash_secret(settings.DEV_STAFF_PIN)

    factory = get_session_factory()
    counts = {"tier1": 0, "tier2": 0, "tier3": 0}
    async with factory() as session:
        rows = (await session.scalars(select(Staff))).all()
        for staff in rows:
            tier = get_role_tier(staff.role_code)
            if tier == 3:
                staff.pin_hash = pin_hash
                counts["tier3"] += 1
            elif tier == 2:
                staff.password_hash = pw_hash
                counts["tier2"] += 1
            else:
                staff.password_hash = pw_hash
                counts["tier1"] += 1
            staff.failed_attempts = 0
            staff.locked_until = None
            staff.must_change_secret = False
        await session.commit()

    return counts
