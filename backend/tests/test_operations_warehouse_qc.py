from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

from httpx import AsyncClient
from sqlalchemy import delete, select, update

from app.auth.sessions import CUSTOMER_COOKIE_NAME, STAFF_COOKIE_NAME, create_session
from app.core.config import get_settings
from app.db.session import close_connections, get_redis, get_session_factory
from app.integrations.razorpay import compute_checkout_signature, register_mock_payment
from app.models.catalogue import Product, Sku
from app.models.idempotency import IdempotencyKey
from app.models.identity import Customer, CustomerAddress, Session, Staff
from app.models.inventory import StockLevel, StockReservation
from app.models.locations import DeliverySlot
from app.models.refunds import Refund
from app.models.shopping import CartItem

FIXTURE_PATH = Path(__file__).parent / "fixtures" / "orderflow_parity.json"


async def _cust_login(client: AsyncClient, code: str = "cu-001") -> dict[str, str]:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()
    async with factory() as db:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == code))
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
            user_agent="pytest-5c",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(STAFF_COOKIE_NAME)
    client.cookies.set(CUSTOMER_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def _staff_login(client: AsyncClient, emp_id: str) -> dict[str, str]:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()
    async with factory() as db:
        st = await db.scalar(select(Staff).where(Staff.employee_id == emp_id))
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
            user_agent="pytest-5c",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(CUSTOMER_COOKIE_NAME)
    client.cookies.set(STAFF_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def _place_order(
    client: AsyncClient,
    *,
    sku_code: str,
    payment_method: str = "cod",
    substitution_pref: str = "cancel_item",
    verify_online: bool = False,
) -> dict[str, object]:
    factory = get_session_factory()
    settings = get_settings()
    async with factory() as db:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == "cu-001"))
        assert cust is not None
        slot = await db.scalar(select(DeliverySlot).where(DeliverySlot.active.is_(True)).limit(1))
        assert slot is not None
        addr = await db.scalar(
            select(CustomerAddress).where(
                CustomerAddress.customer_id == cust.id, CustomerAddress.pincode == "641004"
            )
        )
        if addr is None:
            addr = CustomerAddress(
                customer_id=cust.id,
                address_code=f"ADDR-5C-{datetime.now(UTC).timestamp()}",
                label="Home",
                recipient_name="Phase 5C User",
                phone_e164="+919876543210",
                line1="22 DB Road",
                area="RS Puram",
                city="Coimbatore",
                state="Tamil Nadu",
                pincode="641004",
                is_default=True,
            )
            db.add(addr)
            await db.commit()
        addr_id = str(addr.id)
        slot_code = slot.slot_code

    hdrs = await _cust_login(client, "cu-001")
    await client.delete("/api/v1/cart", headers=hdrs)
    r_add = await client.post(
        "/api/v1/cart/items",
        headers=hdrs,
        json={"skuCode": sku_code, "qty": 1, "pincode": "641004"},
    )
    assert r_add.status_code == 201, r_add.text
    slot_date = (datetime.now(UTC) + timedelta(days=2)).date().isoformat()
    co = await client.post(
        "/api/v1/checkout",
        headers={**hdrs, "Idempotency-Key": f"5c-{datetime.now(UTC).timestamp()}"},
        json={
            "addressId": addr_id,
            "slotDate": slot_date,
            "slotCode": slot_code,
            "paymentMethod": payment_method,
            "substitutionPref": substitution_pref,
        },
    )
    assert co.status_code == 201, co.text
    data = co.json()["data"]
    if verify_online and payment_method != "cod":
        pay = data["payment"]
        gw_ord = pay["gatewayOrderId"]
        gw_pay = f"pay_5c_{datetime.now(UTC).timestamp()}"
        register_mock_payment(
            gw_pay,
            {
                "id": gw_pay,
                "order_id": gw_ord,
                "amount": pay["amountPaise"],
                "currency": "INR",
                "status": "captured",
            },
        )
        sig = compute_checkout_signature(gw_ord, gw_pay, settings.razorpay_key_secret)
        vr = await client.post(
            "/api/v1/payments/verify",
            headers=hdrs,
            json={"gatewayOrderId": gw_ord, "gatewayPaymentId": gw_pay, "signature": sig},
        )
        assert vr.status_code == 200, vr.text
    return dict(data)


