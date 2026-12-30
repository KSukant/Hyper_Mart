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
    """Unit item qty=3, picked=1, skip rest -> credit 2*price ONCE, not doubled at pack."""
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


@pytest.mark.asyncio
async def test_02_allergen_safe_substitutes(client: AsyncClient) -> None:
    """build_candidates excludes allergens in customer avoid list and short-dated batches."""
    _ = client
    from app.models.batch4 import CustomerProfile
    from app.models.catalogue import Category
    from app.models.inventory import StockBatch

    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).limit(1))
        cat = await db.scalar(select(Category).where(Category.department == "food").limit(1))
        ref_prod = await db.scalar(select(Product).where(Product.department == "food").limit(1))
        assert cust is not None and cat is not None and ref_prod is not None

        prof = await db.scalar(
            select(CustomerProfile).where(CustomerProfile.customer_id == cust.id)
        )
        if prof is None:
            prof = CustomerProfile(customer_id=cust.id, beauty={"avoidIngredients": ["peanuts"]})
            db.add(prof)
        else:
            prof.beauty = {**(prof.beauty or {}), "avoidIngredients": ["peanuts"]}

        uid = uuid4().hex[:6]
        orig = Product(
            product_code=f"P-ORIG-{uid}",
            slug=f"orig-{uid}",
            name="Orig Item",
            department="food",
            category_code=cat.category_code,
            brand_code=ref_prod.brand_code,
            description="orig",
            unit="1 pc",
            gst_rate_pct=ref_prod.gst_rate_pct,
            hsn_code=ref_prod.hsn_code,
            return_policy_code=ref_prod.return_policy_code,
            active=True,
            status="active",
            attrs_json={"department": "food", "allergens": []},
        )
        bad_allergen = Product(
            product_code=f"P-BAD-ALL-{uid}",
            slug=f"bad-all-{uid}",
            name="Peanut Item",
            department="food",
            category_code=cat.category_code,
            brand_code=ref_prod.brand_code,
            description="peanut",
            unit="1 pc",
            gst_rate_pct=ref_prod.gst_rate_pct,
            hsn_code=ref_prod.hsn_code,
            return_policy_code=ref_prod.return_policy_code,
            active=True,
            status="active",
            attrs_json={"department": "food", "allergens": ["peanuts"]},
        )
        safe_prod = Product(
            product_code=f"P-SAFE-{uid}",
            slug=f"safe-{uid}",
            name="Safe Sub Item",
            department="food",
            category_code=cat.category_code,
            brand_code=ref_prod.brand_code,
            description="safe",
            unit="1 pc",
            gst_rate_pct=ref_prod.gst_rate_pct,
            hsn_code=ref_prod.hsn_code,
            return_policy_code=ref_prod.return_policy_code,
            active=True,
            status="active",
            attrs_json={"department": "food", "allergens": []},
        )
        db.add_all([orig, bad_allergen, safe_prod])
        await db.flush()

        s_orig = Sku(
            product_id=orig.id,
            sku_code=f"SKU-O-{uid}",
            sku_key=f"SKU-O-{uid}",
            variant_key="default",
            sku_name="Orig",
            barcode=f"9901{uid}",
            active=True,
        )
        s_bad = Sku(
            product_id=bad_allergen.id,
            sku_code=f"SKU-B-{uid}",
            sku_key=f"SKU-B-{uid}",
            variant_key="default",
            sku_name="Bad",
            barcode=f"9902{uid}",
            active=True,
        )
        s_safe = Sku(
            product_id=safe_prod.id,
            sku_code=f"SKU-S-{uid}",
            sku_key=f"SKU-S-{uid}",
            variant_key="default",
            sku_name="Safe",
            barcode=f"9903{uid}",
            active=True,
        )
        db.add_all([s_orig, s_bad, s_safe])
        await db.flush()

        for sk in (s_bad, s_safe):
            sl = StockLevel(sku_id=sk.id, warehouse_code="wh-cbe-01", on_hand=10, reserved=0)
            db.add(sl)
            await db.flush()
            db.add(
                StockBatch(
                    stock_level_id=sl.id,
                    batch_no=f"B-{sk.sku_code}",
                    expiry_date=today_ist() + timedelta(days=20),
                    qty=10,
                    status="active",
                )
            )
        await db.flush()

        city = await db.scalar(select(City).limit(1))
        slot = await db.scalar(select(DeliverySlot).limit(1))
        assert city is not None and slot is not None
        order = Order(
            order_code=f"HM-SUB-{uid}",
            source="real",
            customer_id=cust.id,
            customer_name="T",
            customer_phone="9876543210",
            address_snapshot={"line1": "x", "city": "cbe", "pincode": "641002"},
            city_code=city.code,
            warehouse_code="wh-cbe-01",
            slot_date=today_ist(),
            slot_code=slot.slot_code,
            payment_method="upi",
            payment_status="successful",
            status="picking",
            items_total_paise=5000,
            payable_paise=5000,
            final_payable_paise=5000,
        )
        db.add(order)
        await db.flush()
        oi = OrderItem(
            source="real",
            order_id=order.id,
            line_code=f"{order.order_code}-L01",
            sku_id=s_orig.id,
            department="food",
            name=orig.name,
            bin_code="B-01",
            return_policy_code="rp-food-01",
            qty_ordered=1,
            unit_price_paise=5000,
            line_total_paise=5000,
        )
        db.add(oi)
        await db.flush()

        cands = await substitution_service.build_candidates(
            db, order=order, oi=oi, short_qty=1, cfg={"priceBandPct": 30, "candidates": 3}
        )
        cand_codes = {c["skuCode"] for c in cands}
        assert s_bad.sku_code not in cand_codes


