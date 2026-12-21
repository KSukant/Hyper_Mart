"""Idempotent seed for Critical Solutions demo data (test/e2e DBs only by default)."""

from __future__ import annotations

import asyncio
import sys
from datetime import timedelta

from sqlalchemy import select

from app.core.config import get_settings
from app.core.time import today_ist
from app.db.session import get_session_factory
from app.models.catalogue import Sku
from app.models.identity import Customer, CustomerAddress
from app.models.subscriptions import Subscription, SubscriptionItem
from app.models.trust import CustomerTrust
from app.models.wallet import WalletLedger


async def seed_critical_demo(allow_dev: bool = False) -> dict[str, str]:
    cfg = get_settings()
    db_name = cfg.DATABASE_URL.rsplit("/", 1)[-1].split("?")[0]
    if db_name not in ("hypermart_test", "hypermart_e2e") and not allow_dev:
        raise RuntimeError(
            f"Refusing to run seed_critical_demo on database '{db_name}'. "
            "Pass --allow-dev only with explicit approval."
        )

    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).order_by(Customer.created_at.asc()).limit(1))
        if cust is None:
            return {"status": "no_customers"}
        addr = await db.scalar(
            select(CustomerAddress).where(CustomerAddress.customer_id == cust.id).limit(1)
        )
        sku = await db.scalar(select(Sku).where(Sku.active.is_(True)).limit(1))

        # Wallet credit
        existing_w = await db.scalar(
            select(WalletLedger).where(WalletLedger.reference_code == "CRIT-DEMO-TOPUP")
        )
        if existing_w is None:
            db.add(
                WalletLedger(
                    source="sample",
                    customer_id=cust.id,
                    delta_paise=50_000,
                    reason="Critical Solutions demo wallet credit",
                    reference_code="CRIT-DEMO-TOPUP",
                )
            )

        # Trust row
        tr = await db.scalar(select(CustomerTrust).where(CustomerTrust.customer_id == cust.id))
        if tr is None:
            db.add(CustomerTrust(customer_id=cust.id, score=90, cod_tier="trusted"))

        # Sample Morning Basket subscription
        if addr is not None and sku is not None:
            sub = await db.scalar(
                select(Subscription).where(Subscription.subscription_code == "SUB-DEMO-01")
            )
            if sub is None:
                sub = Subscription(
                    subscription_code="SUB-DEMO-01",
                    customer_id=cust.id,
                    address_id=addr.id,
                    status="active",
                )
                db.add(sub)
                await db.flush()
                db.add(
                    SubscriptionItem(
                        subscription_id=sub.id,
                        sku_id=sku.id,
                        qty_by_weekday={
                            "mon": 1,
                            "tue": 1,
                            "wed": 1,
                            "thu": 1,
                            "fri": 1,
                            "sat": 1,
                            "sun": 1,
                        },
                        start_date=today_ist() + timedelta(days=1),
                        active=True,
                    )
                )

        await db.commit()
    return {"status": "seeded", "database": db_name}


def main() -> None:
    allow_dev = "--allow-dev" in sys.argv
    res = asyncio.run(seed_critical_demo(allow_dev=allow_dev))
    print(res)


if __name__ == "__main__":
    main()
