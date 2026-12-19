from __future__ import annotations

import asyncio
import secrets
import string
import subprocess
from pathlib import Path

from sqlalchemy import delete, select

from app.auth.tiers import get_role_tier
from app.core.config import get_settings
from app.core.security import hash_secret
from app.db.session import close_connections, get_session_factory
from app.models.identity import Session, Staff
from app.services.staff_auth import _is_weak_pin

_ROOT = Path(__file__).resolve().parents[2]


def _random_password(length: int = 14) -> str:
    letters = string.ascii_letters
    digits = string.digits
    chars = [
        secrets.choice(string.ascii_uppercase),
        secrets.choice(string.ascii_lowercase),
        secrets.choice(digits),
        *[secrets.choice(letters + digits) for _ in range(length - 3)],
    ]
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


def _random_pin() -> str:
    while True:
        pin = "".join(secrets.choice(string.digits) for _ in range(6))
        if not _is_weak_pin(pin):
            return pin


async def issue_credentials() -> int:
    settings = get_settings()
    if settings.APP_ENV != "development":
        raise RuntimeError("issue_staff_credentials can only run in development")
    db_name = settings.DATABASE_URL.rsplit("/", 1)[-1].split("?")[0]
    if db_name != "hypermart":
        raise RuntimeError(f"Refusing to run on database '{db_name}' (only 'hypermart' allowed)")

    # Verify DEV_LOGINS.md is git-ignored before writing credentials
    chk = subprocess.run(
        ["git", "check-ignore", "DEV_LOGINS.md"],
        cwd=str(_ROOT),
        capture_output=True,
        text=True,
    )
    if chk.returncode != 0:
        raise RuntimeError("DEV_LOGINS.md must be git-ignored before writing credentials")

    rows_out: list[tuple[str, str, str, int, str, str, str]] = []
    factory = get_session_factory()
    async with factory() as db:
        staff_rows = (
            await db.scalars(
                select(Staff).where(Staff.active.is_(True)).order_by(Staff.employee_id)
            )
        ).all()
        for s in staff_rows:
            tier = get_role_tier(s.role_code)
            if tier == 3:
                temp_secret = _random_pin()
                s.pin_hash = hash_secret(temp_secret)
                login_type = "6-digit PIN (forced change on first login)"
            else:
                temp_secret = _random_password()
                s.password_hash = hash_secret(temp_secret)
                login_type = (
                    "Password + Google Authenticator (QR on first login)"
                    if tier == 1
                    else "Password (forced change on first login)"
                )
            s.must_change_secret = True
            s.failed_attempts = 0
            s.locked_until = None
            await db.execute(
                delete(Session).where(Session.subject_type == "staff", Session.subject_id == s.id)
            )
            portal_url = f"http://localhost:3000/login/{s.portal}"
            rows_out.append(
                (s.employee_id, s.name, s.role_code, tier, portal_url, login_type, temp_secret)
            )
        await db.commit()

    await close_connections()

    lines = [
        "# HyperMart Local Dev Logins (Git-Ignored)",
        "",
        (
            "Each staff account has its own random temporary credential and must set "
            "a new password/PIN on first login."
        ),
        (
            "Tier 1 accounts (ADM-001, FIN-201, FIN-202) enroll Google Authenticator "
            "via the in-browser QR code on first login."
        ),
        "",
        (
            "| Employee ID | Name | Role | Tier | Portal Login URL | "
            "Login Type | Temporary Credential |"
        ),
        "|---|---|---|---|---|---|---|",
    ]
    for emp_id, name, role, tier, url, ltype, cred in rows_out:
        lines.append(
            f"| `{emp_id}` | {name} | `{role}` | Tier {tier} | {url} | {ltype} | `{cred}` |"
        )
    lines.extend(
        [
            "",
            "## Customer OTP Login (Development)",
            "- Storefront: http://localhost:3000/",
            "- Dev OTP Inbox: `http://127.0.0.1:8000/api/v1/dev/otp-inbox?phone=<10-digit-phone>`",
            "",
        ]
    )
    (_ROOT / "DEV_LOGINS.md").write_text("\n".join(lines), encoding="utf-8")
    return len(rows_out)


if __name__ == "__main__":
    count = asyncio.run(issue_credentials())
    print(f"Issued temporary credentials for {count} staff accounts into DEV_LOGINS.md.")