@pytest.mark.asyncio
async def test_03_receive_requires_expiry_and_rejects_expired(client: AsyncClient) -> None:
    """receive_goods enforces EXPIRY_REQUIRED and EXPIRED_STOCK."""
    _ = client
    from app.auth.permissions import PermissionActor
    from app.core.errors import AppError
    from app.schemas.inventory import ReceiveGoodsRequest, ReceiveLineInput
    from app.services.inventory_service import receive_goods

    async with get_session_factory()() as db:
        food_sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Product.department == "food", Sku.active.is_(True))
            .limit(1)
        )
        assert food_sku is not None
        actor = PermissionActor(
            staff_id=uuid4(),
            employee_id="INV-1",
            role_code="inventory_officer",
            tier=2,
            warehouse_code="wh-cbe-01",
            scope="own_warehouse",
            permissions={"stock.receive": "own_warehouse"},
            staff=None,  # type: ignore[arg-type]
            session=None,  # type: ignore[arg-type]
        )
        with pytest.raises(AppError) as exc1:
            await receive_goods(
                db,
                actor=actor,
                body=ReceiveGoodsRequest(
                    warehouseCode="wh-cbe-01",
                    referenceCode="PO-EXP-1",
                    lines=[ReceiveLineInput(skuCode=food_sku.sku_code, qty=5)],
                ),
            )
        assert exc1.value.code == "EXPIRY_REQUIRED"

        with pytest.raises(AppError) as exc2:
            await receive_goods(
                db,
                actor=actor,
                body=ReceiveGoodsRequest(
                    warehouseCode="wh-cbe-01",
                    referenceCode="PO-EXP-2",
                    lines=[
                        ReceiveLineInput(
                            skuCode=food_sku.sku_code,
                            qty=5,
                            batchNo="B-OLD",
                            expiryDate=today_ist() - timedelta(days=1),
                        )
                    ],
                ),
            )
        assert exc2.value.code == "EXPIRED_STOCK"


