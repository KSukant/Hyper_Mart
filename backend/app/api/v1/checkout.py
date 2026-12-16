from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header
from fastapi.responses import JSONResponse
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import require_customer
from app.db.session import get_redis, get_session
from app.schemas.common import ok_response
from app.services.checkout_service import CheckoutRequest, execute_checkout

router = APIRouter(prefix="/checkout", tags=["checkout"])


@router.post("", status_code=201)
async def checkout(
    body: CheckoutRequest,
    actor: Annotated[CustomerActor, Depends(require_customer())],
    idempotency_key: Annotated[str, Header(..., alias="Idempotency-Key", min_length=1)],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> JSONResponse:
    async with db.begin():
        status_code, payload = await execute_checkout(
            db,
            redis,
            customer_id=actor.customer.id,
            idempotency_key=idempotency_key,
            req=body,
        )
    data: dict[str, Any] = ok_response(payload)
    return JSONResponse(status_code=status_code, content=data)
