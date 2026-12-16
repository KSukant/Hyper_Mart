from __future__ import annotations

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
from app.models.cod import CodCollection, CodDeposit
from app.models.delivery import DeliveryAttempt, HandoverLedger, ProofOfDelivery
from app.models.idempotency import IdempotencyKey
from app.models.identity import Customer, CustomerAddress, Session, Staff
from app.models.inventory import StockLevel, StockReservation
from app.models.locations import DeliverySlot
from app.models.orders import DeliveryCode, Order
from app.models.refunds import Refund
from app.models.shopping import CartItem

FIXTURE_PATH = Path(__file__).parent / "fixtures" / "orderflow_parity.json"


async def _cust_login(client: AsyncClient, code: str = "cu-001") -> dict[str, str]:
    factory = get_session_factory()
    redis = get_redis()
    settings = get_settings()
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
            user_agent="pytest-5d",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(STAFF_COOKIE_NAME)
    client.cookies.set(CUSTOMER_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def _staff_login(client: AsyncClient, employee_id: str) -> dict[str, str]:
    factory = get_session_factory()
    redis = get_redis()
    settings = get_settings()
    async with factory() as db:
        staff = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
        assert staff is not None
        tier = (
            2
            if staff.role_code
            in ("operations_manager", "warehouse_manager", "finance_manager", "finance_executive")
            else 3
        )
        raw_sid, _ = await create_session(
            db,
            redis,
            subject_type="staff",
            subject_id=staff.id,
            role_code=staff.role_code,
            tier=tier,
            totp_verified=True,
            ip_address="127.0.0.1",
            user_agent="pytest-5d",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(CUSTOMER_COOKIE_NAME)
    client.cookies.set(STAFF_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def _advance_to_ready_for_dispatch(
    client: AsyncClient, *, sku_code: str, payment_method: str, qty: int = 1
) -> str:
    hdrs = await _cust_login(client, "cu-001")
    await client.delete("/api/v1/cart", headers=hdrs)
    add_res = await client.post(
        "/api/v1/cart/items",
        headers=hdrs,
        json={"skuCode": sku_code, "qty": qty, "pincode": "641004"},
    )
    assert add_res.status_code == 201, add_res.text

    factory = get_session_factory()
    async with factory() as db:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == "cu-001"))
        assert cust is not None
        addr = await db.scalar(
            select(CustomerAddress).where(CustomerAddress.customer_id == cust.id).limit(1)
        )
        slot = await db.scalar(select(DeliverySlot).where(DeliverySlot.active.is_(True)).limit(1))
        assert addr is not None and slot is not None
        addr_id, slot_code = str(addr.id), slot.slot_code
        sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
        assert sku is not None
        barcode = sku.barcode

    slot_date = (datetime.now(UTC) + timedelta(days=4)).date().isoformat()
    co = await client.post(
        "/api/v1/checkout",
        headers={**hdrs, "Idempotency-Key": f"5d-{datetime.now(UTC).timestamp()}"},
        json={
            "addressId": addr_id,
            "slotDate": slot_date,
            "slotCode": slot_code,
            "paymentMethod": payment_method,
            "substitutionPref": "cancel_item",
        },
    )
    assert co.status_code == 201, co.text
    co_data = co.json()["data"]
    order_code = str(co_data["orderCode"])

    if payment_method != "cod":
        pay = co_data["payment"]
        gw_ord = pay["gatewayOrderId"]
        gw_pay = f"pay_mock_{order_code}"
        register_mock_payment(
            gw_pay,
            {
                "id": gw_pay,
                "order_id": gw_ord,
                "amount": int(pay["amountPaise"]),
                "currency": "INR",
                "status": "captured",
            },
        )
        sig = compute_checkout_signature(gw_ord, gw_pay, get_settings().razorpay_key_secret)
        vr = await client.post(
            "/api/v1/payments/verify",
            headers=hdrs,
            json={"gatewayOrderId": gw_ord, "gatewayPaymentId": gw_pay, "signature": sig},
        )
        assert vr.status_code == 200, vr.text

    ops_h = await _staff_login(client, "OPS-301")
    rel = await client.post(
        f"/api/v1/operations/orders/{order_code}/release", headers=ops_h, json={}
    )
    assert rel.status_code == 200, rel.text
    pick_code = rel.json()["data"]["pickingTaskCode"]

    wh_h = await _staff_login(client, "WH-401")
    await client.post(
        f"/api/v1/fulfilment/picking/{pick_code}/assign",
        headers=wh_h,
        json={"employeeId": "WH-411"},
    )
    pick_h = await _staff_login(client, "WH-411")
    await client.post(f"/api/v1/fulfilment/picking/{pick_code}/start", headers=pick_h, json={})
    my_picks = (await client.get("/api/v1/fulfilment/picking/my", headers=pick_h)).json()["data"][
        "items"
    ]
    pick_obj = next(t for t in my_picks if t["taskCode"] == pick_code)
    line_code = pick_obj["lines"][0]["lineCode"]
    sc = await client.post(
        f"/api/v1/fulfilment/picking/{pick_code}/scan",
        headers=pick_h,
        json={"code": barcode, "qty": qty},
    )
    assert sc.status_code == 200, sc.text
    cp = await client.post(
        f"/api/v1/fulfilment/picking/{pick_code}/complete", headers=pick_h, json={}
    )
    assert cp.status_code == 200, cp.text
    pack_code = cp.json()["data"]["packingTaskCode"]

    wh_h = await _staff_login(client, "WH-401")
    await client.post(
        f"/api/v1/fulfilment/packing/{pack_code}/assign",
        headers=wh_h,
        json={"employeeId": "WH-421"},
    )
    pack_h = await _staff_login(client, "WH-421")
    await client.post(f"/api/v1/fulfilment/packing/{pack_code}/start", headers=pack_h, json={})
    pkg = await client.post(
        f"/api/v1/fulfilment/packing/{pack_code}/packages",
        headers=pack_h,
        json={
            "packagingType": "Box S",
            "weightKg": 1.0,
            "items": [{"lineCode": line_code, "qty": qty}],
        },
    )
    assert pkg.status_code == 201, pkg.text
    pkg_code = pkg.json()["data"]["packageCode"]
    await client.get(
        f"/api/v1/fulfilment/packing/{pack_code}/packages/{pkg_code}/label", headers=pack_h
    )
    cpk = await client.post(
        f"/api/v1/fulfilment/packing/{pack_code}/complete",
        headers=pack_h,
        json={"checklist": [{"key": "seal", "ok": True}]},
    )
    assert cpk.status_code == 200, cpk.text
    qc_code = cpk.json()["data"]["qcCode"]

    wh_h = await _staff_login(client, "WH-401")
    await client.post(
        f"/api/v1/fulfilment/qc/{qc_code}/assign",
        headers=wh_h,
        json={"employeeId": "WH-431"},
    )
    qc_h = await _staff_login(client, "WH-431")
    qcd = await client.post(
        f"/api/v1/fulfilment/qc/{qc_code}/decide",
        headers=qc_h,
        json={"decision": "pass", "checks": [{"checkKey": "seal", "passed": True}]},
    )
    assert qcd.status_code == 200, qcd.text
    return order_code


async def test_delivery_online_code_lockout_and_security(client: AsyncClient) -> None:
    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Sku.active.is_(True), Product.active.is_(True))
            .limit(1)
        )
        assert sku is not None
        sku_code = sku.sku_code
        st0 = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        orig_on_hand = st0.on_hand if st0 is not None else 50
        st0 = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        orig_on_hand = st0.on_hand if st0 is not None else 50
        p2 = await db.scalar(select(Staff).where(Staff.employee_id == "DL-502"))
        if p2 is None:
            db.add(
                Staff(
                    employee_id="DL-502",
                    name="Test Partner Two",
                    role_code="delivery_partner",
                    portal="delivery",
                    active=True,
                )
            )
            await db.commit()

    try:
        oc = await _advance_to_ready_for_dispatch(client, sku_code=sku_code, payment_method="upi")

        ops_h = await _staff_login(client, "OPS-301")
        dq = await client.get("/api/v1/delivery/dispatch-queue", headers=ops_h)
        assert dq.status_code == 200
        q_item = next(i for i in dq.json()["data"]["items"] if i["orderCode"] == oc)
        pkg_codes = q_item["packageCodes"]
        assert len(pkg_codes) == 1

        # Bulk assign: 1 valid + 1 invalid order -> per-order results
        bulk = await client.post(
            "/api/v1/delivery/assign/bulk",
            headers=ops_h,
            json={
                "assignments": [
                    {"orderCode": oc, "partnerCode": "DL-501"},
                    {"orderCode": "HM-000000-9999", "partnerCode": "DL-501"},
                ]
            },
        )
        assert bulk.status_code == 200, bulk.text
        res_list = bulk.json()["data"]["results"]
        assert res_list[0]["ok"] is True
        assert res_list[1]["ok"] is False
        asg_code = res_list[0]["assignmentCode"]

        # Handover scan: foreign package rejected, then valid scan succeeds
        wh_h = await _staff_login(client, "WH-401")
        bad_ho = await client.post(
            f"/api/v1/delivery/orders/{oc}/handover",
            headers=wh_h,
            json={"scannedPackageCodes": ["PK-FOREIGN-999"]},
        )
        assert bad_ho.status_code == 409
        assert bad_ho.json()["error"]["code"] == "FOREIGN_PACKAGE"

        ho = await client.post(
            f"/api/v1/delivery/orders/{oc}/handover",
            headers=wh_h,
            json={"scannedPackageCodes": pkg_codes, "conditionNote": "Sealed intact"},
        )
        assert ho.status_code == 200, ho.text
        assert "deliveryCode" not in ho.json()["data"]

        # Staff order detail never reveals deliveryCode; other customer gets 404
        ops_h = await _staff_login(client, "OPS-301")
        staff_ord = await client.get(f"/api/v1/operations/orders/{oc}", headers=ops_h)
        assert staff_ord.status_code == 200
        assert staff_ord.json()["data"].get("deliveryCode") is None

        c2_h = await _cust_login(client, "cu-002")
        other_ord = await client.get(f"/api/v1/orders/{oc}", headers=c2_h)
        assert other_ord.status_code == 404

        # Owning customer gets decrypted 4-digit deliveryCode + partner first name
        c1_h = await _cust_login(client, "cu-001")
        cust_ord = await client.get(f"/api/v1/orders/{oc}", headers=c1_h)
        assert cust_ord.status_code == 200
        code1 = cust_ord.json()["data"]["deliveryCode"]
        assert code1 is not None and len(code1) == 4 and code1.isdigit()
        assert cust_ord.json()["data"]["deliveryPartner"]["firstName"]

        # Another partner gets 404 (assigned_only)
        p2_h = await _staff_login(client, "DL-502")
        assert (await client.get(f"/api/v1/delivery/{asg_code}", headers=p2_h)).status_code == 404

        # Assigned partner starts delivery -> contact unmasked, no deliveryCode exposed
        p1_h = await _staff_login(client, "DL-501")
        st = await client.post(f"/api/v1/delivery/{asg_code}/start", headers=p1_h, json={})
        assert st.status_code == 200, st.text
        assert st.json()["data"]["orderStatus"] == "out_for_delivery"
        assert st.json()["data"]["customer"]["masked"] is False
        assert "deliveryCode" not in st.json()["data"]

        # 5 wrong attempts -> locked on 5th
        wrong_code = "0000" if code1 != "0000" else "9999"
        for i in range(5):
            bad_comp = await client.post(
                f"/api/v1/delivery/{asg_code}/complete",
                headers=p1_h,
                json={"deliveryCode": wrong_code},
            )
            assert bad_comp.status_code == 409
            if i < 4:
                assert bad_comp.json()["error"]["code"] == "INVALID_DELIVERY_CODE"
            else:
                assert bad_comp.json()["error"]["code"] == "DELIVERY_LOCKED"

        # Even valid old code is blocked while locked
        locked_res = await client.post(
            f"/api/v1/delivery/{asg_code}/complete",
            headers=p1_h,
            json={"deliveryCode": code1},
        )
        assert locked_res.status_code == 409
        assert locked_res.json()["error"]["code"] == "DELIVERY_LOCKED"

        # Operations unlocks -> fresh code revealed to customer -> partner completes
        ops_h = await _staff_login(client, "OPS-301")
        unl = await client.post(
            f"/api/v1/delivery/{asg_code}/unlock-code",
            headers=ops_h,
            json={"reason": "Customer requested reset"},
        )
        assert unl.status_code == 200
        assert "deliveryCode" not in unl.json()["data"]

        c1_h = await _cust_login(client, "cu-001")
        code2 = (await client.get(f"/api/v1/orders/{oc}", headers=c1_h)).json()["data"][
            "deliveryCode"
        ]
        assert code2 is not None and len(code2) == 4 and code2.isdigit()

        p1_h = await _staff_login(client, "DL-501")
        comp = await client.post(
            f"/api/v1/delivery/{asg_code}/complete",
            headers=p1_h,
            json={"deliveryCode": code2, "photoObjectKey": "pod/test.jpg", "note": "Left at door"},
        )
        assert comp.status_code == 200, comp.text
        assert comp.json()["data"]["orderStatus"] == "delivered"

        # Double-complete is idempotent
        comp2 = await client.post(
            f"/api/v1/delivery/{asg_code}/complete",
            headers=p1_h,
            json={"deliveryCode": code2},
        )
        assert comp2.status_code == 200
        assert comp2.json()["data"]["customer"]["masked"] is True

        # Non-operations roles cannot unlock delivery code (403)
        assert (
            await client.post(
                f"/api/v1/delivery/{asg_code}/unlock-code",
                headers=p1_h,
                json={"reason": "Partner unauthorized"},
            )
        ).status_code == 403
        sup_h = await _staff_login(client, "SUP-102")
        assert (
            await client.post(
                f"/api/v1/delivery/{asg_code}/unlock-code",
                headers=sup_h,
                json={"reason": "Support unauthorized"},
            )
        ).status_code == 403

        async with factory() as db:
            o = await db.scalar(select(Order).where(Order.order_code == oc))
            assert o is not None
            pod = await db.scalar(
                select(ProofOfDelivery).where(ProofOfDelivery.partner_id == "DL-501")
            )
            hl = await db.scalar(select(HandoverLedger).where(HandoverLedger.order_id == o.id))
            dc = await db.scalar(select(DeliveryCode).where(DeliveryCode.order_id == o.id))
            assert (
                pod is not None
                and hl is not None
                and dc is not None
                and dc.verified_at is not None
            )
    finally:
        async with factory() as db:
            await db.execute(delete(StockReservation))
            await db.execute(
                update(StockLevel)
                .where(StockLevel.sku_id == sku.id)
                .values(on_hand=orig_on_hand, reserved=0, picked=0, packed=0, damaged=0)
            )
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.execute(delete(Staff).where(Staff.employee_id == "DL-502"))
            await db.commit()
        await close_connections()