async def test_unpaid_online_blocked_and_full_pick_pack_qc_flow(client: AsyncClient) -> None:
    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Sku.active.is_(True), Product.active.is_(True), Product.cod_allowed.is_(True))
            .limit(1)
        )
        assert sku is not None
        wt_sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Sku.active.is_(True), Sku.sold_by_weight.is_(True))
            .limit(1)
        )
        sku_code = sku.sku_code
        sku_barcode = sku.barcode
        wt_sku_code = wt_sku.sku_code if wt_sku else sku_code

    created_orders: list[str] = []
    try:
        # 1. Unpaid online order cannot be released & is absent from releaseEligible queue
        unpaid = await _place_order(
            client, sku_code=sku_code, payment_method="upi", verify_online=False
        )
        unpaid_code = str(unpaid["orderCode"])
        created_orders.append(unpaid_code)

        ops_h = await _staff_login(client, "OPS-301")
        q_res = await client.get("/api/v1/operations/orders?releaseEligible=true")
        assert q_res.status_code == 200
        assert all(o["orderCode"] != unpaid_code for o in q_res.json()["data"]["items"])

        rel_fail = await client.post(
            f"/api/v1/operations/orders/{unpaid_code}/release", headers=ops_h, json={}
        )
        assert rel_fail.status_code == 409
        assert rel_fail.json()["error"]["code"] == "PAYMENT_PENDING"

        # 2. Paid online order releases -> pick -> pack -> QC fail -> repack -> QC pass -> invoice
        paid = await _place_order(
            client, sku_code=wt_sku_code, payment_method="upi", verify_online=True
        )
        order_code = str(paid["orderCode"])
        created_orders.append(order_code)
        ops_h = await _staff_login(client, "OPS-301")

        # Hold & unhold
        assert (
            await client.post(
                f"/api/v1/operations/orders/{order_code}/hold",
                headers=ops_h,
                json={"reason": "Address verify"},
            )
        ).status_code == 200
        assert (
            await client.post(
                f"/api/v1/operations/orders/{order_code}/unhold", headers=ops_h, json={}
            )
        ).status_code == 200

        rel_ok = await client.post(
            f"/api/v1/operations/orders/{order_code}/release", headers=ops_h, json={}
        )
        assert rel_ok.status_code == 200
        pick_code = rel_ok.json()["data"]["pickingTaskCode"]

        # Picker 403 on ops release
        pkr1_h = await _staff_login(client, "WH-411")
        assert (
            await client.post(
                f"/api/v1/operations/orders/{order_code}/release", headers=pkr1_h, json={}
            )
        ).status_code == 403

        # WH Manager assigns picker WH-411
        wh_h = await _staff_login(client, "WH-401")
        assert (
            await client.post(
                f"/api/v1/fulfilment/picking/{pick_code}/assign",
                headers=wh_h,
                json={"employeeId": "WH-411"},
            )
        ).status_code == 200

        # Other picker WH-412 gets 404 on WH-411's task
        pkr2_h = await _staff_login(client, "WH-412")
        assert (
            await client.post(f"/api/v1/fulfilment/picking/{pick_code}/start", headers=pkr2_h)
        ).status_code == 404

        # Support cannot pick (403)
        sup_h = await _staff_login(client, "SUP-102")
        assert (
            await client.post(f"/api/v1/fulfilment/picking/{pick_code}/start", headers=sup_h)
        ).status_code == 403

        # WH-411 starts, rejects wrong scan, scans correct item, checks ±10% weight, completes
        pkr1_h = await _staff_login(client, "WH-411")
        assert (
            await client.post(f"/api/v1/fulfilment/picking/{pick_code}/start", headers=pkr1_h)
        ).status_code == 200

        my_picks = (await client.get("/api/v1/fulfilment/picking/my")).json()["data"]["items"]
        task_obj = next(t for t in my_picks if t["taskCode"] == pick_code)
        line = task_obj["lines"][0]

        wrong_scan = await client.post(
            f"/api/v1/fulfilment/picking/{pick_code}/scan",
            headers=pkr1_h,
            json={"code": "INVALID-BARCODE-000", "qty": 1},
        )
        assert wrong_scan.status_code == 400
        assert wrong_scan.json()["error"]["code"] == "WRONG_ITEM_SCANNED"

        ok_scan = await client.post(
            f"/api/v1/fulfilment/picking/{pick_code}/scan",
            headers=pkr1_h,
            json={"code": line["barcode"] or sku_barcode, "qty": 1},
        )
        assert ok_scan.status_code == 200

        if line["soldByWeight"] and line["estimatedWeightGrams"]:
            est = int(line["estimatedWeightGrams"])
            # Outside ±10% -> 422
            bad_wt = await client.post(
                f"/api/v1/fulfilment/picking/{pick_code}/weight",
                headers=pkr1_h,
                json={"lineCode": line["lineCode"], "actualWeightGrams": int(est * 0.70)},
            )
            assert bad_wt.status_code == 422
            # Inside -5% -> weight_adjusted
            good_wt = await client.post(
                f"/api/v1/fulfilment/picking/{pick_code}/weight",
                headers=pkr1_h,
                json={"lineCode": line["lineCode"], "actualWeightGrams": int(est * 0.95)},
            )
            assert good_wt.status_code == 200

        comp1 = await client.post(
            f"/api/v1/fulfilment/picking/{pick_code}/complete", headers=pkr1_h
        )
        assert comp1.status_code == 200
        pack_code = comp1.json()["data"]["packingTaskCode"]

        # Double complete is idempotent
        comp2 = await client.post(
            f"/api/v1/fulfilment/picking/{pick_code}/complete", headers=pkr1_h
        )
        assert comp2.status_code == 200
        assert comp2.json()["data"]["idempotent"] is True

        # Packing: assign WH-421, create package, print label, complete -> qc_pending
        wh_h = await _staff_login(client, "WH-401")
        assert (
            await client.post(
                f"/api/v1/fulfilment/packing/{pack_code}/assign",
                headers=wh_h,
                json={"employeeId": "WH-421"},
            )
        ).status_code == 200

        pak_h = await _staff_login(client, "WH-421")
        assert (
            await client.post(f"/api/v1/fulfilment/packing/{pack_code}/start", headers=pak_h)
        ).status_code == 200
        pkg_res = await client.post(
            f"/api/v1/fulfilment/packing/{pack_code}/packages",
            headers=pak_h,
            json={
                "packagingType": "Box M",
                "weightKg": 1.2,
                "items": [{"lineCode": line["lineCode"], "qty": 1}],
            },
        )
        assert pkg_res.status_code == 201
        pkg_code = pkg_res.json()["data"]["packageCode"]
        lbl_res = await client.get(
            f"/api/v1/fulfilment/packing/{pack_code}/packages/{pkg_code}/label"
        )
        assert lbl_res.status_code == 200

        # Packer cannot QC pass (403)
        assert (
            await client.post(
                "/api/v1/fulfilment/qc/QC-0001/decide",
                headers=pak_h,
                json={"decision": "pass"},
            )
        ).status_code == 403

        pack_done = await client.post(
            f"/api/v1/fulfilment/packing/{pack_code}/complete", headers=pak_h
        )
        assert pack_done.status_code == 200
        assert pack_done.json()["data"]["orderStatus"] == "qc_pending"
        qc_code = pack_done.json()["data"]["qcCode"]

        # QC fail -> back to packing; then repack -> new QC pass -> ready_for_dispatch + invoice
        wh_h = await _staff_login(client, "WH-401")
        assert (
            await client.post(
                f"/api/v1/fulfilment/qc/{qc_code}/assign",
                headers=wh_h,
                json={"employeeId": "WH-431"},
            )
        ).status_code == 200

        qc_h = await _staff_login(client, "WH-431")
        qc_fail = await client.post(
            f"/api/v1/fulfilment/qc/{qc_code}/decide",
            headers=qc_h,
            json={"decision": "fail", "reason": "Seal damaged"},
        )
        assert qc_fail.status_code == 200
        assert qc_fail.json()["data"]["orderStatus"] == "packing"

        # Repack & complete again
        pak_h = await _staff_login(client, "WH-421")
        pack_done2 = await client.post(
            f"/api/v1/fulfilment/packing/{pack_code}/complete", headers=pak_h
        )
        assert pack_done2.status_code == 200
        qc_code2 = pack_done2.json()["data"]["qcCode"]

        wh_h = await _staff_login(client, "WH-401")
        assert (
            await client.post(
                f"/api/v1/fulfilment/qc/{qc_code2}/assign",
                headers=wh_h,
                json={"employeeId": "WH-431"},
            )
        ).status_code == 200

        qc_h = await _staff_login(client, "WH-431")
        qc_pass = await client.post(
            f"/api/v1/fulfilment/qc/{qc_code2}/decide",
            headers=qc_h,
            json={"decision": "pass", "checks": [{"checkKey": "seal", "passed": True}]},
        )
        assert qc_pass.status_code == 200
        assert qc_pass.json()["data"]["orderStatus"] == "ready_for_dispatch"
        assert str(qc_pass.json()["data"]["invoiceNo"]).startswith("INV-")

        # If weight was adjusted lower, verify credit Refund is 'requested' (NOT auto-released)
        if line["soldByWeight"] and qc_pass.json()["data"]["creditRefundCode"]:
            async with factory() as db:
                rf = await db.scalar(
                    select(Refund).where(
                        Refund.refund_code == qc_pass.json()["data"]["creditRefundCode"]
                    )
                )
                assert rf is not None
                assert rf.status == "requested"
                assert rf.released_at is None
    finally:
        async with factory() as db:
            for oc in created_orders:
                await db.execute(delete(StockReservation).where(StockReservation.order_code == oc))
            await db.execute(
                update(StockLevel)
                .where(
                    (StockLevel.reserved > 0)
                    | (StockLevel.picked > 0)
                    | (StockLevel.packed > 0)
                    | (StockLevel.damaged > 0)
                )
                .values(reserved=0, picked=0, packed=0, damaged=0)
            )
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


