from __future__ import annotations

import argparse
import asyncio
import sys

from sqlalchemy import delete

from app.core.config import get_settings
from app.db.session import close_connections, get_session_factory
from app.models.identity import Customer, CustomerAddress, OtpCode, Session
from app.services.samples_service import reset_all_activity
from scripts.issue_staff_credentials import issue_credentials


async def reset_real_mode() -> None:
    settings = get_settings()
    if settings.APP_ENV != "development":
        raise RuntimeError("reset-real can only run in development")
    db_name = settings.DATABASE_URL.rsplit("/", 1)[-1].split("?")[0]
    if db_name != "hypermart":
        raise RuntimeError(f"Refusing to run on database '{db_name}' (only 'hypermart' allowed)")

    factory = get_session_factory()
    async with factory() as db:
        await reset_all_activity(db, actor_id="CLI-RESET-REAL", settings=settings)
        await db.execute(delete(OtpCode))
        await db.execute(delete(Session))
        await db.execute(delete(CustomerAddress))
        await db.execute(delete(Customer))
        await db.commit()

    await close_connections()
    staff_count = await issue_credentials()
    print(
        f"Real-mode reset complete: activity and dev customers cleared; "
        f"{staff_count} staff credentials written to DEV_LOGINS.md."
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Reset dev database to clean real mode.")
    parser.add_argument(
        "--yes", action="store_true", help="Confirm clearing activity and dev customers"
    )
    args = parser.parse_args()
    if not args.yes:
        print("Refusing to reset without --yes. Run: npm.cmd run backend:db:reset-real -- --yes")
        return 1
    asyncio.run(reset_real_mode())
    return 0


if __name__ == "__main__":
    sys.exit(main())
