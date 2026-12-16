from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from httpx import AsyncClient
from sqlalchemy import delete, select

from app.auth.sessions import CUSTOMER_COOKIE_NAME, create_session
from app.core.config import get_settings
from app.db.session import close_connections, get_redis, get_session_factory
from app.jobs.worker import expire_unpaid_reservations_in_session
from app.models.catalogue import Product, Sku
from app.models.idempotency import IdempotencyKey
from app.models.identity import Customer, CustomerAddress, Session
from app.models.inventory import StockLevel, StockReservation
from app.models.locations import DeliverySlot
from app.models.orders import Order
from app.models.payments import Payment
from app.models.shopping import CartItem


async def test_reservation_expiry_job_cancels_expired_online_orders_idempotently(
    client: AsyncClient,
) -> None:
    factory = get_session_factory()
    settings = get_settings()
    redis = get_redis()
    order_code: str | None = None
    sku_id: UUID | None = None
    orig_reserved = 0

    async with factory() as db:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == "cu-001"))
        assert cust is not None
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Sku.active.is_(True), Product.active.is_(True))
            .limit(1)
        )
        assert sku is not None
        sku_id = sku.id
        sl = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        assert sl is not None
        orig_reserved = sl.reserved

        slot = await db.scalar(select(DeliverySlot).where(DeliverySlot.active.is_(True)).limit(1))
        assert slot is not None
        addr = await db.scalar(
            select(CustomerAddress).where(
                CustomerAddress.customer_id == cust.id,
                CustomerAddress.pincode == "641004",
            )
        )
        if addr is None:
            addr = CustomerAddress(
                customer_id=cust.id,
                address_code="ADDR-EXP-641004",
                label="Home",
                recipient_name="Expiry Tester",
                phone_e164="+919876543210",
                line1="12 DB Road",
                area="RS Puram",
                city="Coimbatore",
                state="Tamil Nadu",
                pincode="641004",
                is_default=True,
            )
            db.add(addr)
            await db.flush()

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
        slot_code = slot.slot_code
        sku_code = sku.sku_code
        addr_id = str(addr.id)

    try:
        client.cookies.set(CUSTOMER_COOKIE_NAME, raw_sid)
        csrf_res = await client.get("/api/v1/auth/csrf")
        token = client.cookies.get("hm_csrf") or csrf_res.cookies.get("hm_csrf") or ""
        assert token
        headers = {"X-CSRF-Token": token}

        await client.post(
            "/api/v1/cart/items",
            headers=headers,
            json={"skuCode": sku_code, "qty": 1, "pincode": "641004"},
        )
        slot_date = (datetime.now(UTC) + timedelta(days=2)).date().isoformat()
        co_res = await client.post(
            "/api/v1/checkout",
            headers={**headers, "Idempotency-Key": f"exp-{datetime.now(UTC).timestamp()}"},
            json={
                "addressId": addr_id,
                "slotDate": slot_date,
                "slotCode": slot_code,
                "paymentMethod": "upi",
            },
        )
        assert co_res.status_code == 201
        order_code = co_res.json()["data"]["orderCode"]
        assert co_res.json()["data"]["status"] == "placed"
        assert co_res.json()["data"]["reservationExpiresAt"] is not None

        # Before 15 minutes: job should NOT cancel
        async with factory() as db, db.begin():
            early_count = await expire_unpaid_reservations_in_session(
                db, at=datetime.now(UTC) + timedelta(minutes=5)
            )
        assert early_count == 0

        # After 16 minutes: job cancels order, marks payment failed, releases stock
        async with factory() as db, db.begin():
            expired_count = await expire_unpaid_reservations_in_session(
                db, at=datetime.now(UTC) + timedelta(minutes=16)
            )
        assert expired_count >= 1

        async with factory() as db:
            ord_row = await db.scalar(select(Order).where(Order.order_code == order_code))
            assert ord_row is not None
            assert ord_row.status == "cancelled"
            assert ord_row.payment_status == "failed"
            assert ord_row.cancellation_json is not None
            assert ord_row.cancellation_json["reason"] == "payment_timeout"

            pay_row = await db.scalar(select(Payment).where(Payment.order_id == ord_row.id))
            assert pay_row is not None
            assert pay_row.status == "failed"

            sl_after = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku_id))
            assert sl_after is not None
            assert sl_after.reserved == orig_reserved

        # Second run at same time is idempotent
        async with factory() as db, db.begin():
            second_count = await expire_unpaid_reservations_in_session(
                db, at=datetime.now(UTC) + timedelta(minutes=16)
            )
        assert second_count == 0
    finally:
        async with factory() as db:
            if order_code:
                await db.execute(
                    delete(StockReservation).where(StockReservation.order_code == order_code)
                )
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()
