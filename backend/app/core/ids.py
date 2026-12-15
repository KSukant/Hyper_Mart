from datetime import date

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def next_order_code(session: AsyncSession, target_date: date | None = None) -> str:
    """Allocate a concurrency-safe daily order code (HM-YYMMDD-NNNN) from PostgreSQL."""
    if target_date is None:
        res = await session.execute(text("SELECT next_daily_order_code()"))
    else:
        res = await session.execute(
            text("SELECT next_daily_order_code(:target_date)"),
            {"target_date": target_date},
        )
    return str(res.scalar_one())


async def next_business_code(session: AsyncSession, prefix: str, pad: int = 4) -> str:
    """Allocate a concurrency-safe prefixed business code (PAY-0001, REF-0001, etc.)."""
    res = await session.execute(
        text("SELECT next_business_code(:prefix, :pad)"),
        {"prefix": prefix, "pad": pad},
    )
    return str(res.scalar_one())
