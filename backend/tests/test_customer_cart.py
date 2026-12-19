from __future__ import annotations

from uuid import UUID

from httpx import AsyncClient
from sqlalchemy import delete, select

from app.auth.sessions import CUSTOMER_COOKIE_NAME, create_session
from app.core.config import get_settings
from app.db.session import close_connections, get_redis, get_session_factory
from app.models.catalogue import Product, Sku
from app.models.identity import Customer, CustomerAddress, Session
from app.models.inventory import StockLevel, StockReservation
from app.models.shopping import Cart, CartItem, Wishlist


async def _customer_cookie(customer_code: str) -> tuple[str, UUID]:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()
    async with factory() as db:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == customer_code))
        assert cust is not None
        raw_sid, _sess = await create_session(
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
        return raw_sid, cust.id


async def _csrf_headers(client: AsyncClient, sid: str) -> dict[str, str]:
    client.cookies.set(CUSTOMER_COOKIE_NAME, sid)
    csrf_res = await client.get("/api/v1/auth/csrf")
    assert csrf_res.status_code == 200
    token = client.cookies.get("hm_csrf") or csrf_res.cookies.get("hm_csrf") or ""
    assert token
    return {"X-CSRF-Token": token}


async def test_customer_addresses_crud_and_own_records_isolation(client: AsyncClient) -> None:
    cust1_id: UUID | None = None
    try:
        sid1, cust1_id = await _customer_cookie("cu-001")
        sid2, _cust2_id = await _customer_cookie("cu-002")

        headers1 = await _csrf_headers(client, sid1)
        # Create address
        create_res = await client.post(
            "/api/v1/customer/addresses",
            headers=headers1,
            json={
                "label": "Work",
                "recipientName": "Priya Test",
                "phone": "9876543210",
                "line1": "42 Avinashi Road",
                "area": "Peelamedu",
                "city": "Coimbatore",
                "state": "Tamil Nadu",
                "pincode": "641004",
                "isDefault": False,
            },
        )
        assert create_res.status_code == 201
        created = create_res.json()["data"]
        addr_id = created["id"]
        assert created["serviceable"] is True
        assert created["codEligible"] is True

        # List addresses
        list_res = await client.get("/api/v1/customer/addresses")
        assert list_res.status_code == 200
        assert any(a["id"] == addr_id for a in list_res.json()["data"]["addresses"])

        # Update address
        upd_res = await client.patch(
            f"/api/v1/customer/addresses/{addr_id}",
            headers=headers1,
            json={"label": "Other"},
        )
        assert upd_res.status_code == 200
        assert upd_res.json()["data"]["label"] == "Other"

        # Set default
        def_res = await client.post(
            f"/api/v1/customer/addresses/{addr_id}/default",
            headers=headers1,
        )
        assert def_res.status_code == 200
        assert def_res.json()["data"]["isDefault"] is True

        # Customer 2 cannot read/update/delete Customer 1's address -> 404
        headers2 = await _csrf_headers(client, sid2)
        other_upd = await client.patch(
            f"/api/v1/customer/addresses/{addr_id}",
            headers=headers2,
            json={"label": "Work"},
        )
        assert other_upd.status_code == 404
        other_del = await client.delete(
            f"/api/v1/customer/addresses/{addr_id}",
            headers=headers2,
        )
        assert other_del.status_code == 404

        # Delete as owner
        headers1 = await _csrf_headers(client, sid1)
        del_res = await client.delete(f"/api/v1/customer/addresses/{addr_id}", headers=headers1)
        assert del_res.status_code == 200
    finally:
        factory = get_session_factory()
        async with factory() as db:
            await db.execute(
                delete(CustomerAddress).where(
                    CustomerAddress.customer_id == cust1_id,
                    CustomerAddress.recipient_name == "Priya Test",
                )
            )
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


async def test_customer_wishlist_and_cart_flags_no_reservation(client: AsyncClient) -> None:
    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(
            select(Sku).where(Sku.active.is_(True), Sku.sold_by_weight.is_(False)).limit(1)
        )
        assert sku is not None
        prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
        assert prod is not None
        sl = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        assert sl is not None
        orig_on_hand = sl.on_hand
        orig_reserved = sl.reserved

    cust_id: UUID | None = None
    try:
        sid, cust_id = await _customer_cookie("cu-001")
        headers = await _csrf_headers(client, sid)

        # Wishlist add / list / remove
        w_add = await client.post(
            f"/api/v1/customer/wishlist/{prod.product_code}",
            headers=headers,
        )
        assert w_add.status_code == 201
        w_list = await client.get("/api/v1/customer/wishlist")
        assert w_list.status_code == 200
        assert any(it["productCode"] == prod.product_code for it in w_list.json()["data"]["items"])
        w_del = await client.delete(
            f"/api/v1/customer/wishlist/{prod.product_code}", headers=headers
        )
        assert w_del.status_code == 200

        # Add item to cart
        c_add = await client.post(
            "/api/v1/cart/items",
            headers=headers,
            json={"skuCode": sku.sku_code, "qty": 1, "pincode": "641004"},
        )
        assert c_add.status_code == 201
        cart_data = c_add.json()["data"]
        assert len(cart_data["lines"]) == 1
        assert cart_data["summary"]["totalPaise"] > 0
        assert cart_data["lines"][0]["flags"]["notServiceable"] is False

        # Verify adding to cart does NOT reserve stock
        async with factory() as db:
            sl_after = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
            assert sl_after is not None
            assert sl_after.reserved == orig_reserved
            assert sl_after.on_hand == orig_on_hand
            res_cnt = (
                (
                    await db.execute(
                        select(StockReservation).where(StockReservation.sku_id == sku.id)
                    )
                )
                .scalars()
                .all()
            )
            assert len(res_cnt) == 0

        # Simulate price change by modifying added_unit_price_paise
        async with factory() as db:
            cart = await db.scalar(select(Cart).where(Cart.customer_id == cust_id))
            assert cart is not None
            ci = await db.scalar(select(CartItem).where(CartItem.cart_id == cart.id))
            assert ci is not None
            ci.added_unit_price_paise = (ci.added_unit_price_paise or 100) + 500
            await db.commit()

        c_get = await client.get("/api/v1/cart?pincode=641004")
        assert c_get.status_code == 200
        assert c_get.json()["data"]["lines"][0]["flags"]["priceChanged"] is True

        # Unserviceable pincode flag
        c_unserv = await client.get("/api/v1/cart?pincode=999999")
        assert c_unserv.status_code == 200
        assert c_unserv.json()["data"]["serviceable"] is False
        assert c_unserv.json()["data"]["lines"][0]["flags"]["notServiceable"] is True

        # Guest merge
        c_merge = await client.post(
            "/api/v1/cart/merge",
            headers=headers,
            json={"lines": [{"skuCode": sku.sku_code, "qty": 1}], "pincode": "641004"},
        )
        assert c_merge.status_code == 200
        assert c_merge.json()["data"]["cart"]["lines"][0]["qty"] == 2

        # Clear cart
        c_clr = await client.delete("/api/v1/cart", headers=headers)
        assert c_clr.status_code == 200
        assert c_clr.json()["data"]["cleared"] is True
        c_empty = await client.get("/api/v1/cart?pincode=641004")
        assert c_empty.status_code == 200
        assert c_empty.json()["data"]["lines"] == []
    finally:
        async with factory() as db:
            cart = await db.scalar(select(Cart).where(Cart.customer_id == cust_id))
            if cart:
                await db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
            await db.execute(delete(Wishlist).where(Wishlist.customer_id == cust_id))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()
