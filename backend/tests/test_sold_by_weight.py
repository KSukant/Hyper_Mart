from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import get_settings
from app.db.session import get_redis, get_session_factory
from app.models.catalogue import Offer, Price, Product, Sku
from app.models.identity import Customer, Staff
from app.models.inventory import StockLevel
from app.models.locations import DeliverySlot
from app.models.orders import Order, OrderItem
from app.models.shopping import Cart, CartItem
from app.services.customer_auth import read_dev_otp_inbox
from app.services.fulfilment_service import (
    assign_pack_task,
    assign_pick_task,
    complete_pack_task,
    complete_pick_task,
    create_package_for_task,
    record_pick_weight,
    scan_pick_item,
    start_pack_task,
    start_pick_task,
)
from app.services.operations_service import release_order_to_warehouse


@pytest.fixture
async def _tomato_price_40() -> Any:
    factory = get_session_factory()
    orig_price: int | None = None
    orig_mrp: int | None = None
    orig_offers: list[tuple[Any, bool]] = []
    async with factory() as db:
        sku = await db.scalar(select(Sku).where(Sku.sku_code == "HM-PFOOD001-DEF"))
        assert sku is not None and sku.sold_by_weight is True
        prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
        assert prod is not None
        price_row = await db.scalar(select(Price).where(Price.sku_id == sku.id))
        assert price_row is not None
        orig_price = price_row.price_paise
        orig_mrp = price_row.mrp_paise
        price_row.price_paise = 4000
        price_row.mrp_paise = 5000
        for off in (
            await db.scalars(select(Offer).where(Offer.product_code == prod.product_code))
        ).all():
            orig_offers.append((off.id, off.active))
            off.active = False
        await db.commit()
    try:
        yield
    finally:
        async with factory() as db:
            sku_r = await db.scalar(select(Sku).where(Sku.sku_code == "HM-PFOOD001-DEF"))
            if sku_r is not None:
                pr_r = await db.scalar(select(Price).where(Price.sku_id == sku_r.id))
                if pr_r is not None and orig_price is not None and orig_mrp is not None:
                    pr_r.price_paise = orig_price
                    pr_r.mrp_paise = orig_mrp
            for oid, was_active in orig_offers:
                off_r = await db.scalar(select(Offer).where(Offer.id == oid))
                if off_r is not None:
                    off_r.active = was_active
            await db.commit()


