"""Idempotent demo seed for Phone Orders ("Order on call") on test/e2e DBs only."""

from __future__ import annotations

import asyncio
import sys
from datetime import UTC, date, datetime, timedelta
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import hash_secret
from app.db.session import close_connections, get_session_factory
from app.models.catalogue import Sku
from app.models.identity import Customer, CustomerAddress, Staff
from app.models.orders import Order, OrderItem
from app.services.cod_protection_service import get_or_create_trust

_ALLOWED_DBS = ("hypermart_test", "hypermart_e2e")


def _check_target_db(allow_dev: bool = False) -> str:
    db_name = urlparse(get_settings().DATABASE_URL).path.lstrip("/")
    if db_name not in _ALLOWED_DBS and not (allow_dev and db_name == "hypermart"):
        raise RuntimeError(
            f"Refusing to seed phone orders demo on DB '{db_name}' (allowed: {_ALLOWED_DBS})"
        )
    return db_name


async def seed_phone_orders_demo_in_session(db: AsyncSession) -> dict[str, object]:
    """Seed OA-601, OA-602, trusted customer (2 orders), risky customer, and no-email customer."""
    settings = get_settings()
    pw_hash = hash_secret(settings.DEV_STAFF_PASSWORD)
    now = datetime.now(UTC)

    for emp_id, name in (
        ("OA-601", "Kiran Phone Assistant"),
        ("OA-602", "Meena Phone Assistant"),
    ):
        st = await db.scalar(select(Staff).where(Staff.employee_id == emp_id))
        if st is None:
            db.add(
                Staff(
                    employee_id=emp_id,
                    name=name,
                    role_code="order_assistant",
                    portal="operations",
                    password_hash=pw_hash,
                    must_change_secret=False,
                    active=True,
                )
            )
        else:
            st.password_hash = pw_hash
            st.active = True
            st.must_change_secret = False
            st.failed_attempts = 0
            st.locked_until = None

    customers_spec = [
        ("CU-PO-001", "Ramesh Natarajan", "+919876500101", "ramesh.po@example.test", 0),
        ("CU-PO-002", "Vikram Risky", "+919876500102", "vikram.po@example.test", 3),
        ("CU-PO-003", "Lakshmi NoEmail", "+919876500103", None, 0),
    ]
    cust_map: dict[str, Customer] = {}
    for code, cname, phone, email, refusals in customers_spec:
        c = await db.scalar(select(Customer).where(Customer.phone_e164 == phone))
        if c is None:
            c = Customer(
                customer_code=code,
                full_name=cname,
                phone_e164=phone,
                email=email,
                otp_verified=True,
                profile_completed=True,
                cod_refusals=refusals,
                terms_accepted_version="v1",
                terms_accepted_at=now,
            )
            db.add(c)
            await db.flush()
        else:
            c.cod_refusals = refusals
            c.email = email
        cust_map[code] = c
        trust = await get_or_create_trust(db, c.id)
        if code == "CU-PO-001":
            trust.cod_tier = "trusted"
            trust.score = 90
        elif code == "CU-PO-002":
            trust.cod_tier = "risky"
            trust.score = 20

        addr_code = f"ADR-{code}"
        addr = await db.scalar(
            select(CustomerAddress).where(CustomerAddress.address_code == addr_code)
        )
        if addr is None:
            db.add(
                CustomerAddress(
                    customer_id=c.id,
                    address_code=addr_code,
                    label="Home",
                    recipient_name=cname,
                    phone_e164=phone,
                    line1="42 Avinashi Road",
                    landmark="Near KMCH",
                    area="Peelamedu",
                    city="Coimbatore",
                    state="Tamil Nadu",
                    pincode="641004",
                )
            )

    await db.flush()
    sku = await db.scalar(select(Sku).where(Sku.active.is_(True)).order_by(Sku.sku_code.asc()))
    if sku is not None:
        trusted = cust_map["CU-PO-001"]
        for idx, ocode in enumerate(("HM-PO-PAST1", "HM-PO-PAST2"), start=1):
            existing_ord = await db.scalar(select(Order).where(Order.order_code == ocode))
            if existing_ord is None:
                ord_row = Order(
                    order_code=ocode,
                    source="real",
                    customer_id=trusted.id,
                    customer_name=trusted.full_name,
                    customer_phone=trusted.phone_e164 or "",
                    address_snapshot={
                        "addressCode": "ADR-CU-PO-001",
                        "label": "Home",
                        "recipientName": trusted.full_name,
                        "phone": trusted.phone_e164,
                        "line1": "42 Avinashi Road",
                        "landmark": "Near KMCH",
                        "area": "Peelamedu",
                        "city": "Coimbatore",
                        "state": "Tamil Nadu",
                        "pincode": "641004",
                    },
                    city_code="cbe",
                    warehouse_code="wh-cbe-01",
                    slot_date=date.today() - timedelta(days=5 + idx),
                    slot_code="s-07",
                    status="delivered",
                    payment_method="cod",
                    payment_status="successful",
                    items_total_paise=10000,
                    payable_paise=10000,
                    final_payable_paise=10000,
                    created_at=now - timedelta(days=5 + idx),
                )
                db.add(ord_row)
                await db.flush()
                db.add(
                    OrderItem(
                        source="real",
                        order_id=ord_row.id,
                        line_code=f"{ocode}-L01",
                        sku_id=sku.id,
                        department="food",
                        name=sku.sku_name,
                        bin_code="A-01-01",
                        return_policy_code="rp-food-01",
                        qty_ordered=2,
                        unit_price_paise=5000,
                        line_total_paise=10000,
                    )
                )

    await db.commit()
    return {
        "staff": ["OA-601", "OA-602"],
        "customers": ["CU-PO-001", "CU-PO-002", "CU-PO-003"],
    }


async def run_seed(allow_dev: bool = False) -> dict[str, object]:
    _check_target_db(allow_dev=allow_dev)
    async with get_session_factory()() as db:
        return await seed_phone_orders_demo_in_session(db)


def main() -> None:
    allow_dev = "--allow-dev" in sys.argv[1:]
    try:
        res = asyncio.run(run_seed(allow_dev=allow_dev))
        print("Seeded phone orders demo:", res)
    finally:
        asyncio.run(close_connections())


if __name__ == "__main__":
    main()