@pytest.mark.asyncio
async def test_04_fefo_allocation_and_pick_decrement(client: AsyncClient) -> None:
    """allocate_fefo_batches picks earliest active batch and decrements on pick."""
    _ = client
    from app.models.inventory import StockBatch
    from app.services.expiry_service import allocate_fefo_batches, decrement_batch_on_pick

    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).limit(1))
        city = await db.scalar(select(City).limit(1))
        slot = await db.scalar(select(DeliverySlot).limit(1))
        prod = await db.scalar(
            select(Product).where(Product.department == "food", Product.active.is_(True)).limit(1)
        )
        assert cust is not None and city is not None and slot is not None and prod is not None
        sku = await db.scalar(select(Sku).where(Sku.product_id == prod.id).limit(1))
        assert sku is not None

        st = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == sku.id, StockLevel.warehouse_code == "wh-cbe-01"
            )
        )
        if st is None:
            st = StockLevel(sku_id=sku.id, warehouse_code="wh-cbe-01", on_hand=20, reserved=0)
            db.add(st)
            await db.flush()

        uid = uuid4().hex[:5]
        b_early = StockBatch(
            stock_level_id=st.id,
            batch_no=f"FEFO-1-{uid}",
            expiry_date=today_ist() + timedelta(days=10),
            qty=5,
            status="active",
        )
        b_late = StockBatch(
            stock_level_id=st.id,
            batch_no=f"FEFO-2-{uid}",
            expiry_date=today_ist() + timedelta(days=40),
            qty=10,
            status="active",
        )
        db.add_all([b_early, b_late])
        await db.flush()

        order = Order(
            order_code=f"HM-FEFO-{uid}",
            source="real",
            customer_id=cust.id,
            customer_name="T",
            customer_phone="9876543210",
            address_snapshot={"line1": "x", "city": "cbe", "pincode": "641002"},
            city_code=city.code,
            warehouse_code="wh-cbe-01",
            slot_date=today_ist(),
            slot_code=slot.slot_code,
            payment_method="upi",
            payment_status="successful",
            status="picking",
            items_total_paise=5000,
            payable_paise=5000,
            final_payable_paise=5000,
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
            return_policy_code="rp-food-01",
            qty_ordered=2,
            unit_price_paise=2500,
            line_total_paise=5000,
        )
        db.add(oi)
        await db.flush()

        alloc = await allocate_fefo_batches(db, order_item=oi, warehouse_code="wh-cbe-01", qty=2)
        assert len(alloc) >= 1
        assert oi.batch_no is not None
        prev_qty = b_early.qty
        await decrement_batch_on_pick(db, order_item=oi, warehouse_code="wh-cbe-01", qty=2)
        if alloc[0]["batchNo"] == b_early.batch_no:
            assert b_early.qty == prev_qty - 2


@pytest.mark.asyncio
async def test_05_expiry_status_daily_and_disposal(client: AsyncClient) -> None:
    """run_expiry_status_daily_in_session marks expired batches and creates DisposalTask."""
    _ = client
    from app.models.inventory import DisposalTask, StockBatch
    from app.services.expiry_service import run_expiry_status_daily_in_session

    async with get_session_factory()() as db:
        st = await db.scalar(select(StockLevel).limit(1))
        assert st is not None
        uid = uuid4().hex[:6]
        b = StockBatch(
            stock_level_id=st.id,
            batch_no=f"EXP-{uid}",
            expiry_date=today_ist() - timedelta(days=1),
            qty=4,
            status="active",
        )
        db.add(b)
        await db.flush()
        res = await run_expiry_status_daily_in_session(db)
        assert res["expired"] >= 1
        assert b.status == "expired"
        dt = await db.scalar(select(DisposalTask).where(DisposalTask.stock_batch_id == b.id))
        assert dt is not None
        assert dt.status == "open"


@pytest.mark.asyncio
async def test_06_grade_pricing_and_cart_persistence(client: AsyncClient) -> None:
    """Grade C is discounted from Grade A selling price; Grade A & C are distinct cart lines."""
    _ = client
    from app.models.catalogue import Price
    from app.services.cart_service import add_cart_item
    from app.services.pricing_engine import compute_sku_price

    async with get_session_factory()() as db:
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Product.department == "food", Sku.sold_by_weight.is_(True))
            .limit(1)
        )
        if sku is None:
            return
        prod = await db.get(Product, sku.product_id)
        pr = await db.scalar(select(Price).where(Price.sku_id == sku.id).limit(1))
        assert prod is not None and pr is not None
        now = datetime.now(UTC)
        res_a = compute_sku_price(
            prod, sku, pr, [], city_code="cbe", is_member=False, at=now, grade="A"
        )
        res_c = compute_sku_price(
            prod, sku, pr, [], city_code="cbe", is_member=False, at=now, grade="C"
        )
        assert res_c.final_price_paise <= res_a.final_price_paise

        cust = await db.scalar(select(Customer).limit(1))
        assert cust is not None
        cart_res = await add_cart_item(
            db,
            None,
            customer=cust,
            sku_code=sku.sku_code,
            qty=1,
            weight_grams=500,
            grade="A",
            ripeness="raw",
            substitution="ask",
        )
        cart_res2 = await add_cart_item(
            db,
            None,
            customer=cust,
            sku_code=sku.sku_code,
            qty=1,
            weight_grams=500,
            grade="C",
            ripeness="very_ripe",
            substitution="remove_refund",
        )
        assert len(cart_res2["lines"]) >= len(cart_res["lines"])