@pytest.mark.asyncio
async def test_sold_by_weight_quote_cart_reserve_pick_and_credit(
    client: AsyncClient,
    _tomato_price_40: None,
) -> None:
    await client.get("/api/v1/auth/csrf")
    headers = {"X-CSRF-Token": client.cookies.get("hm_csrf", ""), "Origin": "http://localhost:3000"}

    # 1. Sign in a fresh customer
    phone = f"96{int(time.time() * 10) % 100000000:08d}"
    assert (
        await client.post("/api/v1/auth/customer/otp/send", headers=headers, json={"phone": phone})
    ).status_code == 200
    inbox = await read_dev_otp_inbox(get_redis(), get_settings(), raw_phone=phone)
    ver_r = await client.post(
        "/api/v1/auth/customer/otp/verify",
        headers=headers,
        json={"phone": phone, "code": inbox["code"]},
    )
    assert ver_r.status_code == 200
    headers = {"X-CSRF-Token": client.cookies.get("hm_csrf", ""), "Origin": "http://localhost:3000"}
    assert (
        await client.patch(
            "/api/v1/customer/profile",
            headers=headers,
            json={"fullName": "Weight Test Shopper", "acceptTerms": True},
        )
    ).status_code == 200

    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(select(Sku).where(Sku.sku_code == "HM-PFOOD001-DEF"))
        assert sku is not None and sku.sold_by_weight is True

        st = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == sku.id, StockLevel.warehouse_code == "wh-cbe-01"
            )
        )
        assert st is not None
        reserved_before = st.reserved

        slot = await db.scalar(select(DeliverySlot).where(DeliverySlot.active.is_(True)).limit(1))
        assert slot is not None
        slot_code = slot.slot_code
        cust = await db.scalar(select(Customer).where(Customer.phone_e164 == f"+91{phone}"))
        assert cust is not None
        cust_id = cust.id

    # 2. Quote 1.5 kg tomatoes at ₹40/kg = ₹60 (6000 paise)
    q_r = await client.post(
        "/api/v1/pricing/quote",
        headers=headers,
        json={
            "lines": [{"skuCode": "HM-PFOOD001-DEF", "qty": 1, "weightGrams": 1500, "grade": "A"}],
            "pincode": "641004",
        },
    )
    assert q_r.status_code == 200, q_r.text
    q_line = q_r.json()["data"]["lines"][0]
    assert q_line["soldByWeight"] is True
    assert q_line["weightGrams"] == 1500
    assert q_line["unitFinalPricePaise"] == 4000
    assert q_line["lineTotalPaise"] == 6000

    # Invalid step (300 g) is rejected
    bad_r = await client.post(
        "/api/v1/cart/items",
        headers=headers,
        json={"skuCode": "HM-PFOOD001-DEF", "qty": 1, "weightGrams": 300, "pincode": "641004"},
    )
    assert bad_r.status_code == 422

    # 3. Add 1500 g to cart (plus a second item to clear ₹99 min order)
    cart_r = await client.post(
        "/api/v1/cart/items",
        headers=headers,
        json={"skuCode": "HM-PFOOD001-DEF", "qty": 1, "weightGrams": 1500, "pincode": "641004"},
    )
    assert cart_r.status_code == 201, cart_r.text
    cart_line = cart_r.json()["data"]["lines"][0]
    assert cart_line["weightGrams"] == 1500
    assert cart_line["lineTotalPaise"] == 6000

    async with factory() as db:
        cart = await db.scalar(select(Cart).where(Cart.customer_id == cust_id))
        assert cart is not None
        ci = await db.scalar(select(CartItem).where(CartItem.cart_id == cart.id))
        assert ci is not None
        assert ci.weight_grams == 1500
        assert ci.qty == 1

    # Add 1 kg bananas so total >= ₹99 minimum order
    await client.post(
        "/api/v1/cart/items",
        headers=headers,
        json={"skuCode": "HM-PFOOD002-DEF", "qty": 1, "weightGrams": 1000, "pincode": "641004"},
    )
    addr_r = await client.post(
        "/api/v1/customer/addresses",
        headers=headers,
        json={
            "label": "Home",
            "recipientName": "Weight Test Shopper",
            "phone": phone,
            "line1": "12 Race Course Rd",
            "area": "Race Course",
            "city": "Coimbatore",
            "state": "Tamil Nadu",
            "pincode": "641004",
            "isDefault": True,
        },
    )
    assert addr_r.status_code == 201, addr_r.text
    addr_code = addr_r.json()["data"]["addressCode"]

    # 4. Checkout (COD) -> reserves 1500 g in stock_levels
    ist = timezone(timedelta(hours=5, minutes=30))
    slot_date = (datetime.now(ist) + timedelta(days=1)).date().isoformat()
    co_r = await client.post(
        "/api/v1/checkout",
        headers={**headers, "Idempotency-Key": f"idem-wt-{int(time.time() * 1000)}"},
        json={
            "addressCode": addr_code,
            "slotDate": slot_date,
            "slotCode": slot_code,
            "paymentMethod": "cod",
        },
    )
    assert co_r.status_code == 201, co_r.text
    order_code = co_r.json()["data"]["orderCode"]

    async with factory() as db:
        sku = await db.scalar(select(Sku).where(Sku.sku_code == "HM-PFOOD001-DEF"))
        assert sku is not None
        st = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == sku.id, StockLevel.warehouse_code == "wh-cbe-01"
            )
        )
        assert st is not None
        assert st.reserved == reserved_before + 1500

        order = await db.scalar(select(Order).where(Order.order_code == order_code))
        assert order is not None
        oi_tom = await db.scalar(
            select(OrderItem).where(OrderItem.order_id == order.id, OrderItem.sku_id == sku.id)
        )
        assert oi_tom is not None
        assert oi_tom.estimated_weight_grams == 1500
        assert oi_tom.line_total_paise == 6000

        # 5. Release -> Pick -> weigh 1380 g (within ±10% of 1500 g) -> Pack -> verify credit ₹5
        ops = await db.scalar(select(Staff).where(Staff.employee_id == "OPS-301"))
        wh_mgr = await db.scalar(select(Staff).where(Staff.employee_id == "WH-401"))
        picker = await db.scalar(select(Staff).where(Staff.employee_id == "WH-411"))
        packer = await db.scalar(select(Staff).where(Staff.employee_id == "WH-421"))
        assert ops and wh_mgr and picker and packer

        rel = await release_order_to_warehouse(
            db,
            order_code=order_code,
            warehouse_code="wh-cbe-01",
            note="Weight test release",
            actor_id=ops.employee_id,
            actor_role=ops.role_code,
        )
        pick_code = str(rel["pickingTaskCode"])
        await assign_pick_task(
            db,
            task_code=pick_code,
            picker_employee_id=picker.employee_id,
            scoped_warehouse=None,
            actor_id=wh_mgr.employee_id,
            actor_role=wh_mgr.role_code,
        )
        await start_pick_task(db, task_code=pick_code, picker_id=picker.employee_id)
        await scan_pick_item(
            db, task_code=pick_code, picker_id=picker.employee_id, code=sku.barcode, qty=1
        )
        await record_pick_weight(
            db,
            task_code=pick_code,
            picker_id=picker.employee_id,
            line_code=oi_tom.line_code,
            actual_weight_grams=1380,
        )
        sku_ban = await db.scalar(select(Sku).where(Sku.sku_code == "HM-PFOOD002-DEF"))
        assert sku_ban is not None
        await scan_pick_item(
            db, task_code=pick_code, picker_id=picker.employee_id, code=sku_ban.barcode, qty=1
        )
        await record_pick_weight(
            db,
            task_code=pick_code,
            picker_id=picker.employee_id,
            line_code=(
                await db.scalar(
                    select(OrderItem.line_code).where(
                        OrderItem.order_id == order.id, OrderItem.sku_id == sku_ban.id
                    )
                )
            )
            or "",
            actual_weight_grams=1000,
        )
        cp = await complete_pick_task(db, task_code=pick_code, picker_id=picker.employee_id)
        pack_code = str(cp["packingTaskCode"])
        await assign_pack_task(
            db,
            task_code=pack_code,
            packer_employee_id=packer.employee_id,
            scoped_warehouse=None,
            actor_id=wh_mgr.employee_id,
            actor_role=wh_mgr.role_code,
        )
        await start_pack_task(db, task_code=pack_code, packer_id=packer.employee_id)
        all_items = list(
            (await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all()
        )
        await create_package_for_task(
            db,
            task_code=pack_code,
            packer_id=packer.employee_id,
            packaging_type="Box S",
            weight_kg=2.38,
            items=[{"lineCode": x.line_code, "qty": 1} for x in all_items],
        )
        await complete_pack_task(db, task_code=pack_code, packer_id=packer.employee_id)
        await db.refresh(order)
        # 6000 * 1380 / 1500 = 5520 -> rounded to whole rupees = 5500 -> credit = 500 paise (₹5)
        assert order.credit_paise == 500
        assert order.final_payable_paise == order.payable_paise - 500
