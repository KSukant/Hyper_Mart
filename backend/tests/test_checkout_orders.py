from __future__ import annotations

import asyncio
import re
from datetime import UTC, datetime, timedelta
from uuid import UUID

from httpx import AsyncClient
from sqlalchemy import delete, select

from app.auth.sessions import CUSTOMER_COOKIE_NAME, STAFF_COOKIE_NAME, create_session
from app.core.config import get_settings
from app.db.session import close_connections, get_redis, get_session_factory
from app.models.catalogue import Product, Sku
from app.models.idempotency import IdempotencyKey
from app.models.identity import Customer, CustomerAddress, Session, Staff
from app.models.inventory import StockLevel, StockReservation
from app.models.locations import DeliverySlot, Pincode
from app.models.orders import Order
from app.models.shopping import CartItem


async def _cust_headers(client: AsyncClient, customer_code: str) -> tuple[dict[str, str], UUID]:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()
    async with factory() as db:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == customer_code))
        assert cust is not None
        raw_sid, _ = await create_session(
            db,
            redis,
            subject_type="customer",
            subject_id=cust.id,
            role_code=None,
            tier=None,
            totp_verified=False,
            ip_address="127.0.0.1",
            user_agent="pytest-5b",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(STAFF_COOKIE_NAME)
    client.cookies.set(CUSTOMER_COOKIE_NAME, raw_sid)
    csrf_res = await client.get("/api/v1/auth/csrf")
    token = client.cookies.get("hm_csrf") or csrf_res.cookies.get("hm_csrf") or ""
    assert token
    return {"X-CSRF-Token": token}, cust.id


async def _staff_headers(client: AsyncClient, employee_id: str) -> dict[str, str]:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()
    async with factory() as db:
        st = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
        assert st is not None
        raw_sid, _ = await create_session(
            db,
            redis,
            subject_type="staff",
            subject_id=st.id,
            role_code=st.role_code,
            tier=1 if st.role_code == "super_admin" else 2,
            totp_verified=True,
            ip_address="127.0.0.1",
            user_agent="pytest-5b",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(CUSTOMER_COOKIE_NAME)
    client.cookies.set(STAFF_COOKIE_NAME, raw_sid)
    csrf_res = await client.get("/api/v1/auth/csrf")
    token = client.cookies.get("hm_csrf") or csrf_res.cookies.get("hm_csrf") or ""
    assert token
    return {"X-CSRF-Token": token}


async def _pick_cod_sku_and_slot() -> tuple[str, str, str]:
    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(
                Sku.active.is_(True),
                Sku.sold_by_weight.is_(False),
                Product.active.is_(True),
                Product.cod_allowed.is_(True),
            )
            .limit(1)
        )
        assert sku is not None
        slot = await db.scalar(select(DeliverySlot).where(DeliverySlot.active.is_(True)).limit(1))
        assert slot is not None
        tomorrow = (datetime.now(UTC) + timedelta(days=2)).date().isoformat()
        return sku.sku_code, tomorrow, slot.slot_code


async def test_checkout_cod_idempotency_price_changed_and_csrf(client: AsyncClient) -> None:
    sku_code, slot_date, slot_code = await _pick_cod_sku_and_slot()
    factory = get_session_factory()
    created_orders: list[str] = []

    try:
        headers, cust_id = await _cust_headers(client, "cu-001")

        # Ensure customer has a default serviceable COD address (641004)
        async with factory() as db:
            addr = await db.scalar(
                select(CustomerAddress).where(
                    CustomerAddress.customer_id == cust_id,
                    CustomerAddress.pincode == "641004",
                )
            )
            if addr is None:
                addr = CustomerAddress(
                    customer_id=cust_id,
                    address_code="ADDR-TEST-641004",
                    label="Home",
                    recipient_name="Test Buyer",
                    phone_e164="+919876543210",
                    line1="10 Race Course Road",
                    area="Race Course",
                    city="Coimbatore",
                    state="Tamil Nadu",
                    pincode="641004",
                    is_default=True,
                )
                db.add(addr)
                await db.commit()
            addr_id = str(addr.id)

        # Add item to cart
        add_res = await client.post(
            "/api/v1/cart/items",
            headers=headers,
            json={"skuCode": sku_code, "qty": 1, "pincode": "641004"},
        )
        assert add_res.status_code == 201
        payable = add_res.json()["data"]["summary"]["totalPaise"]

        # 1. Missing CSRF header -> 403
        no_csrf = await client.post(
            "/api/v1/checkout",
            headers={"Idempotency-Key": "idem-csrf-1"},
            json={
                "addressId": addr_id,
                "slotDate": slot_date,
                "slotCode": slot_code,
                "paymentMethod": "cod",
            },
        )
        assert no_csrf.status_code == 403

        # 2. Mismatched expectedTotalPaise -> 409 PRICE_CHANGED
        price_chg = await client.post(
            "/api/v1/checkout",
            headers={**headers, "Idempotency-Key": "idem-price-1"},
            json={
                "addressId": addr_id,
                "slotDate": slot_date,
                "slotCode": slot_code,
                "paymentMethod": "cod",
                "expectedTotalPaise": payable + 99900,
            },
        )
        assert price_chg.status_code == 409
        assert price_chg.json()["error"]["code"] == "PRICE_CHANGED"

        # 3. Successful COD checkout
        idem_key = f"idem-cod-{datetime.now(UTC).timestamp()}"
        co_res = await client.post(
            "/api/v1/checkout",
            headers={**headers, "Idempotency-Key": idem_key},
            json={
                "addressId": addr_id,
                "slotDate": slot_date,
                "slotCode": slot_code,
                "paymentMethod": "cod",
            },
        )
        assert co_res.status_code == 201
        order_data = co_res.json()["data"]
        order_code = order_data["orderCode"]
        created_orders.append(order_code)
        assert re.match(r"^HM-\d{6}-\d{4}$", order_code)
        assert order_data["status"] == "confirmed"
        assert order_data["paymentStatus"] == "pending"

        # Cart cleared
        cart_after = await client.get("/api/v1/cart")
        assert cart_after.json()["data"]["lines"] == []

        # 4. Idempotency replay with same key + same body -> same 201 orderCode
        replay_res = await client.post(
            "/api/v1/checkout",
            headers={**headers, "Idempotency-Key": idem_key},
            json={
                "addressId": addr_id,
                "slotDate": slot_date,
                "slotCode": slot_code,
                "paymentMethod": "cod",
            },
        )
        assert replay_res.status_code == 201
        assert replay_res.json()["data"]["orderCode"] == order_code

        # 5. Idempotency conflict with same key + different body -> 409 IDEMPOTENCY_CONFLICT
        conflict_res = await client.post(
            "/api/v1/checkout",
            headers={**headers, "Idempotency-Key": idem_key},
            json={
                "addressId": addr_id,
                "slotDate": slot_date,
                "slotCode": slot_code,
                "paymentMethod": "upi",
            },
        )
        assert conflict_res.status_code == 409
        assert conflict_res.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"

        # 6. Customer orders list & detail
        list_res = await client.get("/api/v1/orders")
        assert list_res.status_code == 200
        assert any(o["orderCode"] == order_code for o in list_res.json()["data"]["items"])

        det_res = await client.get(f"/api/v1/orders/{order_code}")
        assert det_res.status_code == 200
        assert det_res.json()["data"]["canCancel"] is True
        assert "IST" in det_res.json()["data"]["placedAtIst"]

        # 7. Other customer cannot view -> 404
        headers2, _cust2_id = await _cust_headers(client, "cu-002")
        other_det = await client.get(f"/api/v1/orders/{order_code}")
        assert other_det.status_code == 404

        # 8. Staff masked order read
        staff_headers = await _staff_headers(client, "ADM-001")
        assert staff_headers
        staff_det = await client.get(f"/api/v1/orders/staff/{order_code}")
        assert staff_det.status_code == 200
        assert staff_det.json()["data"]["customer"]["masked"] is True
        assert staff_det.json()["data"]["address"]["masked"] is True

        # 9. Customer early cancel releases stock & slot
        headers, _ = await _cust_headers(client, "cu-001")
        can_res = await client.post(
            f"/api/v1/orders/{order_code}/cancel",
            headers=headers,
            json={"reason": "Ordered wrong item"},
        )
        assert can_res.status_code == 200
        assert can_res.json()["data"]["status"] == "cancelled"

        # 10. Verify cancellation rejected when order is already released
        async with factory() as db:
            ord_row = await db.scalar(select(Order).where(Order.order_code == order_code))
            assert ord_row is not None
            ord_row.status = "released"
            await db.commit()
        can_again = await client.post(
            f"/api/v1/orders/{order_code}/cancel",
            headers=headers,
            json={"reason": "Too late"},
        )
        assert can_again.status_code == 409
        assert can_again.json()["error"]["code"] == "CANCEL_NOT_ALLOWED"
    finally:
        async with factory() as db:
            for oc in created_orders:
                await db.execute(delete(StockReservation).where(StockReservation.order_code == oc))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


async def test_parallel_last_unit_checkout_race(client: AsyncClient) -> None:
    sku_code, slot_date, slot_code = await _pick_cod_sku_and_slot()
    factory = get_session_factory()
    orig_on_hand = 0
    orig_reserved = 0
    sku_id: UUID | None = None

    async with factory() as db:
        sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
        assert sku is not None
        sku_id = sku.id
        sl = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        assert sl is not None
        orig_on_hand = sl.on_hand
        orig_reserved = sl.reserved
        sl.on_hand = sl.reserved + sl.picked + sl.packed + sl.damaged + 1
        await db.commit()

    try:
        # Prepare two customers with 1 unit each in cart
        h1, c1 = await _cust_headers(client, "cu-001")
        await client.post(
            "/api/v1/cart/items",
            headers=h1,
            json={"skuCode": sku_code, "qty": 1, "pincode": "641004"},
        )
        h2, c2 = await _cust_headers(client, "cu-002")
        await client.post(
            "/api/v1/cart/items",
            headers=h2,
            json={"skuCode": sku_code, "qty": 1, "pincode": "641004"},
        )

        # Ensure cu-001 and cu-002 each have a 641004 address
        addr_ids: dict[str, str] = {}
        async with factory() as db:
            for cid, cust_code, addr_code in [
                (c1, "cu-001", "ADDR-RACE-1"),
                (c2, "cu-002", "ADDR-RACE-2"),
            ]:
                a = await db.scalar(
                    select(CustomerAddress).where(
                        CustomerAddress.customer_id == cid,
                        CustomerAddress.pincode == "641004",
                    )
                )
                if a is None:
                    a = CustomerAddress(
                        customer_id=cid,
                        address_code=addr_code,
                        label="Home",
                        recipient_name="Race User",
                        phone_e164="+919876543210",
                        line1="1 Race Street",
                        area="Peelamedu",
                        city="Coimbatore",
                        state="Tamil Nadu",
                        pincode="641004",
                        is_default=False,
                    )
                    db.add(a)
                    await db.flush()
                addr_ids[cust_code] = str(a.id)
            await db.commit()

        async def _run_checkout(cust_code: str, key: str) -> int:
            async with AsyncClient(
                transport=client._transport,
                base_url=str(client.base_url),
            ) as c:
                hdrs, _ = await _cust_headers(c, cust_code)
                res = await c.post(
                    "/api/v1/checkout",
                    headers={**hdrs, "Idempotency-Key": key},
                    json={
                        "addressId": addr_ids[cust_code],
                        "slotDate": slot_date,
                        "slotCode": slot_code,
                        "paymentMethod": "upi",
                    },
                )
                return res.status_code

        s1, s2 = await asyncio.gather(
            _run_checkout("cu-001", f"race-1-{datetime.now(UTC).timestamp()}"),
            _run_checkout("cu-002", f"race-2-{datetime.now(UTC).timestamp()}"),
        )
        assert sorted([s1, s2]) == [201, 409]
    finally:
        async with factory() as db:
            if sku_id is not None:
                sl = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku_id))
                if sl is not None:
                    sl.reserved = orig_reserved
                    await db.flush()
                    sl.on_hand = orig_on_hand
            await db.execute(delete(StockReservation))
            for ord_row in (
                await db.execute(
                    select(Order).where(
                        Order.status == "placed",
                        Order.payment_status == "initiated",
                        Order.source == "real",
                    )
                )
            ).scalars():
                ord_row.status = "cancelled"
                ord_row.payment_status = "failed"
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