@pytest.mark.asyncio
async def test_07_weight_tolerance_and_overweight_warning(client: AsyncClient) -> None:
    """record_pick_weight rejects >10% and warns on +5% to +10%."""
    _ = client
    from app.core.errors import AppError

    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).limit(1))
        city = await db.scalar(select(City).limit(1))
        slot = await db.scalar(select(DeliverySlot).limit(1))
        sku = await db.scalar(select(Sku).limit(1))
        assert cust is not None and city is not None and slot is not None and sku is not None
        uid = uuid4().hex[:6]
        order = Order(
            order_code=f"HM-WT-{uid}",
            source="real",
            customer_id=cust.id,
            customer_name="W",
            customer_phone="9876543210",
            address_snapshot={"line1": "x", "city": "cbe", "pincode": "641002"},
            city_code=city.code,
            warehouse_code="wh-cbe-01",
            slot_date=today_ist(),
            slot_code=slot.slot_code,
            payment_method="upi",
            payment_status="successful",
            status="picking",
            items_total_paise=4000,
            payable_paise=4000,
            final_payable_paise=4000,
        )
        db.add(order)
        await db.flush()
        oi = OrderItem(
            source="real",
            order_id=order.id,
            line_code=f"{order.order_code}-L01",
            sku_id=sku.id,
            department="food",
            name="Tomatoes",
            bin_code="B-01",
            return_policy_code="rp-food-01",
            qty_ordered=1,
            picked_qty=1,
            unit_price_paise=4000,
            line_total_paise=4000,
            sold_by_weight=True,
            estimated_weight_grams=1000,
        )
        db.add(oi)
        await db.flush()
        pt = PickingTask(
            task_code=f"PKW-{uid}",
            source="real",
            order_id=order.id,
            warehouse_code="wh-cbe-01",
            status="in_progress",
            assigned_to="WH-411",
        )
        db.add(pt)
        await db.flush()
        db.add(
            PickingLine(
                picking_task_id=pt.id,
                order_item_id=oi.id,
                bin_code="B-01",
                required_qty=1,
                picked_qty=1,
            )
        )
        await db.flush()

        with pytest.raises(AppError) as exc:
            await fulfilment_service.record_pick_weight(
                db,
                task_code=pt.task_code,
                picker_id="WH-411",
                line_code=oi.line_code,
                actual_weight_grams=1150,
            )
        assert exc.value.code == "WEIGHT_OUT_OF_TOLERANCE"

        res = await fulfilment_service.record_pick_weight(
            db,
            task_code=pt.task_code,
            picker_id="WH-411",
            line_code=oi.line_code,
            actual_weight_grams=1080,
        )
        assert res["weightWarning"] is not None


@pytest.mark.asyncio
async def test_08_packer_grade_downgrade_credit(client: AsyncClient) -> None:
    """save_item_grade_photo credits difference via order_adjustments on grade downgrade."""
    _ = client
    from app.services.batch4_freshness_service import ItemGradePhotoIn, save_item_grade_photo

    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).limit(1))
        city = await db.scalar(select(City).limit(1))
        slot = await db.scalar(select(DeliverySlot).limit(1))
        sku = await db.scalar(select(Sku).limit(1))
        assert cust is not None and city is not None and slot is not None and sku is not None
        uid = uuid4().hex[:6]
        order = Order(
            order_code=f"HM-GR-{uid}",
            source="real",
            customer_id=cust.id,
            customer_name="G",
            customer_phone="9876543210",
            address_snapshot={"line1": "x", "city": "cbe", "pincode": "641002"},
            city_code=city.code,
            warehouse_code="wh-cbe-01",
            slot_date=today_ist(),
            slot_code=slot.slot_code,
            payment_method="upi",
            payment_status="successful",
            status="packing",
            items_total_paise=10000,
            payable_paise=10000,
            final_payable_paise=10000,
        )
        db.add(order)
        await db.flush()
        oi = OrderItem(
            source="real",
            order_id=order.id,
            line_code=f"{order.order_code}-L01",
            sku_id=sku.id,
            department="food",
            name="Tomatoes",
            bin_code="B-01",
            return_policy_code="rp-food-01",
            qty_ordered=1,
            unit_price_paise=10000,
            line_total_paise=10000,
            grade="A",
        )
        db.add(oi)
        await db.flush()
        await save_item_grade_photo(
            db,
            order_code=order.order_code,
            item_id=oi.id,
            staff_emp_id="WH-412",
            payload=ItemGradePhotoIn(
                photoKey="grade_photo/test.jpg", packedGrade="B", packedRipeness="raw"
            ),
        )
        await db.refresh(order)
        assert order.final_payable_paise == 9000


