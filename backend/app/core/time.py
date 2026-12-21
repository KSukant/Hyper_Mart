"""Shared Asia/Kolkata (IST) date/time helpers."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))


def now_ist(at: datetime | None = None) -> datetime:
    """Return the current (or provided) timestamp converted to Asia/Kolkata."""
    base = at if at is not None else datetime.now(UTC)
    if base.tzinfo is None:
        base = base.replace(tzinfo=UTC)
    return base.astimezone(IST)


def today_ist(at: datetime | None = None) -> date:
    """Return today's calendar date in Asia/Kolkata (never UTC date)."""
    return now_ist(at).date()


def to_ist(dt: datetime) -> datetime:
    """Convert any datetime to Asia/Kolkata."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(IST)


def format_ist(dt: datetime | None = None) -> str:
    """Format a datetime as a human-friendly IST string."""
    return now_ist(dt).strftime("%d %b %Y, %I:%M %p IST")