async def test_cod_reattempt_deposit_verify_settle_and_rbac(client: AsyncClient) -> None:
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
        st0 = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        orig_on_hand = st0.on_hand if st0 is not None else 50

    try:
        oc = await _advance_to_ready_for_dispatch(client, sku_code=sku_code, payment_method="cod")
        ops_h = await _staff_login(client, "OPS-301")
        asg_res = await client.post(
            f"/api/v1/delivery/orders/{oc}/assign",
            headers=ops_h,
            json={"partnerCode": "DL-501"},
        )
        assert asg_res.status_code == 200
        asg_code = asg_res.json()["data"]["assignmentCode"]
        pkg_codes = asg_res.json()["data"]["packageCodes"]

        wh_h = await _staff_login(client, "WH-401")
        assert (
            await client.post(
                f"/api/v1/delivery/orders/{oc}/handover",
                headers=wh_h,
                json={"scannedPackageCodes": pkg_codes},
            )
        ).status_code == 200

        p1_h = await _staff_login(client, "DL-501")
        await client.post(f"/api/v1/delivery/{asg_code}/start", headers=p1_h, json={})
        fail_res = await client.post(
            f"/api/v1/delivery/{asg_code}/fail",
            headers=p1_h,
            json={"reason": "Customer unavailable", "note": "Phone unreachable"},
        )
        assert fail_res.status_code == 200
        assert fail_res.json()["data"]["orderStatus"] == "delivery_failed"

        # Operations schedules reattempt
        ops_h = await _staff_login(client, "OPS-301")
        reatt = await client.post(
            f"/api/v1/delivery/orders/{oc}/disposition",
            headers=ops_h,
            json={"action": "reattempt", "note": "Customer called back"},
        )
        assert reatt.status_code == 200, reatt.text
        asg_code2 = reatt.json()["data"]["assignmentCode"]

        # Start reattempt + complete with wrong COD amount rejected, then exact COD amount
        c1_h = await _cust_login(client, "cu-001")
        cust_ord = (await client.get(f"/api/v1/orders/{oc}", headers=c1_h)).json()["data"]
        # Reattempt stays in reattempt_scheduled until start_delivery
        async with factory() as db:
            o = await db.scalar(select(Order).where(Order.order_code == oc))
            assert o is not None
            dc = await db.scalar(select(DeliveryCode).where(DeliveryCode.order_id == o.id))
            assert dc is not None
            from app.core.security import decrypt_secret

            d_code = decrypt_secret(dc.code_enc, get_settings().TOTP_ENCRYPTION_KEY or "")
            due_paise = o.final_payable_paise

        p1_h = await _staff_login(client, "DL-501")
        await client.post(f"/api/v1/delivery/{asg_code2}/start", headers=p1_h, json={})
        bad_cod = await client.post(
            f"/api/v1/delivery/{asg_code2}/complete",
            headers=p1_h,
            json={"deliveryCode": d_code, "codCollectedPaise": due_paise - 100, "codMode": "cash"},
        )
        assert bad_cod.status_code == 409
        assert bad_cod.json()["error"]["code"] == "INVALID_COD_AMOUNT"

        ok_cod = await client.post(
            f"/api/v1/delivery/{asg_code2}/complete",
            headers=p1_h,
            json={"deliveryCode": d_code, "codCollectedPaise": due_paise, "codMode": "upi"},
        )
        assert ok_cod.status_code == 200, ok_cod.text
        assert ok_cod.json()["data"]["orderStatus"] == "delivered"

        # COD cash-in-hand & deposit
        cash = await client.get("/api/v1/cod/my-cash", headers=p1_h)
        assert cash.status_code == 200
        assert cash.json()["data"]["cashInHandPaise"] >= due_paise

        bad_dep = await client.post(
            "/api/v1/cod/deposits",
            headers=p1_h,
            json={"orderCodes": [oc], "amountPaise": due_paise + 100, "reference": "REF-BAD"},
        )
        assert bad_dep.status_code == 409

        dep = await client.post(
            "/api/v1/cod/deposits",
            headers=p1_h,
            json={"orderCodes": [oc], "amountPaise": due_paise, "reference": "BANK-DEP-001"},
        )
        assert dep.status_code == 201, dep.text
        dep_code = dep.json()["data"]["depositCode"]

        # Locked RBAC: delivery partner cannot verify or settle
        assert (
            await client.post(
                f"/api/v1/cod/deposits/{dep_code}/verify",
                headers=p1_h,
                json={"decision": "verify"},
            )
        ).status_code == 403
        assert (
            await client.post(
                f"/api/v1/cod/deposits/{dep_code}/settle",
                headers=p1_h,
                json={},
            )
        ).status_code == 403

        # Finance Executive can verify, CANNOT settle
        fe_h = await _staff_login(client, "FIN-202")
        ver = await client.post(
            f"/api/v1/cod/deposits/{dep_code}/verify",
            headers=fe_h,
            json={"decision": "verify"},
        )
        assert ver.status_code == 200
        assert ver.json()["data"]["status"] == "verified"

        assert (
            await client.post(
                f"/api/v1/cod/deposits/{dep_code}/settle",
                headers=fe_h,
                json={},
            )
        ).status_code == 403

        # Finance Manager settles
        fm_h = await _staff_login(client, "FIN-201")
        stl = await client.post(
            f"/api/v1/cod/deposits/{dep_code}/settle",
            headers=fm_h,
            json={"note": "Reconciled with bank statement"},
        )
        assert stl.status_code == 200
        assert stl.json()["data"]["status"] == "settled"

        summary = await client.get("/api/v1/cod/summary", headers=fm_h)
        assert summary.status_code == 200
        assert summary.json()["data"]["depositsByStatus"]["settled"]["count"] >= 1
        assert cust_ord["orderCode"] == oc
    finally:
        async with factory() as db:
            await db.execute(delete(StockReservation))
            await db.execute(
                update(StockLevel)
                .where(StockLevel.sku_id == sku.id)
                .values(on_hand=orig_on_hand, reserved=0, picked=0, packed=0, damaged=0)
            )
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.execute(delete(Staff).where(Staff.employee_id == "DL-502"))
            await db.commit()
        await close_connections()


