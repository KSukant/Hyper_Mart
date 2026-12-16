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
from app.models.idempotency import IdempotencyKey
from app.models.identity import Customer, CustomerAddress, Session, Staff
from app.models.inventory import StockLevel, StockMovement, StockReservation
from app.models.locations import DeliverySlot
from app.models.orders import Order, OrderItem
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
            user_agent="pytest-5e",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(STAFF_COOKIE_NAME)
    client.cookies.set(CUSTOMER_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def _staff_login(client: AsyncClient, emp_id: str) -> dict[str, str]:
    factory = get_session_factory()
    redis = get_redis()
    settings = get_settings()
    async with factory() as db:
        st = await db.scalar(select(Staff).where(Staff.employee_id == emp_id))
        assert st is not None
        tier = 1 if st.role_code in ("super_admin", "finance_manager") else 2
        raw_sid, _ = await create_session(
            db,
            redis,
            subject_type="staff",
            subject_id=st.id,
            role_code=st.role_code,
            tier=tier,
            totp_verified=True,
            ip_address="127.0.0.1",
            user_agent="pytest-5e",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(CUSTOMER_COOKIE_NAME)
    client.cookies.set(STAFF_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def _deliver_order(
    client: AsyncClient, *, sku_code: str, payment_method: str = "upi", qty: int = 1
) -> tuple[str, str]:
    """Deliver an order end-to-end and return (orderCode, lineCode)."""
    hdrs = await _cust_login(client, "cu-001")
    await client.delete("/api/v1/cart", headers=hdrs)
    assert (
        await client.post(
            "/api/v1/cart/items",
            headers=hdrs,
            json={"skuCode": sku_code, "qty": qty, "pincode": "641004"},
        )
    ).status_code == 201

    factory = get_session_factory()
    async with factory() as db:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == "cu-001"))
        assert cust is not None
        addr = await db.scalar(
            select(CustomerAddress).where(
                CustomerAddress.customer_id == cust.id, CustomerAddress.pincode == "641004"
            )
        )
        slot = await db.scalar(
            select(DeliverySlot)
            .where(DeliverySlot.active.is_(True))
            .order_by(DeliverySlot.slot_code.asc())
            .limit(1)
        )
        sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
        assert addr is not None and slot is not None and sku is not None
        addr_id, slot_code, barcode = str(addr.id), slot.slot_code, sku.barcode

    co = await client.post(
        "/api/v1/checkout",
        headers={**hdrs, "Idempotency-Key": f"5e-{datetime.now(UTC).timestamp()}"},
        json={
            "addressId": addr_id,
            "slotDate": (datetime.now(UTC) + timedelta(days=5)).date().isoformat(),
            "slotCode": slot_code,
            "paymentMethod": payment_method,
            "substitutionPref": "cancel_item",
        },
    )
    assert co.status_code == 201, co.text
    co_data = co.json()["data"]
    oc = str(co_data["orderCode"])

    if payment_method != "cod":
        pay = co_data["payment"]
        gw_ord = pay["gatewayOrderId"]
        gw_pay = f"pay_5e_{oc}"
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
        assert (
            await client.post(
                "/api/v1/payments/verify",
                headers=hdrs,
                json={"gatewayOrderId": gw_ord, "gatewayPaymentId": gw_pay, "signature": sig},
            )
        ).status_code == 200

    ops_h = await _staff_login(client, "OPS-301")
    rel = await client.post(f"/api/v1/operations/orders/{oc}/release", headers=ops_h, json={})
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
    line_code = next(t for t in my_picks if t["taskCode"] == pick_code)["lines"][0]["lineCode"]
    await client.post(
        f"/api/v1/fulfilment/picking/{pick_code}/scan",
        headers=pick_h,
        json={"code": barcode, "qty": qty},
    )
    cp = await client.post(
        f"/api/v1/fulfilment/picking/{pick_code}/complete", headers=pick_h, json={}
    )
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
    pkg_code = pkg.json()["data"]["packageCode"]
    await client.get(
        f"/api/v1/fulfilment/packing/{pack_code}/packages/{pkg_code}/label", headers=pack_h
    )
    cpk = await client.post(
        f"/api/v1/fulfilment/packing/{pack_code}/complete",
        headers=pack_h,
        json={"checklist": [{"key": "seal", "ok": True}]},
    )
    qc_code = cpk.json()["data"]["qcCode"]

    wh_h = await _staff_login(client, "WH-401")
    await client.post(
        f"/api/v1/fulfilment/qc/{qc_code}/assign",
        headers=wh_h,
        json={"employeeId": "WH-431"},
    )
    qc_h = await _staff_login(client, "WH-431")
    assert (
        await client.post(
            f"/api/v1/fulfilment/qc/{qc_code}/decide",
            headers=qc_h,
            json={"decision": "pass", "checks": [{"checkKey": "seal", "passed": True}]},
        )
    ).status_code == 200

    ops_h = await _staff_login(client, "OPS-301")
    asg = (
        await client.post(
            f"/api/v1/delivery/orders/{oc}/assign",
            headers=ops_h,
            json={"partnerCode": "DL-501"},
        )
    ).json()["data"]
    wh_h = await _staff_login(client, "WH-401")
    await client.post(
        f"/api/v1/delivery/orders/{oc}/handover",
        headers=wh_h,
        json={"scannedPackageCodes": asg["packageCodes"]},
    )
    c1_h = await _cust_login(client, "cu-001")
    d_code = (await client.get(f"/api/v1/orders/{oc}", headers=c1_h)).json()["data"]["deliveryCode"]
    p1_h = await _staff_login(client, "DL-501")
    await client.post(f"/api/v1/delivery/{asg['assignmentCode']}/start", headers=p1_h, json={})
    async with factory() as db:
        o = await db.scalar(select(Order).where(Order.order_code == oc))
        assert o is not None
        due = o.final_payable_paise
    comp = await client.post(
        f"/api/v1/delivery/{asg['assignmentCode']}/complete",
        headers=p1_h,
        json={
            "deliveryCode": d_code,
            "codCollectedPaise": due if payment_method == "cod" else None,
            "codMode": "cash" if payment_method == "cod" else None,
        },
    )
    assert comp.status_code == 200, comp.text
    return oc, line_code


async def test_return_eligibility_windows_fresh_complaint_and_isolation(
    client: AsyncClient,
) -> None:
    factory = get_session_factory()
    async with factory() as db:
        fashion_sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(
                Sku.active.is_(True),
                Product.active.is_(True),
                Product.return_policy_code == "rp-fashion",
                ~Product.handling.contains(["chilled"]),
                ~Product.handling.contains(["heavy"]),
            )
            .limit(1)
        )
        fresh_sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(
                Sku.active.is_(True),
                Product.active.is_(True),
                Product.return_policy_code.in_(("rp-fresh", "rp-perishable")),
                ~Product.handling.contains(["chilled"]),
                ~Product.handling.contains(["heavy"]),
            )
            .limit(1)
        )
        assert fashion_sku is not None and fresh_sku is not None
        fash_code, fresh_code = fashion_sku.sku_code, fresh_sku.sku_code
        st_f = await db.scalar(select(StockLevel).where(StockLevel.sku_id == fashion_sku.id))
        st_fr = await db.scalar(select(StockLevel).where(StockLevel.sku_id == fresh_sku.id))
        orig_f = st_f.on_hand if st_f else 50
        orig_fr = st_fr.on_hand if st_fr else 50

    try:
        # 1. Fresh produce -> complaintOnly=True -> creates SupportCase instead of Return
        oc_fr, lc_fr = await _deliver_order(client, sku_code=fresh_code, payment_method="upi")
        c1_h = await _cust_login(client, "cu-001")
        elig_fr = await client.get(f"/api/v1/orders/{oc_fr}/return-eligibility", headers=c1_h)
        assert elig_fr.status_code == 200
        assert elig_fr.json()["data"]["items"][0]["complaintOnly"] is True
        assert elig_fr.json()["data"]["items"][0]["eligible"] is False

        req_fr = await client.post(
            "/api/v1/returns",
            headers=c1_h,
            json={
                "orderCode": oc_fr,
                "items": [{"lineCode": lc_fr, "qty": 1}],
                "reason": "Bruised tomatoes",
                "evidenceObjectKey": "complaints/photo1.jpg",
            },
        )
        assert req_fr.status_code == 201, req_fr.text
        assert req_fr.json()["data"]["kind"] == "support_case"
        assert req_fr.json()["data"]["category"] == "quality_complaint"

        # 2. Fashion inside window -> eligible; other customer gets 404; expired window rejected
        oc_f, lc_f = await _deliver_order(client, sku_code=fash_code, payment_method="upi")
        c1_h = await _cust_login(client, "cu-001")
        elig_f = await client.get(f"/api/v1/orders/{oc_f}/return-eligibility", headers=c1_h)
        assert elig_f.json()["data"]["items"][0]["eligible"] is True

        c2_h = await _cust_login(client, "cu-002")
        assert (
            await client.get(f"/api/v1/orders/{oc_f}/return-eligibility", headers=c2_h)
        ).status_code == 404

        # Past return window -> RETURN_WINDOW_EXPIRED
        import pytest

        from app.core.errors import AppError
        from app.services.returns_service import create_return_request

        async with factory() as db:
            cust = await db.scalar(select(Customer).where(Customer.customer_code == "cu-001"))
            assert cust is not None
            with pytest.raises(AppError) as exc_info:
                await create_return_request(
                    db,
                    customer_id=cust.id,
                    customer_code=cust.customer_code,
                    order_code=oc_f,
                    items=[{"lineCode": lc_f, "qty": 1}],
                    reason="Size mismatch",
                    notes=None,
                    evidence_object_key=None,
                    now=datetime.now(UTC) + timedelta(days=10),
                )
            assert exc_info.value.code == "RETURN_WINDOW_EXPIRED"
    finally:
        async with factory() as db:
            await db.execute(delete(StockReservation))
            await db.execute(
                update(StockLevel)
                .where(StockLevel.sku_id == fashion_sku.id)
                .values(on_hand=orig_f, reserved=0, picked=0, packed=0, damaged=0)
            )
            await db.execute(
                update(StockLevel)
                .where(StockLevel.sku_id == fresh_sku.id)
                .values(on_hand=orig_fr, reserved=0, picked=0, packed=0, damaged=0)
            )
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