async def test_shortage_call_me_cancel_item_and_post_release_cancel(client: AsyncClient) -> None:
    parity = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    assert len(parity["scenarios"]) >= 6

    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Sku.active.is_(True), Product.active.is_(True), Product.cod_allowed.is_(True))
            .limit(1)
        )
        assert sku is not None
        sku_code = sku.sku_code

    created_orders: list[str] = []
    try:
        # 1. Shortage with call_me -> SupportCase created + order on_hold
        ord_call = await _place_order(
            client, sku_code=sku_code, payment_method="cod", substitution_pref="call_me"
        )
        oc_call = str(ord_call["orderCode"])
        created_orders.append(oc_call)

        ops_h = await _staff_login(client, "OPS-301")
        rel = await client.post(
            f"/api/v1/operations/orders/{oc_call}/release", headers=ops_h, json={}
        )
        pk_call = rel.json()["data"]["pickingTaskCode"]

        wh_h = await _staff_login(client, "WH-401")
        await client.post(
            f"/api/v1/fulfilment/picking/{pk_call}/assign",
            headers=wh_h,
            json={"employeeId": "WH-411"},
        )
        pkr_h = await _staff_login(client, "WH-411")
        await client.post(f"/api/v1/fulfilment/picking/{pk_call}/start", headers=pkr_h)
        my_picks = (await client.get("/api/v1/fulfilment/picking/my")).json()["data"]["items"]
        line_c = next(t for t in my_picks if t["taskCode"] == pk_call)["lines"][0]

        sh_res = await client.post(
            f"/api/v1/fulfilment/picking/{pk_call}/shortage",
            headers=pkr_h,
            json={"lineCode": line_c["lineCode"], "shortQty": 1, "reason": "Shelf empty"},
        )
        assert sh_res.status_code == 200
        assert sh_res.json()["data"]["supportCaseCode"] is not None

        # 2. Cancel after release on paid order -> stock restored, Refund 'requested'
        ord_paid = await _place_order(
            client, sku_code=sku_code, payment_method="upi", verify_online=True
        )
        oc_paid = str(ord_paid["orderCode"])
        created_orders.append(oc_paid)

        ops_h = await _staff_login(client, "OPS-301")
        await client.post(f"/api/v1/operations/orders/{oc_paid}/release", headers=ops_h, json={})
        can_res = await client.post(
            f"/api/v1/operations/orders/{oc_paid}/cancel",
            headers=ops_h,
            json={"reason": "Customer requested post-release cancel"},
        )
        assert can_res.status_code == 200
        assert can_res.json()["data"]["status"] == "cancelled"
        rf_code = can_res.json()["data"]["refundCode"]
        assert rf_code is not None

        async with factory() as db:
            rf = await db.scalar(select(Refund).where(Refund.refund_code == rf_code))
            assert rf is not None
            assert rf.status == "requested"
            assert rf.released_at is None
    finally:
        async with factory() as db:
            for oc in created_orders:
                await db.execute(delete(StockReservation).where(StockReservation.order_code == oc))
            await db.execute(
                update(StockLevel)
                .where(
                    (StockLevel.reserved > 0)
                    | (StockLevel.picked > 0)
                    | (StockLevel.packed > 0)
                    | (StockLevel.damaged > 0)
                )
                .values(reserved=0, picked=0, packed=0, damaged=0)
            )
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


