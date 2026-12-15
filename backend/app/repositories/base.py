from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession


class BaseRepository[ModelT]:
    """Shared read helpers for SQLAlchemy 2.0 models (get by ID/code, paginated list)."""

    def __init__(self, session: AsyncSession, model: type[ModelT]) -> None:
        self.session = session
        self.model = model

    async def get_by_id(self, record_id: UUID) -> ModelT | None:
        res = await self.session.execute(
            select(self.model).where(getattr(self.model, "id") == record_id)  # noqa: B009
        )
        return res.scalar_one_or_none()

    async def get_by_code(self, code_field: str, code: str) -> ModelT | None:
        col = getattr(self.model, code_field)
        res = await self.session.execute(select(self.model).where(col == code))
        return res.scalar_one_or_none()

    async def list_paginated(
        self, *, limit: int = 50, offset: int = 0, order_by: Any | None = None
    ) -> tuple[list[ModelT], int]:
        total_stmt = select(func.count()).select_from(self.model)
        total = int((await self.session.execute(total_stmt)).scalar_one())

        stmt = select(self.model)
        if order_by is not None:
            stmt = stmt.order_by(order_by)
        stmt = stmt.limit(limit).offset(offset)
        items = list((await self.session.execute(stmt)).scalars().all())
        return items, total
