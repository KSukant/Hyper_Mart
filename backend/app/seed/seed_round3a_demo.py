"""Idempotent demo seed for Round 3A (Bank Transfer, Deal Caps/Reorder, B2B)."""

from __future__ import annotations

import asyncio
import sys
from datetime import UTC, date, datetime, timedelta
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.session import close_connections, get_session_factory
from app.models.b2b import B2bQuote, B2bQuoteEvent, BusinessAccount
from app.models.bank_transfer import BankTransferExpectation
from app.models.catalogue import Offer, Price, Product, Sku
from app.models.identity import Customer, CustomerAddress
from app.models.offers_reorder import ReorderSuggestion
from app.models.orders import Order, OrderItem

_ALLOWED_DBS = ("hypermart_test", "hypermart_e2e")


def _check_target_db(allow_dev: bool = False) -> str:
    db_name = urlparse(get_settings().DATABASE_URL).path.lstrip("/")
    if db_name not in _ALLOWED_DBS and not (allow_dev and db_name == "hypermart"):
        raise RuntimeError(
            f"Refusing to seed Round 3A demo on DB '{db_name}' (allowed: {_ALLOWED_DBS})"
        )
    return db_name


async def seed_round3a_demo_in_session(db: AsyncSession) -> dict[str, object]:
    now = datetime.now(UTC)

    # Ensure demo customers exist
    cust_a = await db.scalar(select(Customer).where(Customer.phone_e164 == "+919876500301"))
    if cust_a is None:
        cust_a = Customer(
            customer_code="CU-R3A-001",
            full_name="Anand Krishnan",
            phone_e164="+919876500301",
            email="anand.r3a@example.test",
            otp_verified=True,
            profile_completed=True,
            terms_accepted_version="v1",
            terms_accepted_at=now,
        )
        db.add(cust_a)
        await db.flush()

    cust_b = await db.scalar(select(Customer).where(Customer.phone_e164 == "+919876500302"))
    if cust_b is None:
        cust_b = Customer(
            customer_code="CU-R3A-002",
            full_name="Priya Enterprises",
            phone_e164="+919876500302",
            email="priya.b2b@example.test",
            otp_verified=True,
            profile_completed=True,
            terms_accepted_version="v1",
            terms_accepted_at=now,
        )
        db.add(cust_b)
        await db.flush()

    cust_c = await db.scalar(select(Customer).where(Customer.phone_e164 == "+919876500303"))
    if cust_c is None:
        cust_c = Customer(
            customer_code="CU-R3A-003",
            full_name="Kovai Grocers LLP",
            phone_e164="+919876500303",
            email="kovai.b2b@example.test",
            otp_verified=True,
            profile_completed=True,
            terms_accepted_version="v1",
            terms_accepted_at=now,
        )
        db.add(cust_c)
        await db.flush()

    addr_a = await db.scalar(
        select(CustomerAddress).where(CustomerAddress.customer_id == cust_a.id)
    )
    if addr_a is None:
        addr_a = CustomerAddress(
            customer_id=cust_a.id,
            address_code="ADR-CU-R3A-001",
            label="Home",
            recipient_name=cust_a.full_name,
            phone_e164=cust_a.phone_e164 or "+919876500301",
            line1="12 Race Course Road",
            area="Race Course",
            city="Coimbatore",
            state="Tamil Nadu",
            pincode="641018",
        )
        db.add(addr_a)
        await db.flush()

    addr_c = await db.scalar(
        select(CustomerAddress).where(CustomerAddress.customer_id == cust_c.id)
    )
    if addr_c is None:
        addr_c = CustomerAddress(
            customer_id=cust_c.id,
            address_code="ADR-CU-R3A-003",
            label="Work",
            recipient_name=cust_c.full_name,
            phone_e164=cust_c.phone_e164 or "+919876500303",
            line1="105 Avinashi Road",
            area="Peelamedu",
            city="Coimbatore",
            state="Tamil Nadu",
            pincode="641004",
        )
        db.add(addr_c)
        await db.flush()

    skus = (await db.scalars(select(Sku).where(Sku.active.is_(True)).limit(4))).all()
    if not skus:
        return {"skipped": "no active skus"}

    # 1. 3 awaiting bank-transfer orders
    bt_specs = [
        ("HM-261229-9001", 1250000, None),
        ("HM-261229-9002", 1500000, "UTR9002DEMO001"),
        ("HM-261229-9003", 1800000, None),
    ]
    for ocode, amt_paise, utr in bt_specs:
        existing_o = await db.scalar(select(Order).where(Order.order_code == ocode))
        if existing_o is None:
            o = Order(
                order_code=ocode,
                source="real",
                customer_id=cust_a.id,
                customer_name=cust_a.full_name,
                customer_phone=cust_a.phone_e164 or "+919876500301",
                city_code="cbe",
                warehouse_code="wh-cbe-01",
                status="awaiting_bank_transfer",
                payment_method="bank_transfer",
                payment_status="pending",
                items_total_paise=amt_paise,
                discount_paise=0,
                delivery_fee_paise=0,
                cod_fee_paise=0,
                cold_chain_fee_paise=0,
                heavy_fee_paise=0,
                payable_paise=amt_paise,
                final_payable_paise=amt_paise,
                slot_date=date.today() + timedelta(days=1),
                slot_code="s-07",
                address_snapshot={
                    "addressCode": "ADR-CU-R3A-001",
                    "recipientName": cust_a.full_name,
                    "phone": cust_a.phone_e164,
                    "line1": addr_a.line1,
                    "area": addr_a.area,
                    "city": "Coimbatore",
                    "state": "Tamil Nadu",
                    "pincode": addr_a.pincode,
                },
            )
            db.add(o)
            await db.flush()
            db.add(
                OrderItem(
                    source="real",
                    order_id=o.id,
                    line_code=f"{ocode}-L1",
                    sku_id=skus[0].id,
                    department="electronics",
                    name=skus[0].sku_name or "Demo Bulk Electronics Item",
                    bin_code="A-01-01",
                    return_policy_code="rp-elec-01",
                    qty_ordered=1,
                    unit_price_paise=amt_paise,
                    line_total_paise=amt_paise,
                )
            )
            db.add(
                BankTransferExpectation(
                    order_id=o.id,
                    reference=ocode,
                    expected_paise=amt_paise,
                    received_paise=0,
                    status="awaiting",
                    customer_utr=utr,
                    customer_utr_at=now if utr else None,
                    hold_expires_at=now + timedelta(hours=24),
                )
            )

    # 2. Active deal cap 50 / limit 2 at 70% claimed (35/50) on a non-Fresh-Tomatoes product
    offer = await db.scalar(select(Offer).where(Offer.offer_code == "OFFER-R3A-CAP"))
    if offer is None:
        prod = await db.scalar(
            select(Product)
            .where(Product.department == "electronics", Product.active.is_(True))
            .limit(1)
        )
        if prod is None:
            prod = await db.scalar(select(Product).where(Product.id == skus[-1].product_id))
        if prod is not None:
            db.add(
                Offer(
                    offer_code="OFFER-R3A-CAP",
                    label="Flash Cap 50 Deal",
                    product_code=prod.product_code,
                    offer_type="flash",
                    discount_pct=20,
                    deal_stock_cap=50,
                    deal_claimed=35,
                    per_customer_limit=2,
                    status="active",
                    starts_at=now - timedelta(hours=2),
                    ends_at=now + timedelta(days=2),
                    city_codes=["cbe"],
                )
            )

    # 3. Reorder suggestions for 3 SKUs
    for idx, sku in enumerate(skus[:3]):
        existing_rs = await db.scalar(
            select(ReorderSuggestion).where(
                ReorderSuggestion.sku_id == sku.id, ReorderSuggestion.status == "open"
            )
        )
        if existing_rs is None:
            db.add(
                ReorderSuggestion(
                    sku_id=sku.id,
                    avg_daily_sales=12.5 + idx * 3,
                    days_left=1.2 + idx * 0.4,
                    suggested_qty=60 + idx * 20,
                    status="open",
                )
            )

    # 4. 1 pending B2B application + 1 approved B2B with 1 priced/sent quote & 1 requested quote
    ba_pend = await db.scalar(
        select(BusinessAccount).where(BusinessAccount.account_code == "BA-DEMO-PEND")
    )
    if ba_pend is None:
        db.add(
            BusinessAccount(
                account_code="BA-DEMO-PEND",
                customer_id=cust_b.id,
                gstin="33AABCU9603R1ZU",
                legal_name="Priya Enterprises Pvt Ltd",
                trade_name="Priya Mart",
                billing_address={
                    "line1": "88 DB Road, RS Puram",
                    "city": "Coimbatore",
                    "pincode": "641002",
                    "state": "Tamil Nadu",
                },
                state_code="33",
                contact_name="Priya Sundaram",
                contact_phone="+919876500302",
                status="pending",
            )
        )

    ba_appr = await db.scalar(
        select(BusinessAccount).where(BusinessAccount.account_code == "BA-DEMO-APPR")
    )
    if ba_appr is None:
        ba_appr = BusinessAccount(
            account_code="BA-DEMO-APPR",
            customer_id=cust_c.id,
            gstin="33AAACH7409R1Z8",
            legal_name="Kovai Grocers LLP",
            trade_name="Kovai Wholesale",
            billing_address={
                "line1": "105 Avinashi Road, Peelamedu",
                "city": "Coimbatore",
                "pincode": "641004",
                "state": "Tamil Nadu",
            },
            state_code="33",
            contact_name="Karthik Raja",
            contact_phone="+919876500303",
            status="approved",
            reviewed_by="ADMIN-001",
            reviewed_at=now - timedelta(days=1),
        )
        db.add(ba_appr)
        await db.flush()

        p0 = await db.scalar(select(Price).where(Price.sku_id == skus[0].id))
        norm0 = int(p0.price_paise) if p0 else 50000
        quote_unit = max(1000, int(norm0 * 0.85))
        q_sent = B2bQuote(
            quote_code="QT-DEMO-0001",
            business_account_id=ba_appr.id,
            status="priced",
            requested_lines=[
                {
                    "skuId": str(skus[0].id),
                    "skuCode": skus[0].sku_code,
                    "name": "Demo Bulk SKU 1",
                    "qty": 20,
                    "normalUnitPricePaise": norm0,
                }
            ],
            priced_lines=[
                {
                    "skuId": str(skus[0].id),
                    "skuCode": skus[0].sku_code,
                    "name": "Demo Bulk SKU 1",
                    "qty": 20,
                    "unitPricePaise": quote_unit,
                    "normalUnitPricePaise": norm0,
                }
            ],
            delivery_fee_paise=0,
            priced_by="OPS-001",
            priced_at=now - timedelta(hours=1),
            valid_until=now + timedelta(hours=47),
        )
        db.add(q_sent)
        await db.flush()
        db.add(
            B2bQuoteEvent(
                quote_id=q_sent.id,
                event="sent",
                actor_type="staff",
                actor_id="OPS-001",
                note="15% bulk discount applied",
            )
        )

        q_req = B2bQuote(
            quote_code="QT-DEMO-0002",
            business_account_id=ba_appr.id,
            status="requested",
            requested_lines=[
                {
                    "skuId": str(skus[1].id if len(skus) > 1 else skus[0].id),
                    "skuCode": (skus[1] if len(skus) > 1 else skus[0]).sku_code,
                    "name": "Demo Bulk SKU 2",
                    "qty": 50,
                    "normalUnitPricePaise": norm0,
                }
            ],
            customer_note="Need delivery before 10 AM",
        )
        db.add(q_req)
        await db.flush()
        db.add(
            B2bQuoteEvent(
                quote_id=q_req.id,
                event="requested",
                actor_type="customer",
                actor_id=cust_c.customer_code,
                note="Need delivery before 10 AM",
            )
        )

    await db.commit()
    return {
        "bankTransferOrders": 3,
        "dealCapOffer": "OFFER-R3A-CAP",
        "reorderSuggestions": min(3, len(skus)),
        "b2bAccounts": 2,
        "b2bQuotes": 2,
    }


async def run_seed(allow_dev: bool = False) -> dict[str, object]:
    db_name = _check_target_db(allow_dev=allow_dev)
    try:
        factory = get_session_factory()
        async with factory() as db:
            res = await seed_round3a_demo_in_session(db)
        return {"db": db_name, **res}
    finally:
        await close_connections()


if __name__ == "__main__":
    allow_dev_flag = "--allow-dev" in sys.argv
    out = asyncio.run(run_seed(allow_dev=allow_dev_flag))
    print("Round 3A demo seed complete:", out)
