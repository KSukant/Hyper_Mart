"""8 focused tests for Beauty & Personal Care: Turn Every Fake Into Real."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import pyotp
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import get_settings
from app.core.security import decrypt_secret, encrypt_secret
from app.db.session import get_redis, get_session_factory
from app.models.beauty_real import OrderItemBatch, SampleCredit
from app.models.catalogue import Price, Product, Sku
from app.models.identity import Customer, Staff
from app.models.inventory import StockBatch, StockLevel
from app.models.orders import Order, OrderItem
from app.models.shopping import Cart, CartItem
from app.services.batch4_routine_service import process_routine_low_stock_notifications
from app.services.beauty_real_service import (
    allocate_beauty_batches_for_order,
    expire_brand_documents_in_session,
    expire_sample_credits_in_session,
    issue_sample_credits_for_delivered_order,
)


async def _login_customer(
    client: AsyncClient, phone: str, *, full_name: str = "Beauty Customer"
) -> dict[str, str]:
    redis = get_redis()
    async for k in redis.scan_iter(f"*{phone}*"):
        await redis.delete(k)
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    r1 = await client.post(
        "/api/v1/auth/customer/otp/send",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone},
    )
    assert r1.status_code == 200, r1.text
    inbox = await client.get(f"/api/v1/dev/otp-inbox?phone={phone}")
    code = inbox.json()["data"]["code"]
    r2 = await client.post(
        "/api/v1/auth/customer/otp/verify",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone, "code": code},
    )
    assert r2.status_code == 200, r2.text
    csrf = client.cookies["hm_csrf"]
    await client.patch(
        "/api/v1/customer/profile",
        headers={"X-CSRF-Token": csrf},
        json={"fullName": full_name},
    )
    return {"X-CSRF-Token": csrf}


async def _login_staff(
    client: AsyncClient,
    employee_id: str | None = None,
    *,
    role_code: str | None = None,
    portal: str = "admin",
    use_pin: bool = False,
    totp_offset_sec: int = 0,
) -> dict[str, str]:
    settings = get_settings()
    sf = get_session_factory()
    async with sf() as db:
        if employee_id:
            st = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
        else:
            st = await db.scalar(
                select(Staff).where(Staff.role_code == role_code, Staff.active.is_(True)).limit(1)
            )
        assert st is not None, f"Staff {employee_id or role_code} not seeded"
        emp_id = st.employee_id
        if not st.totp_secret_enc:
            secret = pyotp.random_base32()
            st.totp_secret_enc = encrypt_secret(secret, settings.TOTP_ENCRYPTION_KEY)
            st.totp_enabled = True
            await db.commit()
        else:
            secret = decrypt_secret(st.totp_secret_enc, settings.TOTP_ENCRYPTION_KEY)

    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    redis = get_redis()
    async for k in redis.scan_iter("*totp*"):
        await redis.delete(k)
    r1 = await client.post(
        "/api/v1/auth/staff/login",
        headers={"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"},
        json={
            "employeeId": emp_id,
            "credential": settings.DEV_STAFF_PIN if use_pin else settings.DEV_STAFF_PASSWORD,
            "portal": portal,
        },
    )
    assert r1.status_code == 200, r1.text
    rdata = r1.json().get("data", {})
    if rdata.get("totpRequired") or rdata.get("requiresTotp") or rdata.get("nextStep") == "totp":
        totp_code = pyotp.TOTP(secret).at(datetime.now(UTC) + timedelta(seconds=totp_offset_sec))
        r2 = await client.post(
            "/api/v1/auth/staff/totp/verify",
            headers={"X-CSRF-Token": client.cookies["hm_csrf"], "Origin": "http://localhost:3000"},
            json={"code": totp_code},
        )
        assert r2.status_code == 200, r2.text
    return {"X-CSRF-Token": client.cookies["hm_csrf"], "Origin": "http://localhost:3000"}


async def _get_beauty_product_and_sku() -> tuple[Product, Sku]:
    sf = get_session_factory()
    async with sf() as db:
        row = (
            await db.execute(
                select(Product, Sku)
                .join(Sku, Sku.product_id == Product.id)
                .join(Price, (Price.sku_id == Sku.id) & (Price.city_code == "cbe"))
                .where(
                    Product.department == "beauty",
                    Product.active.is_(True),
                    Sku.active.is_(True),
                    ~Sku.sku_code.like("%-SMP"),
                    ~Sku.sku_code.like("%-ALT"),
                )
                .limit(1)
            )
        ).first()
        assert row is not None
        return row[0], row[1]


@pytest.mark.asyncio
async def test_1_public_beauty_product_bundle(client: AsyncClient) -> None:
    prod, _ = await _get_beauty_product_and_sku()
    res = await client.get(f"/api/v1/catalogue/products/{prod.slug}")
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert "beauty" in data
    assert "trust" in data
    assert "batchInfo" in data
    assert isinstance(data["trust"]["documents"], list)


@pytest.mark.asyncio
async def test_2_brand_documents_lifecycle_and_expiry(client: AsyncClient) -> None:
    headers = await _login_staff(client, "ADM-001")
    today = date.today()
    r_create = await client.post(
        "/api/v1/admin/brand-documents",
        headers=headers,
        json={
            "brand": "Test Beauty Brand",
            "docType": "authorisation_letter",
            "title": "Test Auth Letter",
            "fileKey": "brand-docs/test-auth.pdf",
            "validFrom": (today - timedelta(days=10)).isoformat(),
            "validUntil": (today - timedelta(days=1)).isoformat(),
        },
    )
    assert r_create.status_code in (200, 201), r_create.text
    doc_id = r_create.json()["data"]["id"]

    r_ver = await client.post(
        f"/api/v1/admin/brand-documents/{doc_id}/verify",
        headers=headers,
    )
    assert r_ver.status_code == 200, r_ver.text
    assert r_ver.json()["data"]["status"] == "verified"

    sf = get_session_factory()
    async with sf() as db:
        expired_count = await expire_brand_documents_in_session(db, today=today)
        assert expired_count >= 1


@pytest.mark.asyncio
async def test_3_batch_qc_check_updates_batch_info(client: AsyncClient) -> None:
    headers = await _login_staff(
        client, role_code="quality_checker", portal="warehouse", use_pin=True
    )
    prod, sku = await _get_beauty_product_and_sku()
    sf = get_session_factory()
    async with sf() as db:
        sl = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        assert sl is not None
        sb = await db.scalar(select(StockBatch).where(StockBatch.stock_level_id == sl.id))
        if sb is None:
            sb = StockBatch(
                stock_level_id=sl.id,
                batch_no="BEAU-QC-01",
                qty=10,
                expiry_date=date.today() + timedelta(days=365),
            )
            db.add(sb)
            await db.commit()
            await db.refresh(sb)
        batch_id = str(sb.id)

    res = await client.post(
        f"/api/v1/warehouse/batches/{batch_id}/qc-check",
        headers=headers,
        json={
            "sealOk": True,
            "packagingOk": True,
            "expiryLabelMatches": True,
            "note": "Checked at inbound",
        },
    )
    assert res.status_code in (200, 201), res.text
    p_res = await client.get(f"/api/v1/catalogue/products/{prod.slug}")
    assert p_res.status_code == 200
    assert p_res.json()["data"]["batchInfo"]["sealChecked"] is True


@pytest.mark.asyncio
async def test_4_fefo_batch_allocation_excludes_short_shelf_life(client: AsyncClient) -> None:
    _ = client
    prod, sku = await _get_beauty_product_and_sku()
    sf = get_session_factory()
    async with sf() as db:
        sl = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        assert sl is not None
        short_b = StockBatch(
            stock_level_id=sl.id,
            batch_no="SHORT-LIFE-01",
            qty=5,
            expiry_date=date.today() + timedelta(days=10),
        )
        good_b = StockBatch(
            stock_level_id=sl.id,
            batch_no="GOOD-LIFE-01",
            qty=5,
            expiry_date=date.today() + timedelta(days=300),
        )
        db.add_all([short_b, good_b])
        await db.flush()

        cust = await db.scalar(select(Customer))
        assert cust is not None
        order = Order(
            order_code=f"ORD-FEFO-{int(datetime.now(UTC).timestamp())}",
            source="real",
            customer_id=cust.id,
            customer_name=cust.full_name,
            customer_phone=cust.phone_e164 or "+919876543210",
            address_snapshot={"pincode": "641004", "area": "Peelamedu"},
            city_code="cbe",
            warehouse_code=sl.warehouse_code,
            status="confirmed",
            payment_method="cod",
            payment_status="pending",
            slot_date=date.today(),
            slot_code="s-07",
            items_total_paise=50000,
            payable_paise=50000,
            final_payable_paise=50000,
        )
        db.add(order)
        await db.flush()
        oi = OrderItem(
            order_id=order.id,
            line_code=f"{order.order_code}-L01",
            sku_id=sku.id,
            department="beauty",
            name=prod.name,
            bin_code="A1-01",
            return_policy_code="standard",
            qty_ordered=1,
            unit_price_paise=50000,
            line_total_paise=50000,
        )
        db.add(oi)
        await db.flush()

        created = await allocate_beauty_batches_for_order(
            db, order_id=order.id, warehouse_code=sl.warehouse_code
        )
        assert created >= 1
        alloc = await db.scalar(select(OrderItemBatch).where(OrderItemBatch.order_item_id == oi.id))
        assert alloc is not None
        assert alloc.stock_batch_id != short_b.id
        await db.rollback()


@pytest.mark.asyncio
async def test_5_sample_credit_issue_and_expiry(client: AsyncClient) -> None:
    headers = await _login_customer(client, "+919876500151")
    prod, full_sku = await _get_beauty_product_and_sku()
    sf = get_session_factory()
    async with sf() as db:
        sample_sku = Sku(
            product_id=prod.id,
            sku_code=f"{full_sku.sku_code}-SMP",
            sku_key=f"{full_sku.sku_key}-smp",
            variant_key="sample-mini",
            sku_name=f"{prod.name} Sample",
            barcode="8901234567891",
            attrs_json={"beautySku": {"format": "sample", "sampleOfSkuId": str(full_sku.id)}},
            active=True,
        )
        db.add(sample_sku)
        await db.flush()
        cust = await db.scalar(select(Customer).where(Customer.phone_e164 == "+919876500151"))
        assert cust is not None
        order = Order(
            order_code=f"ORD-SMP-{int(datetime.now(UTC).timestamp())}",
            source="real",
            customer_id=cust.id,
            customer_name=cust.full_name,
            customer_phone=cust.phone_e164 or "+919876500151",
            address_snapshot={"pincode": "641004", "area": "Peelamedu"},
            warehouse_code="wh-cbe-01",
            city_code="cbe",
            status="delivered",
            payment_method="cod",
            payment_status="pending",
            slot_date=date.today(),
            slot_code="s-07",
            items_total_paise=19900,
            payable_paise=19900,
            final_payable_paise=19900,
        )
        db.add(order)
        await db.flush()
        oi = OrderItem(
            order_id=order.id,
            line_code=f"{order.order_code}-L01",
            sku_id=sample_sku.id,
            department="beauty",
            name=sample_sku.sku_name,
            bin_code="A1-01",
            return_policy_code="standard",
            qty_ordered=1,
            unit_price_paise=19900,
            line_total_paise=19900,
        )
        db.add(oi)
        await db.commit()

        issued = await issue_sample_credits_for_delivered_order(db, order=order)
        assert len(issued) == 1
        await db.commit()

    r_list = await client.get("/api/v1/me/sample-credits", headers=headers)
    assert r_list.status_code == 200, r_list.text
    credits = r_list.json()["data"]["credits"]
    assert len(credits) >= 1
    assert credits[0]["status"] == "active"

    async with sf() as db:
        sc = await db.scalar(select(SampleCredit))
        if sc:
            sc.valid_until = date.today() - timedelta(days=1)
            await db.commit()
            exp = await expire_sample_credits_in_session(db, today=date.today())
            assert exp >= 1


@pytest.mark.asyncio
async def test_6_cart_sku_swap_and_preferred_slot(client: AsyncClient) -> None:
    headers = await _login_customer(client, "+919876500152")
    prod, sku1 = await _get_beauty_product_and_sku()
    sf = get_session_factory()
    async with sf() as db:
        sku2 = Sku(
            product_id=prod.id,
            sku_code=f"{sku1.sku_code}-ALT",
            sku_key=f"{sku1.sku_key}-alt",
            variant_key="alt-shade",
            sku_name=f"{prod.name} Alt",
            barcode="8901234567892",
            attrs_json={"shadeName": "Alt Shade"},
            active=True,
        )
        db.add(sku2)
        await db.flush()
        db.add(
            StockLevel(
                sku_id=sku2.id,
                warehouse_code="wh-cbe-01",
                on_hand=15,
                reserved=0,
            )
        )
        db.add(
            Price(
                sku_id=sku2.id,
                city_code="cbe",
                mrp_paise=49900,
                price_paise=39900,
                effective_from=datetime.now(UTC) - timedelta(days=1),
            )
        )
        await db.commit()

    r_add = await client.post(
        "/api/v1/cart/items",
        headers=headers,
        json={"skuCode": sku1.sku_code, "qty": 1, "pincode": "641001"},
    )
    assert r_add.status_code == 201, r_add.text

    r_swap = await client.patch(
        f"/api/v1/cart/items/{sku1.sku_code}",
        headers=headers,
        json={"newSkuCode": sku2.sku_code, "qty": 1, "pincode": "641001"},
    )
    assert r_swap.status_code == 200, r_swap.text
    lines = r_swap.json()["data"]["lines"]
    assert any(ln["skuCode"] == sku2.sku_code for ln in lines)

    r_slot = await client.patch(
        "/api/v1/cart/preferred-slot",
        headers=headers,
        json={
            "slotCode": "S1",
            "slotDate": (date.today() + timedelta(days=1)).isoformat(),
            "pincode": "641001",
        },
    )
    assert r_slot.status_code == 200, r_slot.text
    assert r_slot.json()["data"]["preferredSlot"]["slotCode"] == "S1"


@pytest.mark.asyncio
async def test_7_avoid_ingredients_profile(client: AsyncClient) -> None:
    headers = await _login_customer(client, "+919876500153")
    r_put = await client.put(
        "/api/v1/me/beauty-profile/avoid-ingredients",
        headers=headers,
        json={"ingredients": ["Fragrance", "Parabens", "fragrance"]},
    )
    assert r_put.status_code == 200, r_put.text
    assert r_put.json()["data"]["ingredients"] == ["fragrance", "parabens"]

    r_get = await client.get("/api/v1/me/beauty-profile/avoid-ingredients", headers=headers)
    assert r_get.status_code == 200, r_get.text
    assert r_get.json()["data"]["ingredients"] == ["fragrance", "parabens"]


@pytest.mark.asyncio
async def test_8_routine_items_db_conflicts_and_auto_add(client: AsyncClient) -> None:
    staff_headers = await _login_staff(client, "ADM-001", totp_offset_sec=30)
    r_conf = await client.post(
        "/api/v1/admin/beauty/conflicts",
        headers=staff_headers,
        json={
            "activeA": "niacinamide",
            "activeB": "retinol",
            "severity": "caution",
            "note": "Test conflict rule",
            "source": "general_guidance",
        },
    )
    assert r_conf.status_code == 201, r_conf.text

    cust_headers = await _login_customer(client, "+919876500154")
    prod, _ = await _get_beauty_product_and_sku()
    r_item = await client.post(
        "/api/v1/me/routine/items",
        headers=cust_headers,
        json={
            "productSlug": prod.slug,
            "period": "AM",
            "remind": True,
            "autoAddToCart": True,
        },
    )
    assert r_item.status_code == 201, r_item.text
    data = r_item.json()["data"]
    assert len(data["amSteps"]) >= 1

    # Simulate low days remaining and run job
    step = dict(data["amSteps"][0])
    step["openedAt"] = (datetime.now(UTC) - timedelta(days=step["estDays"] - 1)).isoformat()
    r_upd = await client.put(
        "/api/v1/me/routine",
        headers=cust_headers,
        json={"amSteps": [step], "pmSteps": [], "autoOrder": True},
    )
    assert r_upd.status_code == 200, r_upd.text

    sf = get_session_factory()
    async with sf() as db:
        sent = await process_routine_low_stock_notifications(db)
        assert sent >= 1
        cust = await db.scalar(select(Customer).where(Customer.phone_e164 == "+919876500154"))
        assert cust is not None
        cart = await db.scalar(select(Cart).where(Cart.customer_id == cust.id))
        assert cart is not None
        items = (await db.scalars(select(CartItem).where(CartItem.cart_id == cart.id))).all()
        assert len(items) >= 1