async def test_return_full_flow_restock_sealed_serial_and_two_step_refund(
    client: AsyncClient,
) -> None:
    factory = get_session_factory()
    async with factory() as db:
        fash_sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(
                Sku.active.is_(True),
                Product.active.is_(True),
                Product.return_policy_code == "rp-fashion",
                ~Product.handling.contains(["chilled"]),
                ~Product.handling.contains(["heavy"]),
            )
            .limit(1)
        )
        beauty_sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(
                Sku.active.is_(True),
                Product.active.is_(True),
                Product.return_policy_code == "rp-beauty-sealed",
                ~Product.handling.contains(["chilled"]),
                ~Product.handling.contains(["heavy"]),
            )
            .limit(1)
        )
        assert fash_sku is not None and beauty_sku is not None
        fash_code, bty_code = fash_sku.sku_code, beauty_sku.sku_code
        st_f = await db.scalar(select(StockLevel).where(StockLevel.sku_id == fash_sku.id))
        st_b = await db.scalar(select(StockLevel).where(StockLevel.sku_id == beauty_sku.id))
        orig_f = st_f.on_hand if st_f else 50
        orig_b = st_b.on_hand if st_b else 50

    try:
        # 1. Good fashion return -> restock -> Finance two-step approve & release
        oc1, lc1 = await _deliver_order(client, sku_code=fash_code, payment_method="upi")
        c1_h = await _cust_login(client, "cu-001")
        ret1 = await client.post(
            "/api/v1/returns",
            headers=c1_h,
            json={"orderCode": oc1, "items": [{"lineCode": lc1, "qty": 1}], "reason": "Wrong fit"},
        )
        assert ret1.status_code == 201
        ret_code1 = ret1.json()["data"]["returnCode"]

        # Other customer gets 404
        c2_h = await _cust_login(client, "cu-002")
        assert (
            await client.get(f"/api/v1/returns/my/{ret_code1}", headers=c2_h)
        ).status_code == 404

        sup_h = await _staff_login(client, "SUP-102")
        assert (
            await client.post(
                f"/api/v1/returns/{ret_code1}/decide",
                headers=sup_h,
                json={"decision": "approve"},
            )
        ).status_code == 200

        ops_h = await _staff_login(client, "OPS-301")
        assert (
            await client.post(
                f"/api/v1/returns/{ret_code1}/assign-pickup",
                headers=ops_h,
                json={"partnerCode": "DL-501"},
            )
        ).status_code == 200

        p1_h = await _staff_login(client, "DL-501")
        assert (
            await client.post(
                f"/api/v1/returns/{ret_code1}/pickup",
                headers=p1_h,
                json={"outcome": "collected", "note": "Sealed bag"},
            )
        ).status_code == 200
        assert (
            await client.post(
                f"/api/v1/returns/{ret_code1}/handover-warehouse",
                headers=p1_h,
            )
        ).status_code == 200

        qc_h = await _staff_login(client, "WH-431")
        insp = await client.post(
            f"/api/v1/returns/{ret_code1}/inspect",
            headers=qc_h,
            json={"items": [{"lineCode": lc1, "condition": "good", "tagsIntact": True}]},
        )
        assert insp.status_code == 200, insp.text
        assert insp.json()["data"]["status"] == "inspected_accepted"
        ref_code = insp.json()["data"]["refundCode"]
        assert ref_code is not None

        # Finance Executive prepares; CANNOT approve or release (403); Support CANNOT release (403)
        fe_h = await _staff_login(client, "FIN-202")
        assert (
            await client.post(f"/api/v1/refunds/{ref_code}/prepare", headers=fe_h, json={})
        ).status_code == 200
        assert (
            await client.post(
                f"/api/v1/refunds/{ref_code}/decide", headers=fe_h, json={"decision": "approve"}
            )
        ).status_code == 403
        assert (
            await client.post(f"/api/v1/refunds/{ref_code}/release", headers=fe_h, json={})
        ).status_code == 403
        sup_h = await _staff_login(client, "SUP-102")
        assert (
            await client.post(f"/api/v1/refunds/{ref_code}/release", headers=sup_h, json={})
        ).status_code == 403

        # Finance Manager approves & releases (double release is idempotent)
        fm_h = await _staff_login(client, "FIN-201")
        assert (
            await client.post(
                f"/api/v1/refunds/{ref_code}/decide", headers=fm_h, json={"decision": "approve"}
            )
        ).status_code == 200
        rel1 = await client.post(f"/api/v1/refunds/{ref_code}/release", headers=fm_h, json={})
        assert rel1.status_code == 200, rel1.text
        assert rel1.json()["data"]["status"] == "successful"
        rel2 = await client.post(f"/api/v1/refunds/{ref_code}/release", headers=fm_h, json={})
        assert rel2.status_code == 200

        # Customer sees refund status in order detail
        c1_h = await _cust_login(client, "cu-001")
        ord_d = (await client.get(f"/api/v1/orders/{oc1}", headers=c1_h)).json()["data"]
        assert any(
            r["refundCode"] == ref_code and r["status"] == "successful" for r in ord_d["refunds"]
        )

        # 2. Beauty opened (sealed=False) -> rejected at inspection, NO refund created
        oc2, lc2 = await _deliver_order(client, sku_code=bty_code, payment_method="upi")
        c1_h = await _cust_login(client, "cu-001")
        ret2 = (
            await client.post(
                "/api/v1/returns",
                headers=c1_h,
                json={
                    "orderCode": oc2,
                    "items": [{"lineCode": lc2, "qty": 1}],
                    "reason": "Allergy",
                },
            )
        ).json()["data"]["returnCode"]
        sup_h = await _staff_login(client, "SUP-102")
        await client.post(
            f"/api/v1/returns/{ret2}/decide", headers=sup_h, json={"decision": "approve"}
        )
        ops_h = await _staff_login(client, "OPS-301")
        await client.post(
            f"/api/v1/returns/{ret2}/assign-pickup", headers=ops_h, json={"partnerCode": "DL-501"}
        )
        p1_h = await _staff_login(client, "DL-501")
        await client.post(
            f"/api/v1/returns/{ret2}/pickup", headers=p1_h, json={"outcome": "collected"}
        )
        await client.post(f"/api/v1/returns/{ret2}/handover-warehouse", headers=p1_h)
        qc_h = await _staff_login(client, "WH-431")
        insp2 = await client.post(
            f"/api/v1/returns/{ret2}/inspect",
            headers=qc_h,
            json={"items": [{"lineCode": lc2, "condition": "good", "sealed": False}]},
        )
        assert insp2.status_code == 200
        assert insp2.json()["data"]["status"] == "rejected"
        assert insp2.json()["data"]["refundCode"] is None
    finally:
        async with factory() as db:
            await db.execute(delete(StockReservation))
            await db.execute(
                update(StockLevel)
                .where(StockLevel.sku_id == fash_sku.id)
                .values(on_hand=orig_f, reserved=0, picked=0, packed=0, damaged=0)
            )
            await db.execute(
                update(StockLevel)
                .where(StockLevel.sku_id == beauty_sku.id)
                .values(on_hand=orig_b, reserved=0, picked=0, packed=0, damaged=0)
            )
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