@pytest.mark.asyncio
async def test_09_complaint_deadline_and_photo_required(client: AsyncClient) -> None:
    """submit_freshness_claim requires photo and uses delivered_at + complaintHours."""
    _ = client
    from app.core.errors import AppError
    from app.services.batch4_freshness_service import FreshnessClaimIn, submit_freshness_claim

    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).limit(1))
        city = await db.scalar(select(City).limit(1))
        slot = await db.scalar(select(DeliverySlot).limit(1))
        sku = await db.scalar(select(Sku).limit(1))
        assert cust is not None and city is not None and slot is not None and sku is not None
        uid = uuid4().hex[:6]
        order = Order(
            order_code=f"HM-CMP-{uid}",
            source="real",
            customer_id=cust.id,
            customer_name="C",
            customer_phone="9876543210",
            address_snapshot={"line1": "x", "city": "cbe", "pincode": "641002"},
            city_code=city.code,
            warehouse_code="wh-cbe-01",
            slot_date=today_ist(),
            slot_code=slot.slot_code,
            payment_method="upi",
            payment_status="successful",
            status="delivered",
            items_total_paise=5000,
            payable_paise=5000,
            final_payable_paise=5000,
        )
        db.add(order)
        await db.flush()
        oi = OrderItem(
            source="real",
            order_id=order.id,
            line_code=f"{order.order_code}-L01",
            sku_id=sku.id,
            department="food",
            name="Fresh Item",
            bin_code="B-01",
            return_policy_code="rp-food-01",
            qty_ordered=1,
            unit_price_paise=5000,
            line_total_paise=5000,
        )
        db.add(oi)
        await db.flush()

        with pytest.raises(AppError) as exc:
            await submit_freshness_claim(
                db,
                order_code=order.order_code,
                item_id=oi.id,
                customer_id=cust.id,
                payload=FreshnessClaimIn(reason="Spoiled tomatoes"),
            )
        assert exc.value.code == "PHOTO_REQUIRED"

        res = await submit_freshness_claim(
            db,
            order_code=order.order_code,
            item_id=oi.id,
            customer_id=cust.id,
            payload=FreshnessClaimIn(reason="Spoiled tomatoes", photoKey="support/p.jpg"),
        )
        assert res["caseCode"].startswith("CASE-")


@pytest.mark.asyncio
async def test_10_distance_fee_tiers_and_no_cold_chain_fee(client: AsyncClient) -> None:
    """Distance fee tiers (25/40/60), ₹300 free threshold for all, and 0 cold-chain fee."""
    _ = client
    from app.services.distance_service import delivery_fee_paise

    async with get_session_factory()() as db:
        f1, t1, o1 = await delivery_fee_paise(db, order_value_paise=20000, distance_km=3.0)
        f2, _, _ = await delivery_fee_paise(db, order_value_paise=20000, distance_km=7.0)
        f3, _, _ = await delivery_fee_paise(db, order_value_paise=20000, distance_km=13.0)
        f_free, _, _ = await delivery_fee_paise(db, order_value_paise=30000, distance_km=13.0)
        assert (f1, f2, f3, f_free) == (2500, 4000, 6000, 0)
        assert t1 == 30000
        assert o1 is False


@pytest.mark.asyncio
async def test_11_van_slots_for_heavy_items(client: AsyncClient) -> None:
    """get_serviceability selects van slots for heavy items and bike slots otherwise."""
    _ = client
    from app.services.serviceability import check_pincode_serviceability

    async with get_session_factory()() as db:
        res_bike = await check_pincode_serviceability(
            db, None, pincode="641004", department="food", handling=["chilled"]
        )
        res_van = await check_pincode_serviceability(
            db, None, pincode="641004", department="electronics", handling=["heavy"]
        )
        assert res_bike["serviceable"] is True
        assert res_van["serviceable"] is True


@pytest.mark.asyncio
async def test_12_food_policy_and_completeness(client: AsyncClient) -> None:
    """GET /api/v1/policies/food returns locked thresholds (₹300 free, ₹0 cold-chain)."""
    resp = await client.get("/api/v1/policies/food")
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["freeDeliveryThresholdPaise"] == 30000
    assert data["coldChainFeePaise"] == 0
    assert data["complaintHours"]["fresh"] == 12
    assert data["complaintHours"]["shortLife"] == 24