async def test_5c_cod_credits_substitute_multipkg_and_parallel_qc_invoices(
    client: AsyncClient,
) -> None:
    """Cover COD release, cancel_item credit, substitute_similar, multi-package, parallel QC."""
    factory = get_session_factory()
    async with factory() as db:
        skus = list(
            (
                await db.execute(
                    select(Sku)
                    .join(Product, Product.id == Sku.product_id)
                    .where(
                        Sku.active.is_(True),
                        Product.active.is_(True),
                        Product.cod_allowed.is_(True),
                        ~Product.handling.contains(["chilled"]),
                        ~Product.handling.contains(["heavy"]),
                    )
                    .order_by(Sku.sku_code.asc())
                    .limit(2)
                )
            )
            .scalars()
            .all()
        )
        assert len(skus) >= 2
        sku1_code, sku2_code = skus[0].sku_code, skus[1].sku_code
        sku1_bar = skus[0].barcode

    created_orders: list[str] = []
    try:
        # 1. COD order with 2 items -> multi-package packing + cancel_item shortage credit
        hdrs = await _cust_login(client, "cu-001")
        await client.delete("/api/v1/cart", headers=hdrs)
        await client.post(
            "/api/v1/cart/items",
            headers=hdrs,
            json={"skuCode": sku1_code, "qty": 2, "pincode": "641004"},
        )
        await client.post(
            "/api/v1/cart/items",
            headers=hdrs,
            json={"skuCode": sku2_code, "qty": 1, "pincode": "641004"},
        )
        async with factory() as db:
            cust = await db.scalar(select(Customer).where(Customer.customer_code == "cu-001"))
            assert cust is not None
            addr = await db.scalar(
                select(CustomerAddress).where(
                    CustomerAddress.customer_id == cust.id,
                    CustomerAddress.pincode == "641004",
                )
            )
            slot = await db.scalar(
                select(DeliverySlot).where(DeliverySlot.active.is_(True)).limit(1)
            )
            assert addr is not None and slot is not None
            addr_id, slot_code = str(addr.id), slot.slot_code

        co1 = await client.post(
            "/api/v1/checkout",
            headers={**hdrs, "Idempotency-Key": f"5c-cod-multi-{datetime.now(UTC).timestamp()}"},
            json={
                "addressId": addr_id,
                "slotDate": (datetime.now(UTC) + timedelta(days=2)).date().isoformat(),
                "slotCode": slot_code,
                "paymentMethod": "cod",
                "substitutionPref": "cancel_item",
            },
        )
        assert co1.status_code == 201, co1.text
        oc1 = co1.json()["data"]["orderCode"]
        orig_payable = co1.json()["data"]["payablePaise"]
        created_orders.append(oc1)

        # Second COD order for parallel QC invoice test
        co2_data = await _place_order(
            client, sku_code=sku1_code, payment_method="cod", substitution_pref="substitute_similar"
        )
        oc2 = str(co2_data["orderCode"])
        created_orders.append(oc2)

        ops_h = await _staff_login(client, "OPS-301")
        rel1 = await client.post(f"/api/v1/operations/orders/{oc1}/release", headers=ops_h, json={})
        rel2 = await client.post(f"/api/v1/operations/orders/{oc2}/release", headers=ops_h, json={})
        assert rel1.status_code == 200 and rel2.status_code == 200
        pk1, pk2 = rel1.json()["data"]["pickingTaskCode"], rel2.json()["data"]["pickingTaskCode"]

        wh_h = await _staff_login(client, "WH-401")
        await client.post(
            f"/api/v1/fulfilment/picking/{pk1}/assign",
            headers=wh_h,
            json={"employeeId": "WH-411"},
        )
        await client.post(
            f"/api/v1/fulfilment/picking/{pk2}/assign",
            headers=wh_h,
            json={"employeeId": "WH-411"},
        )

        pkr_h = await _staff_login(client, "WH-411")
        await client.post(f"/api/v1/fulfilment/picking/{pk1}/start", headers=pkr_h)
        await client.post(f"/api/v1/fulfilment/picking/{pk2}/start", headers=pkr_h)
        my_picks = (await client.get("/api/v1/fulfilment/picking/my")).json()["data"]["items"]
        t1 = next(t for t in my_picks if t["taskCode"] == pk1)
        t2 = next(t for t in my_picks if t["taskCode"] == pk2)

        # Order 1: scan 2 units of item 1, short item 2 (cancel_item -> credit), complete
        await client.post(
            f"/api/v1/fulfilment/picking/{pk1}/scan",
            headers=pkr_h,
            json={"code": t1["lines"][0]["barcode"] or sku1_bar, "qty": 2},
        )
        sh1 = await client.post(
            f"/api/v1/fulfilment/picking/{pk1}/shortage",
            headers=pkr_h,
            json={"lineCode": t1["lines"][1]["lineCode"], "shortQty": 1, "reason": "Damaged shelf"},
        )
        assert sh1.status_code == 200
        assert sh1.json()["data"]["actionTaken"] == "cancel_item"
        pak1 = (
            await client.post(f"/api/v1/fulfilment/picking/{pk1}/complete", headers=pkr_h)
        ).json()["data"]["packingTaskCode"]

        # Order 2: scan item 1, complete
        await client.post(
            f"/api/v1/fulfilment/picking/{pk2}/scan",
            headers=pkr_h,
            json={"code": t2["lines"][0]["barcode"] or sku1_bar, "qty": 1},
        )
        pak2 = (
            await client.post(f"/api/v1/fulfilment/picking/{pk2}/complete", headers=pkr_h)
        ).json()["data"]["packingTaskCode"]

        # Multi-package on Order 1 (2 packages) + 1 package on Order 2
        wh_h = await _staff_login(client, "WH-401")
        await client.post(
            f"/api/v1/fulfilment/packing/{pak1}/assign",
            headers=wh_h,
            json={"employeeId": "WH-421"},
        )
        await client.post(
            f"/api/v1/fulfilment/packing/{pak2}/assign",
            headers=wh_h,
            json={"employeeId": "WH-421"},
        )
        pak_h = await _staff_login(client, "WH-421")
        await client.post(f"/api/v1/fulfilment/packing/{pak1}/start", headers=pak_h)
        await client.post(f"/api/v1/fulfilment/packing/{pak2}/start", headers=pak_h)

        await client.post(
            f"/api/v1/fulfilment/packing/{pak1}/packages",
            headers=pak_h,
            json={
                "packagingType": "Box S",
                "weightKg": 0.5,
                "items": [{"lineCode": t1["lines"][0]["lineCode"], "qty": 1}],
            },
        )
        p1_b = await client.post(
            f"/api/v1/fulfilment/packing/{pak1}/packages",
            headers=pak_h,
            json={
                "packagingType": "Paper bag",
                "weightKg": 0.4,
                "items": [{"lineCode": t1["lines"][0]["lineCode"], "qty": 1}],
            },
        )
        assert p1_b.status_code == 201
        lbl_b = await client.get(
            f"/api/v1/fulfilment/packing/{pak1}/packages/{p1_b.json()['data']['packageCode']}/label"
        )
        assert lbl_b.status_code == 200
        assert lbl_b.json()["data"]["packageOf"] == "2 of 2"

        await client.post(
            f"/api/v1/fulfilment/packing/{pak2}/packages",
            headers=pak_h,
            json={
                "packagingType": "Box S",
                "weightKg": 0.5,
                "items": [{"lineCode": t2["lines"][0]["lineCode"], "qty": 1}],
            },
        )

        done1 = (
            await client.post(f"/api/v1/fulfilment/packing/{pak1}/complete", headers=pak_h)
        ).json()["data"]
        done2 = (
            await client.post(f"/api/v1/fulfilment/packing/{pak2}/complete", headers=pak_h)
        ).json()["data"]
        # COD Order 1 finalPayablePaise reduced by shortage credit
        assert done1["creditPaise"] > 0
        assert done1["finalPayablePaise"] < orig_payable

        qc1, qc2 = done1["qcCode"], done2["qcCode"]
        wh_h = await _staff_login(client, "WH-401")
        await client.post(
            f"/api/v1/fulfilment/qc/{qc1}/assign", headers=wh_h, json={"employeeId": "WH-431"}
        )
        await client.post(
            f"/api/v1/fulfilment/qc/{qc2}/assign", headers=wh_h, json={"employeeId": "WH-431"}
        )

        # Two parallel QC passes -> different sequential invoice numbers, no duplicates
        async def _pass_qc(qc_code: str) -> str:
            async with AsyncClient(
                transport=client._transport, base_url=str(client.base_url)
            ) as qc_c:
                hdrs_q = await _staff_login(qc_c, "WH-431")
                res = await qc_c.post(
                    f"/api/v1/fulfilment/qc/{qc_code}/decide",
                    headers=hdrs_q,
                    json={"decision": "pass", "checks": [{"checkKey": "seal", "passed": True}]},
                )
                assert res.status_code == 200, res.text
                return str(res.json()["data"]["invoiceNo"])

        inv1, inv2 = await asyncio.gather(_pass_qc(qc1), _pass_qc(qc2))
        assert inv1 != inv2
        assert inv1.startswith("INV-") and inv2.startswith("INV-")
    finally:
        async with factory() as db:
            for oc in created_orders:
                await db.execute(delete(StockReservation).where(StockReservation.order_code == oc))
            await db.execute(
                update(StockLevel)
                .where(
                    (StockLevel.reserved > 0)
                    | (StockLevel.picked > 0)
                    | (StockLevel.packed > 0)
                    | (StockLevel.damaged > 0)
                )
                .values(reserved=0, picked=0, packed=0, damaged=0)
            )
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()