async def test_support_cases_internal_notes_cod_manual_payout_and_parity(
    client: AsyncClient,
) -> None:
    parity = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    assert len(parity["scenarios"]) == 18

    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(
                Sku.active.is_(True),
                Product.active.is_(True),
                Product.cod_allowed.is_(True),
                ~Product.handling.contains(["chilled"]),
                ~Product.handling.contains(["heavy"]),
            )
            .limit(1)
        )
        assert sku is not None
        sku_code = sku.sku_code
        st0 = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        orig_on_hand = st0.on_hand if st0 else 50

    try:
        oc, _ = await _deliver_order(client, sku_code=sku_code, payment_method="cod")
        c1_h = await _cust_login(client, "cu-001")
        cs = await client.post(
            "/api/v1/support/cases",
            headers=c1_h,
            json={
                "orderCode": oc,
                "category": "damaged_item",
                "message": "Pack was torn on arrival",
            },
        )
        assert cs.status_code == 201, cs.text
        case_code = cs.json()["data"]["caseCode"]

        # Other customer gets 404
        c2_h = await _cust_login(client, "cu-002")
        assert (
            await client.get(f"/api/v1/support/cases/my/{case_code}", headers=c2_h)
        ).status_code == 404

        # Support agent adds internal note + public reply; customer sees public reply only
        sup_h = await _staff_login(client, "SUP-102")
        await client.post(
            f"/api/v1/support/cases/{case_code}/reply",
            headers=sup_h,
            json={"body": "INTERNAL: verify photo", "internal": True},
        )
        await client.post(
            f"/api/v1/support/cases/{case_code}/reply",
            headers=sup_h,
            json={"body": "We are reviewing your case", "internal": False},
        )
        c1_h = await _cust_login(client, "cu-001")
        c_det = (await client.get(f"/api/v1/support/cases/my/{case_code}", headers=c1_h)).json()[
            "data"
        ]
        assert all("INTERNAL" not in m["body"] for m in c_det["messages"])
        assert any("reviewing" in m["body"] for m in c_det["messages"])

        # Escalate + request COD refund
        sup_h = await _staff_login(client, "SUP-102")
        esc = await client.post(
            f"/api/v1/support/cases/{case_code}/escalate",
            headers=sup_h,
            json={"reason": "Customer requested supervisor"},
        )
        assert esc.status_code == 200
        assert esc.json()["data"]["status"] == "routed"

        req_ref = await client.post(
            f"/api/v1/support/cases/{case_code}/request-refund",
            headers=sup_h,
            json={"amountPaise": 5000, "reason": "Goodwill compensation"},
        )
        assert req_ref.status_code == 200, req_ref.text
        ref_code = req_ref.json()["data"]["refundCode"]

        # COD refund: prepare encrypted payout -> reveal audited -> release requires UTR
        fe_h = await _staff_login(client, "FIN-202")
        prep = await client.post(
            f"/api/v1/refunds/{ref_code}/prepare",
            headers=fe_h,
            json={"payoutUpiId": "priya@okicici", "note": "Verified UPI"},
        )
        assert prep.status_code == 200
        assert prep.json()["data"]["hasPayoutDetails"] is True
        assert "priya@okicici" not in json.dumps(prep.json())

        fm_h = await _staff_login(client, "FIN-201")
        rev = await client.post(
            f"/api/v1/refunds/{ref_code}/reveal-payout",
            headers=fm_h,
            json={"reason": "Manual NEFT/UPI payout"},
        )
        assert rev.status_code == 200
        assert rev.json()["data"]["payoutDetails"] == "priya@okicici"

        await client.post(
            f"/api/v1/refunds/{ref_code}/decide", headers=fm_h, json={"decision": "approve"}
        )
        assert (
            await client.post(f"/api/v1/refunds/{ref_code}/release", headers=fm_h, json={})
        ).status_code == 422
        rel = await client.post(
            f"/api/v1/refunds/{ref_code}/release",
            headers=fm_h,
            json={"utrReference": "UTR2612160001"},
        )
        assert rel.status_code == 200
        assert rel.json()["data"]["status"] == "successful"
        assert rel.json()["data"]["gatewayRefundId"] == "UTR2612160001"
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
            await db.commit()
        await close_connections()


