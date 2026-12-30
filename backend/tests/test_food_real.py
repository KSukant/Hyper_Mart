"""12 focused tests for Food & Groceries: Make Every Fake Real + Fix the Money Bugs."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.time import today_ist
from app.db.session import get_session_factory
from app.models.catalogue import Product, Sku
from app.models.fulfilment import Package, PackageItem, PackingTask, PickingLine, PickingTask
from app.models.identity import Customer
from app.models.inventory import StockLevel
from app.models.locations import City, DeliverySlot
from app.models.order_edits import SubstitutionRequest
from app.models.orders import Order, OrderItem
from app.services import fulfilment_service, substitution_service


@pytest.mark.asyncio
async def test_01_double_credit_bug(client: AsyncClient) -> None:
    """Unit item qty=3, picked=1, customer skips rest -> credit must be 2*price ONCE, not doubled at pack."""
    _ = client
    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).limit(1))
        city = await db.scalar(select(City).limit(1))
        slot = await db.scalar(select(DeliverySlot).limit(1))
        prod = await db.scalar(select(Product).where(Product.active.is_(True)))
        assert cust is not None and city is not None and slot is not None and prod is not None
        sku = await db.scalar(select(Sku).where(Sku.product_id == prod.id))
        assert sku is not None

        unit_price = 5000  # ₹50
        qty = 3
        total = unit_price * qty  # ₹150 = 15000 paise
        order = Order(
            order_code=f"HM-FR-{uuid4().hex[:6].upper()}",
            source="real",
            customer_id=cust.id,
            customer_name="Food Test",
            customer_phone="9876543210",
            address_snapshot={"line1": "RS Puram", "city": "Coimbatore", "pincode": "641002"},
            city_code=city.code,
            warehouse_code="wh-cbe-01",
            slot_date=today_ist(),
            slot_code=slot.slot_code,
            payment_method="upi",
            payment_status="successful",
            status="picking",
            items_total_paise=total,
            payable_paise=total,
            final_payable_paise=total,
        )
        db.add(order)
        await db.flush()

        oi = OrderItem(
            source="real",
            order_id=order.id,
            line_code=f"{order.order_code}-L01",
            sku_id=sku.id,
            department="food",
            name=prod.name,
            bin_code="B-01",
            return_policy_code="rp-food",
            qty_ordered=qty,
            picked_qty=1,
            unit_price_paise=unit_price,
            line_total_paise=total,
            sold_by_weight=False,
        )
        db.add(oi)
        await db.flush()

        pick_task = PickingTask(
            task_code=f"PK-{uuid4().hex[:6].upper()}",
            source="real",
            order_id=order.id,
            warehouse_code="wh-cbe-01",
            status="in_progress",
            assigned_to="WH-411",
        )
        db.add(pick_task)
        await db.flush()
        db.add(
            PickingLine(
                picking_task_id=pick_task.id,
                order_item_id=oi.id,
                bin_code="B-01",
                required_qty=qty,
                picked_qty=1,
                short_qty=0,
            )
        )

        req = SubstitutionRequest(
            request_code=f"SUB-{uuid4().hex[:6].upper()}",
            order_id=order.id,
            order_item_id=oi.id,
            pick_task_id=pick_task.id,
            short_qty=2,
            candidates=[],
            pref="ask",
            status="waiting",
            expires_at=datetime.now(UTC) + timedelta(minutes=10),
        )
        db.add(req)
        await db.flush()

        # Customer skips remaining 2 units
        await substitution_service._skip(
            db,
            req=req,
            order=order,
            oi=oi,
            decided_by="customer",
            status="skipped",
            now=datetime.now(UTC),
            actor_id="customer",
        )
        # Transition order to packing and complete packing
        order.status = "packing"
        pack_task = PackingTask(
            task_code=f"PAK-{uuid4().hex[:6].upper()}",
            source="real",
            order_id=order.id,
            warehouse_code="wh-cbe-01",
            status="in_progress",
            assigned_to="WH-421",
        )
        db.add(pack_task)
        pkg = Package(
            package_code=f"{order.order_code}-P1",
            source="real",
            order_id=order.id,
            packaging_type="Box M",
            weight_kg=1.0,
        )
        db.add(pkg)
        await db.flush()
        db.add(PackageItem(package_id=pkg.id, order_item_id=oi.id, qty=1))
        lvl = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        if lvl is not None:
            lvl.picked += 1
        await db.commit()

        await fulfilment_service.complete_pack_task(
            db,
            task_code=pack_task.task_code,
            packer_id="WH-421",
        )
        await db.refresh(order)

        # Total paid was 15000 (3 * 5000). 2 skipped => final_payable MUST be 5000 (1 * 5000).
        assert order.final_payable_paise == 5000, (
            f"Double credit! Expected final_payable_paise=5000, got {order.final_payable_paise} "
            f"(payable={order.payable_paise}, credit={order.credit_paise})"
        )
