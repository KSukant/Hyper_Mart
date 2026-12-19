from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import public
from app.db.session import get_redis, get_session
from app.models.locations import City, Pincode
from app.schemas.common import ok_response
from app.services.pricing_engine import get_effective_settings

router = APIRouter(prefix="/help", tags=["help"])


@router.get("/facts")
async def get_help_facts(
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    _: None = public(),
) -> dict[str, Any]:
    """Read-only public business facts for the customer Help Center (no personal data)."""
    cfg = await get_effective_settings(db, redis)
    delivery = cfg["deliveryRules"]
    cod = cfg["codRules"]

    launched_cities = [
        c.name
        for c in (
            await db.scalars(
                select(City).where(City.launched.is_(True)).order_by(City.name.asc())
            )
        ).all()
    ]
    pincodes = (
        await db.scalars(
            select(Pincode)
            .where(Pincode.serviceable.is_(True))
            .order_by(Pincode.pincode.asc())
        )
    ).all()

    return ok_response(
        {
            "launchCities": launched_cities or ["Coimbatore"],
            "serviceablePincodes": [
                {
                    "pincode": p.pincode,
                    "area": p.area,
                    "codEligible": p.cod_eligible,
                    "sameDayFresh": p.same_day_fresh,
                }
                for p in pincodes
            ],
            "deliveryRules": {
                "freeDeliveryThresholdPaise": delivery["freeDeliveryThresholdPaise"],
                "memberFreeDeliveryThresholdPaise": delivery["memberFreeDeliveryThresholdPaise"],
                "smallOrderMinimumPaise": delivery["smallOrderMinimumPaise"],
                "baseFeeByBandPaise": delivery["baseFeeByBandPaise"],
                "coldChainFeePaise": delivery["coldChainFeePaise"],
                "heavyItemFeePaise": delivery["heavyItemFeePaise"],
            },
            "codRules": {
                "enabled": cod["enabled"],
                "feePaise": cod["feePaise"],
                "maxOrderValuePaise": cod.get("maxOrderValuePaise"),
            },
            "returnWindowsDays": cfg["returnWindowsDays"],
            "paymentWindowMinutes": 15,
            "deliveryCodeDigits": 4,
            "supportSlaHours": {"high": 4, "normal": 24},
            "supportHours": "9:00 AM - 9:00 PM IST (Mon-Sun)",
            "supportContact": {
                "phone": "Configure support phone in Help Center settings (placeholder)",
                "email": "support@hypermart.example (placeholder)",
                "isPlaceholder": True,
            },
        }
    )