async def test_5e_fixups_sources_separation_damaged_and_serial(client: AsyncClient) -> None:
    """Verify goodwill source in Finance queue, separation setting, damaged stock, serial check."""
    from app.models.governance import Setting

    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(
                Sku.active.is_(True),
                Product.active.is_(True),
                Product.return_policy_code == "rp-fashion",
                ~Product.handling.contains(["chilled"]),
                ~Product.handling.contains(["heavy"]),
            )
            .limit(1)
        )
        assert sku is not None
        sku_code = sku.sku_code
        st0 = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        orig_on_hand = st0.on_hand if st0 else 50

    try:
        # 1. Support goodwill refund -> shows source="goodwill" in Finance queue & separation
        oc, lc = await _deliver_order(client, sku_code=sku_code, payment_method="upi")
        c1_h = await _cust_login(client, "cu-001")
        cs = await client.post(
            "/api/v1/support/cases",
            headers=c1_h,
            json={"orderCode": oc, "category": "other", "message": "Late delivery"},
        )
        case_code = cs.json()["data"]["caseCode"]

        sup_h = await _staff_login(client, "SUP-102")
        req_ref = await client.post(
            f"/api/v1/support/cases/{case_code}/request-refund",
            headers=sup_h,
            json={"amountPaise": 2500, "reason": "Goodwill credit"},
        )
        assert req_ref.status_code == 200
        ref_code = req_ref.json()["data"]["refundCode"]

        fm_h = await _staff_login(client, "FIN-201")
        q = await client.get("/api/v1/refunds?source=goodwill", headers=fm_h)
        assert q.status_code == 200
        assert any(
            i["refundCode"] == ref_code and i["refundSource"] == "goodwill"
            for i in q.json()["data"]["items"]
        )

        # Enable separation of duties -> same approver cannot release (403 SAME_APPROVER)
        async with factory() as db:
            db.add(
                Setting(
                    key="finance.require_different_approver",
                    value_type="boolean",
                    value_json=True,
                )
            )
            await db.commit()

        await client.post(
            f"/api/v1/refunds/{ref_code}/decide", headers=fm_h, json={"decision": "approve"}
        )
        same_err = await client.post(f"/api/v1/refunds/{ref_code}/release", headers=fm_h, json={})
        assert same_err.status_code == 403
        assert same_err.json()["error"]["code"] == "SAME_APPROVER"

        # Disable separation -> release succeeds
        async with factory() as db:
            await db.execute(
                delete(Setting).where(Setting.key == "finance.require_different_approver")
            )
            await db.commit()
        assert (
            await client.post(f"/api/v1/refunds/{ref_code}/release", headers=fm_h, json={})
        ).status_code == 200

        # 2. Return inspection: damaged -> StockLevel.damaged += 1; serial mismatch -> rejected
        c1_h = await _cust_login(client, "cu-001")
        ret_dmg = (
            await client.post(
                "/api/v1/returns",
                headers=c1_h,
                json={"orderCode": oc, "items": [{"lineCode": lc, "qty": 1}], "reason": "Torn"},
            )
        ).json()["data"]["returnCode"]
        sup_h = await _staff_login(client, "SUP-102")
        await client.post(
            f"/api/v1/returns/{ret_dmg}/decide", headers=sup_h, json={"decision": "approve"}
        )
        ops_h = await _staff_login(client, "OPS-301")
        await client.post(
            f"/api/v1/returns/{ret_dmg}/assign-pickup",
            headers=ops_h,
            json={"partnerCode": "DL-501"},
        )
        p1_h = await _staff_login(client, "DL-501")
        await client.post(
            f"/api/v1/returns/{ret_dmg}/pickup", headers=p1_h, json={"outcome": "collected"}
        )
        await client.post(f"/api/v1/returns/{ret_dmg}/handover-warehouse", headers=p1_h)
        qc_h = await _staff_login(client, "WH-431")
        insp_dmg = await client.post(
            f"/api/v1/returns/{ret_dmg}/inspect",
            headers=qc_h,
            json={"items": [{"lineCode": lc, "condition": "damaged", "tagsIntact": True}]},
        )
        assert insp_dmg.status_code == 200
        assert insp_dmg.json()["data"]["status"] == "inspected_damaged"

        async with factory() as db:
            st_after = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
            assert st_after is not None and st_after.damaged >= 1
            mv = await db.scalar(
                select(StockMovement).where(
                    StockMovement.reference_code == ret_dmg,
                    StockMovement.to_state == "damaged",
                )
            )
            assert mv is not None

        # Serial mismatch test on another delivered order
        oc_s, lc_s = await _deliver_order(client, sku_code=sku_code, payment_method="upi")
        async with factory() as db:
            await db.execute(
                update(OrderItem)
                .where(OrderItem.line_code == lc_s)
                .values(serial_tracked=True, serial_numbers=["SN-VALID-001"])
            )
            await db.commit()
        c1_h = await _cust_login(client, "cu-001")
        ret_s = (
            await client.post(
                "/api/v1/returns",
                headers=c1_h,
                json={
                    "orderCode": oc_s,
                    "items": [{"lineCode": lc_s, "qty": 1, "serialNumber": "SN-VALID-001"}],
                    "reason": "Defect",
                },
            )
        ).json()["data"]["returnCode"]
        sup_h = await _staff_login(client, "SUP-102")
        await client.post(
            f"/api/v1/returns/{ret_s}/decide", headers=sup_h, json={"decision": "approve"}
        )
        ops_h = await _staff_login(client, "OPS-301")
        await client.post(
            f"/api/v1/returns/{ret_s}/assign-pickup",
            headers=ops_h,
            json={"partnerCode": "DL-501"},
        )
        p1_h = await _staff_login(client, "DL-501")
        await client.post(
            f"/api/v1/returns/{ret_s}/pickup", headers=p1_h, json={"outcome": "collected"}
        )
        await client.post(f"/api/v1/returns/{ret_s}/handover-warehouse", headers=p1_h)
        qc_h = await _staff_login(client, "WH-431")
        insp_s = await client.post(
            f"/api/v1/returns/{ret_s}/inspect",
            headers=qc_h,
            json={
                "items": [
                    {
                        "lineCode": lc_s,
                        "condition": "good",
                        "tagsIntact": True,
                        "serialNumber": "SN-WRONG-999",
                    }
                ]
            },
        )
        assert insp_s.status_code == 200
        assert insp_s.json()["data"]["status"] == "rejected"
        assert insp_s.json()["data"]["refundCode"] is None
    finally:
        async with factory() as db:
            await db.execute(
                delete(Setting).where(Setting.key == "finance.require_different_approver")
            )
            await db.execute(delete(StockReservation))
            await db.execute(
                update(StockLevel)
                .where(StockLevel.sku_id == sku.id)
                .values(on_hand=orig_on_hand, reserved=0, picked=0, packed=0, damaged=0)
            )
            await db.execute(delete(CartItem))
            await db.execute(delete(IdempotencyKey))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()