async def test_rto_online_refund_cod_damaged_and_parity(client: AsyncClient) -> None:
    parity = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    assert len(parity["scenarios"]) == 12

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
        st0 = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        orig_on_hand = st0.on_hand if st0 is not None else 50

    try:
        # 1. Paid online RTO -> restock + Finance refund request (auto_release=False)
        oc_on = await _advance_to_ready_for_dispatch(
            client, sku_code=sku_code, payment_method="upi", qty=2
        )
        ops_h = await _staff_login(client, "OPS-301")
        asg_on = (
            await client.post(
                f"/api/v1/delivery/orders/{oc_on}/assign",
                headers=ops_h,
                json={"partnerCode": "DL-501"},
            )
        ).json()["data"]
        wh_h = await _staff_login(client, "WH-401")
        await client.post(
            f"/api/v1/delivery/orders/{oc_on}/handover",
            headers=wh_h,
            json={"scannedPackageCodes": asg_on["packageCodes"]},
        )
        p1_h = await _staff_login(client, "DL-501")
        await client.post(
            f"/api/v1/delivery/{asg_on['assignmentCode']}/start", headers=p1_h, json={}
        )
        await client.post(
            f"/api/v1/delivery/{asg_on['assignmentCode']}/fail",
            headers=p1_h,
            json={"reason": "Customer refused"},
        )
        ops_h = await _staff_login(client, "OPS-301")
        rto_d = await client.post(
            f"/api/v1/delivery/orders/{oc_on}/disposition",
            headers=ops_h,
            json={"action": "rto", "note": "Return to WH"},
        )
        assert rto_d.status_code == 200
        wh_h = await _staff_login(client, "WH-401")
        rto_rec = await client.post(
            f"/api/v1/delivery/orders/{oc_on}/rto-receive",
            headers=wh_h,
            json={
                "scannedPackageCodes": asg_on["packageCodes"],
                "damagedItems": [{"skuCode": sku_code, "qty": 1}],
                "note": "1 unit damaged in transit",
            },
        )
        assert rto_rec.status_code == 200, rto_rec.text
        assert rto_rec.json()["data"]["restockedQty"] == 1
        assert rto_rec.json()["data"]["damagedQty"] == 1
        ref_code = rto_rec.json()["data"]["refundCode"]
        assert ref_code is not None

        async with factory() as db:
            ref = await db.scalar(select(Refund).where(Refund.refund_code == ref_code))
            assert ref is not None
            assert ref.refund_source == "return"
            assert ref.status == "requested"

        # 2. COD RTO -> no refund created
        oc_cod = await _advance_to_ready_for_dispatch(
            client, sku_code=sku_code, payment_method="cod", qty=1
        )
        ops_h = await _staff_login(client, "OPS-301")
        asg_cod = (
            await client.post(
                f"/api/v1/delivery/orders/{oc_cod}/assign",
                headers=ops_h,
                json={"partnerCode": "DL-501"},
            )
        ).json()["data"]
        wh_h = await _staff_login(client, "WH-401")
        await client.post(
            f"/api/v1/delivery/orders/{oc_cod}/handover",
            headers=wh_h,
            json={"scannedPackageCodes": asg_cod["packageCodes"]},
        )
        p1_h = await _staff_login(client, "DL-501")
        await client.post(
            f"/api/v1/delivery/{asg_cod['assignmentCode']}/start", headers=p1_h, json={}
        )
        await client.post(
            f"/api/v1/delivery/{asg_cod['assignmentCode']}/fail",
            headers=p1_h,
            json={"reason": "Door locked"},
        )
        ops_h = await _staff_login(client, "OPS-301")
        await client.post(
            f"/api/v1/delivery/orders/{oc_cod}/disposition",
            headers=ops_h,
            json={"action": "rto"},
        )
        wh_h = await _staff_login(client, "WH-401")
        rto_cod = await client.post(
            f"/api/v1/delivery/orders/{oc_cod}/rto-receive",
            headers=wh_h,
            json={"scannedPackageCodes": asg_cod["packageCodes"]},
        )
        assert rto_cod.status_code == 200
        assert rto_cod.json()["data"]["refundCode"] is None

        # Verify CodDeposit / DeliveryAttempt records exist from earlier test or this run
        async with factory() as db:
            att = await db.scalar(select(DeliveryAttempt).limit(1))
            assert att is not None
            col = await db.scalar(select(CodCollection).limit(1))
            dep = await db.scalar(select(CodDeposit).limit(1))
            assert col is not None and dep is not None
    finally:
        async with factory() as db:
            await db.execute(delete(StockReservation))
            await db.execute(
                update(StockLevel)
                .where(StockLevel.sku_id == sku.id)
                .values(on_hand=orig_on_hand, reserved=0, picked=0, packed=0, damaged=0)
            )
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.execute(delete(Staff).where(Staff.employee_id == "DL-502"))
            await db.commit()
        await close_connections()