async def test_cod_blocked_pincode_returns_422(client: AsyncClient) -> None:
    sku_code, slot_date, slot_code = await _pick_cod_sku_and_slot()
    factory = get_session_factory()
    non_cod_pin: str | None = None
    addr_id: str | None = None

    async with factory() as db:
        pin = await db.scalar(
            select(Pincode).where(Pincode.serviceable.is_(True), Pincode.cod_eligible.is_(False))
        )
        if pin is not None:
            non_cod_pin = pin.pincode

    if non_cod_pin is None:
        return

    try:
        headers, cust_id = await _cust_headers(client, "cu-001")
        async with factory() as db:
            addr = CustomerAddress(
                customer_id=cust_id,
                address_code=f"ADDR-NOCOD-{datetime.now(UTC).timestamp()}",
                label="Other",
                recipient_name="NoCOD Buyer",
                phone_e164="+919876543210",
                line1="99 Outer Road",
                area="Outskirt",
                city="Coimbatore",
                state="Tamil Nadu",
                pincode=non_cod_pin,
                is_default=False,
            )
            db.add(addr)
            await db.commit()
            addr_id = str(addr.id)

        await client.post(
            "/api/v1/cart/items",
            headers=headers,
            json={"skuCode": sku_code, "qty": 1, "pincode": non_cod_pin},
        )
        res = await client.post(
            "/api/v1/checkout",
            headers={**headers, "Idempotency-Key": f"nocod-{datetime.now(UTC).timestamp()}"},
            json={
                "addressId": addr_id,
                "slotDate": slot_date,
                "slotCode": slot_code,
                "paymentMethod": "cod",
            },
        )
        assert res.status_code == 422
        assert res.json()["error"]["code"] == "COD_NOT_AVAILABLE"
    finally:
        async with factory() as db:
            if addr_id is not None:
                await db.execute(delete(CustomerAddress).where(CustomerAddress.id == UUID(addr_id)))
            await db.execute(delete(StockReservation))
            for ord_row in (
                await db.execute(
                    select(Order).where(
                        Order.status == "placed",
                        Order.payment_status == "initiated",
                        Order.source == "real",
                    )
                )
            ).scalars():
                ord_row.status = "cancelled"
                ord_row.payment_status = "failed"
            await db.execute(delete(CartItem))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()
