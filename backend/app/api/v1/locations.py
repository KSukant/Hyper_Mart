from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import public
from app.db.session import get_redis, get_session
from app.models.locations import City, DeliverySlot
from app.schemas.common import ok_response
from app.services.serviceability import check_pincode_serviceability

router = APIRouter(prefix="/locations", tags=["locations"])


@router.get("/check")
async def check_pincode(
    pincode: str = Query(..., min_length=4, max_length=12),
    days: int = Query(default=3, ge=1, le=7),
    department: str = Query(default="food"),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    _: None = public(),
) -> dict[str, Any]:
    data = await check_pincode_serviceability(
        db, redis, pincode=pincode, days=days, department=department
    )
    return ok_response(data)


@router.get("/cities")
async def list_cities(
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    rows = (await db.scalars(select(City).order_by(City.name))).all()
    return ok_response(
        {
            "cities": [
                {
                    "code": c.code,
                    "name": c.name,
                    "state": c.state,
                    "stateCode": c.state_code,
                    "launched": c.launched,
                }
                for c in rows
            ]
        }
    )


@router.get("/slots")
async def list_slots(
    db: AsyncSession = Depends(get_session),
    _: None = public(),
) -> dict[str, Any]:
    rows = (
        await db.scalars(
            select(DeliverySlot)
            .where(
                DeliverySlot.active.is_(True),
                DeliverySlot.slot_type == "standard",
                DeliverySlot.vehicle_type == "bike",
            )
            .order_by(DeliverySlot.from_time)
        )
    ).all()
    return ok_response(
        {
            "slots": [
                {
                    "slotCode": s.slot_code,
                    "label": s.label,
                    "from": s.from_time.strftime("%H:%M"),
                    "to": s.to_time.strftime("%H:%M"),
                    "sameDayAllowed": s.same_day_allowed,
                    "allowedHandling": s.allowed_handling,
                    "capacityPerWarehouse": s.capacity_per_warehouse,
                }
                for s in rows
            ]
        }
    )
