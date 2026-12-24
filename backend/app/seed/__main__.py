import asyncio
import json
import sys

from app.db.session import close_connections, get_session_factory
from app.seed.dev_credentials import run_dev_credentials
from app.seed.load_master import (
    run_load_master,
    run_sync_permissions,
    run_verify,
    run_verify_permissions,
)
from app.seed.reset_dev import reset_dev_database, reset_e2e_database
from app.services.samples_service import verify_sample_consistency


async def _main(cmd: str) -> int:
    try:
        if cmd == "load-master":
            counts = await run_load_master()
            print("Loaded master data:", json.dumps(counts, indent=2))
            return 0
        if cmd == "verify":
            ok, report = await run_verify()
            print(json.dumps(report, indent=2))
            return 0 if ok else 1
        if cmd == "sync-permissions":
            print(json.dumps(await run_sync_permissions(), indent=2))
            return 0
        if cmd == "verify-permissions":
            ok, report = await run_verify_permissions()
            print(json.dumps(report, indent=2))
            return 0 if ok else 1
        if cmd == "verify-samples":
            async with get_session_factory()() as db:
                report = await verify_sample_consistency(db)
            print(json.dumps(report, indent=2))
            return 0 if report["passed"] else 1
        if cmd == "dev-credentials":
            counts = await run_dev_credentials()
            print("Seeded dev credentials:", json.dumps(counts, indent=2))
            return 0
        if cmd == "reset-dev":
            confirmed = "--yes" in sys.argv[2:]
            result = await reset_dev_database(confirmed=confirmed)
            print("Dev database reset complete:", json.dumps(result, indent=2))
            return 0
        if cmd == "reset-e2e":
            result = await reset_e2e_database()
            print("E2E database reset complete:", json.dumps(result, indent=2))
            return 0
        print(
            "Usage: python -m app.seed "
            "[load-master|verify|verify-permissions|dev-credentials|reset-dev --yes|reset-e2e]",
            file=sys.stderr,
        )
        return 2
    finally:
        await close_connections()


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else "load-master"
    raise SystemExit(asyncio.run(_main(command)))
