"""9 focused tests for Round 3B (Warehouse Readiness, Services/Refurb/Regional, Installations)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

import pyotp
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import get_settings
from app.core.security import decrypt_secret, encrypt_secret
from app.db.session import get_redis, get_session_factory
from app.models.catalogue import Product, Sku
from app.models.fulfilment import Package, PackageItem, PackingTask, PickingLine, PickingTask
from app.models.identity import Customer, Staff
from app.models.orders import Order, OrderItem
from app.models.shipments import OrderShipment
from app.services.installation_service import create_installation_requests_for_delivered_order
from app.services.pricing_engine import quote_cart
from app.services.readiness_service import (
    compute_ready_by_for_shipment,
    late_pack_alerts_in_session,
)
from app.services.services_hub_service import REFURB_12_POINTS


async def _login_customer(
    client: AsyncClient, phone: str, *, full_name: str = "Round3B Customer"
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
        json={
            "fullName": full_name,
            "email": f"{phone.replace('+', '')}@example.test",
            "acceptTerms": True,
        },
    )
    return {"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"}


async def _staff_headers(
    client: AsyncClient, employee_id: str, portal: str, *, use_pin: bool = False
) -> dict[str, str]:
    settings = get_settings()
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    cred = settings.DEV_STAFF_PIN if use_pin else settings.DEV_STAFF_PASSWORD
    res = await client.post(
        "/api/v1/auth/staff/login",
        headers={"X-CSRF-Token": csrf},
        json={
            "employeeId": employee_id,
            "credential": cred,
            "portal": portal,
        },
    )
    assert res.status_code == 200, res.text
    csrf = client.cookies["hm_csrf"]
    rdata = res.json().get("data", {})
    if rdata.get("totpRequired") or rdata.get("requiresTotp") or rdata.get("nextStep") == "totp":
        async with get_session_factory()() as db:
            st = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
            assert st is not None
            enc_key = settings.TOTP_ENCRYPTION_KEY or ""
            if not st.totp_secret_enc:
                secret = pyotp.random_base32()
                st.totp_secret_enc = encrypt_secret(secret, enc_key)
                st.totp_enabled = True
            else:
                secret = decrypt_secret(st.totp_secret_enc, enc_key)
            st.totp_last_used_step = None
            await db.commit()
        t_res = await client.post(
            "/api/v1/auth/staff/totp/verify",
            headers={"X-CSRF-Token": csrf},
            json={"code": pyotp.TOTP(secret).now()},
        )
        assert t_res.status_code == 200, t_res.text
        csrf = client.cookies["hm_csrf"]
    return {"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"}


async def _seed_test_order_with_package(
    *,
    order_code: str,
    handling: list[str] | None = None,
    picker_id: str = "WH-411",
    ready_by_offset_min: int = 60,
) -> dict[str, Any]:
    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).limit(1))
        assert cust is not None
        sku = await db.scalar(select(Sku).where(Sku.active.is_(True)).limit(1))
        assert sku is not None
        prod = await db.get(Product, sku.product_id)
        assert prod is not None
        if handling is not None:
            prod.handling = handling

        now = datetime.now(UTC)
        order = Order(
            order_code=order_code,
            source="real",
            customer_id=cust.id,
            customer_name=cust.full_name,
            customer_phone=cust.phone_e164 or "+919876543210",
            address_snapshot={"pincode": "641004", "area": "Peelamedu"},
            city_code="cbe",
            warehouse_code="wh-cbe-01",
            status="packing",
            payment_method="cod",
            payment_status="pending",
            slot_date=date.today(),
            slot_code="s-07",
            items_total_paise=10000,
            payable_paise=10000,
            final_payable_paise=10000,
        )
        db.add(order)
        await db.flush()

        oi = OrderItem(
            order_id=order.id,
            line_code=f"LI-{order_code}-1",
            sku_id=sku.id,
            department=prod.department,
            name=prod.name,
            bin_code="A1-01",
            return_policy_code="standard",
            qty_ordered=1,
            unit_price_paise=10000,
            line_total_paise=10000,
        )
        db.add(oi)
        await db.flush()

        sh = OrderShipment(
            shipment_code=f"SHP-{order_code}-1",
            order_id=order.id,
            shipment_type="bike",
            slot_date=date.today(),
            slot_code="s-07",
            status="pending",
            ready_by_at=now + timedelta(minutes=ready_by_offset_min),
        )
        db.add(sh)

        pt = PickingTask(
            task_code=f"PCK-{order_code}",
            order_id=order.id,
            warehouse_code="wh-cbe-01",
            assigned_to=picker_id,
            status="in_progress",
        )
        db.add(pt)
        await db.flush()
        db.add(
            PickingLine(
                picking_task_id=pt.id,
                order_item_id=oi.id,
                bin_code="A1-01",
                required_qty=1,
            )
        )

        pack = PackingTask(
            task_code=f"PAK-{order_code}",
            order_id=order.id,
            warehouse_code="wh-cbe-01",
            status="in_progress",
        )
        db.add(pack)

        pkg = Package(
            package_code=f"PKG-{order_code}-1",
            order_id=order.id,
            sequence=1,
            packaging_type="Box S",
            weight_kg=1.0,
        )
        db.add(pkg)
        await db.flush()
        db.add(PackageItem(package_id=pkg.id, order_item_id=oi.id, qty=1))
        await db.commit()
        return {
            "orderCode": order.order_code,
            "packageCode": pkg.package_code,
            "packageId": str(pkg.id),
            "shipmentCode": sh.shipment_code,
            "productId": str(prod.id),
            "productSlug": prod.slug,
            "skuCode": sku.sku_code,
        }


@pytest.mark.asyncio
async def test_ready_by_calculation_and_board_ordering(client: AsyncClient) -> None:
    d1 = await _seed_test_order_with_package(order_code="HM-R3B-0001", ready_by_offset_min=120)
    d2 = await _seed_test_order_with_package(order_code="HM-R3B-0002", ready_by_offset_min=-10)
    headers = await _staff_headers(client, "WH-401", "warehouse")
    res = await client.get("/api/v1/fulfilment/board?view=pack", headers=headers)
    assert res.status_code == 200, res.text
    items = res.json()["data"]["items"]
    codes = [i["orderCode"] for i in items]
    assert d2["orderCode"] in codes and d1["orderCode"] in codes
    assert codes.index(d2["orderCode"]) < codes.index(d1["orderCode"])
    late_row = next(i for i in items if i["orderCode"] == d2["orderCode"])
    assert late_row["statusColor"] == "late"

    async with get_session_factory()() as db:
        o = await db.scalar(select(Order).where(Order.order_code == d1["orderCode"]))
        sh = await db.scalar(select(OrderShipment).where(OrderShipment.order_id == o.id))  # type: ignore[union-attr]
        rb = await compute_ready_by_for_shipment(db, order=o, shipment=sh)  # type: ignore[arg-type]
        assert rb is not None


@pytest.mark.asyncio
async def test_packing_checklist_enforcement_and_bay_assignment(client: AsyncClient) -> None:
    d = await _seed_test_order_with_package(order_code="HM-R3B-0003", handling=["fragile_liquid"])
    headers = await _staff_headers(client, "WH-421", "warehouse", use_pin=True)

    chk = await client.get(
        f"/api/v1/fulfilment/packages/{d['packageCode']}/checklist", headers=headers
    )
    assert chk.status_code == 200, chk.text
    groups = chk.json()["data"]["groups"]
    profiles = [g["profile"] for g in groups]
    assert "liquid" in profiles and "default" in profiles

    # Completing without ticking items -> 422 CHECKLIST_INCOMPLETE
    fail_res = await client.post(
        f"/api/v1/fulfilment/packages/{d['packageCode']}/complete", headers=headers
    )
    assert fail_res.status_code == 422
    assert fail_res.json()["error"]["code"] == "CHECKLIST_INCOMPLETE"

    all_keys = [it["key"] for g in groups for it in g["items"]]
    upd = await client.post(
        f"/api/v1/fulfilment/packages/{d['packageCode']}/checklist",
        headers=headers,
        json={"checkedKeys": all_keys},
    )
    assert upd.status_code == 200
    assert upd.json()["data"]["complete"] is True

    ok_res = await client.post(
        f"/api/v1/fulfilment/packages/{d['packageCode']}/complete", headers=headers
    )
    assert ok_res.status_code == 200, ok_res.text
    assert ok_res.json()["data"]["sealed"] is True
    assert ok_res.json()["data"]["bayCode"].startswith("B")


@pytest.mark.asyncio
async def test_my_pick_list_pdf_only_returns_calling_picker_tasks(client: AsyncClient) -> None:
    await _seed_test_order_with_package(order_code="HM-R3B-0004", picker_id="WH-411")
    await _seed_test_order_with_package(order_code="HM-R3B-0005", picker_id="WH-412")
    headers = await _staff_headers(client, "WH-411", "warehouse", use_pin=True)
    res = await client.get("/api/v1/fulfilment/my-pick-list.pdf", headers=headers)
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/pdf")
    assert b"%PDF-1.4" in res.content
    assert b"HM-R3B-0004" in res.content
    assert b"HM-R3B-0005" not in res.content


@pytest.mark.asyncio
async def test_late_pack_alert_job_fires_once() -> None:
    await _seed_test_order_with_package(order_code="HM-R3B-0006", ready_by_offset_min=5)
    async with get_session_factory()() as db:
        first_count = await late_pack_alerts_in_session(db)
        await db.commit()
        assert first_count >= 1
        second_count = await late_pack_alerts_in_session(db)
        await db.commit()
        assert second_count == 0


@pytest.mark.asyncio
async def test_refurb_intake_12_point_inspection_and_public_listing(client: AsyncClient) -> None:
    async with get_session_factory()() as db:
        sku = await db.scalar(select(Sku).where(Sku.active.is_(True)).limit(1))
        assert sku is not None
        sku_code = sku.sku_code

    headers = await _staff_headers(client, "WH-431", "warehouse", use_pin=True)
    intake = await client.post(
        "/api/v1/staff/refurbished",
        headers=headers,
        json={
            "skuCode": sku_code,
            "serialNumber": "SN-R3B-TEST-01",
            "sourceType": "exchange",
            "grade": "A",
            "pricePaise": 1999900,
        },
    )
    assert intake.status_code == 200, intake.text
    unit_code = intake.json()["data"]["unitCode"]

    # Publishing without all 12 points passing fails 422
    bad_insp = await client.post(
        f"/api/v1/staff/refurbished/{unit_code}/inspect",
        headers=headers,
        json={
            "checks": [{"key": "screen", "passed": True}],
            "grade": "A",
            "gradeNotes": "Incomplete",
            "pricePaise": 1999900,
            "publish": True,
        },
    )
    assert bad_insp.status_code == 422

    all_pass = [{"key": pt["key"], "passed": True} for pt in REFURB_12_POINTS]
    good_insp = await client.post(
        f"/api/v1/staff/refurbished/{unit_code}/inspect",
        headers=headers,
        json={
            "checks": all_pass,
            "grade": "A",
            "gradeNotes": "Mint condition",
            "pricePaise": 1999900,
            "publish": True,
        },
    )
    assert good_insp.status_code == 200, good_insp.text
    assert good_insp.json()["data"]["status"] == "ready"
    assert good_insp.json()["data"]["warrantyMonths"] == 4

    pub = await client.get("/api/v1/refurbished?grade=A")
    assert pub.status_code == 200
    assert any(u["unitCode"] == unit_code for u in pub.json()["data"]["items"])


@pytest.mark.asyncio
async def test_homemade_regional_and_maker_slug_and_smart_search_synonyms(
    client: AsyncClient,
) -> None:
    hm = await client.get("/api/v1/food/home-made")
    assert hm.status_code == 200
    assert len(hm.json()["data"]["tags"]) >= 1

    syn = await client.get("/api/v1/search/smart?q=murukku")
    assert syn.status_code == 200
    data = syn.json()["data"]
    assert "chakli" in data["expandedTerms"]
    assert any(f["key"] == "q" for f in data["appliedFilters"])


@pytest.mark.asyncio
async def test_fit_check_persists_outcome_and_warnings(client: AsyncClient) -> None:
    async with get_session_factory()() as db:
        prod = await db.scalar(select(Product).where(Product.status == "active").limit(1))
        assert prod is not None
        slug = prod.slug

    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    res = await client.post(
        "/api/v1/fit-check",
        headers={"X-CSRF-Token": csrf},
        json={"product": slug, "answers": {"doorWidthMm": 500, "passageWidthMm": 900}},
    )
    assert res.status_code == 200, res.text
    assert res.json()["data"]["outcome"] == "fail"
    assert len(res.json()["data"]["warnings"]) >= 1


@pytest.mark.asyncio
async def test_no_hypermart_installation_fee_on_new_quotes() -> None:
    async with get_session_factory()() as db:
        prod = await db.scalar(
            select(Product)
            .where(Product.department == "electronics", Product.status == "active")
            .limit(1)
        )
        assert prod is not None
        sku = await db.scalar(
            select(Sku).where(Sku.product_id == prod.id, Sku.active.is_(True)).limit(1)
        )
        assert sku is not None
        quote = await quote_cart(
            db,
            None,
            lines=[{"skuCode": sku.sku_code, "qty": 1}],
            pincode="641004",
            installation=True,
        )
        assert quote["summary"]["installationFeePaise"] == 0


@pytest.mark.asyncio
async def test_installation_request_created_on_delivery_and_brand_ticket_flow(
    client: AsyncClient,
) -> None:
    cust_headers = await _login_customer(client, "+919876500399", full_name="Inst Buyer")
    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).where(Customer.phone_e164 == "+919876500399"))
        assert cust is not None
        prod = await db.scalar(
            select(Product)
            .where(Product.department == "electronics", Product.status == "active")
            .limit(1)
        )
        assert prod is not None
        prod.attrs_json = {**(prod.attrs_json or {}), "installation": {"required": True}}
        sku = await db.scalar(
            select(Sku).where(Sku.product_id == prod.id, Sku.active.is_(True)).limit(1)
        )
        assert sku is not None

        order = Order(
            order_code="HM-R3B-INST1",
            source="real",
            customer_id=cust.id,
            customer_name=cust.full_name,
            customer_phone="+919876500399",
            address_snapshot={"pincode": "641004"},
            city_code="cbe",
            warehouse_code="wh-cbe-01",
            status="delivered",
            payment_method="upi",
            payment_status="successful",
            slot_date=date.today(),
            slot_code="s-07",
            items_total_paise=4500000,
            payable_paise=4500000,
            final_payable_paise=4500000,
        )
        db.add(order)
        await db.flush()
        db.add(
            OrderItem(
                order_id=order.id,
                line_code="LI-R3B-INST1",
                sku_id=sku.id,
                department=prod.department,
                name=prod.name,
                bin_code="E1-01",
                return_policy_code="standard",
                qty_ordered=1,
                unit_price_paise=4500000,
                line_total_paise=4500000,
            )
        )
        await db.flush()
        reqs = await create_installation_requests_for_delivered_order(db, order=order)
        await db.commit()
        assert len(reqs) == 1
        req_code = reqs[0].request_code

    my_res = await client.get("/api/v1/me/installations", headers=cust_headers)
    assert my_res.status_code == 200
    assert any(i["requestCode"] == req_code for i in my_res.json()["data"]["items"])

    staff_headers = await _staff_headers(client, "SUP-101", "support")
    reg = await client.post(
        f"/api/v1/staff/installations/{req_code}/register-brand",
        headers=staff_headers,
        json={
            "brandTicketNo": "LG-99881",
            "technicianName": "Karthik",
            "technicianPhone": "+919800011223",
        },
    )
    assert reg.status_code == 200, reg.text
    assert reg.json()["data"]["status"] == "scheduled"

    done = await client.post(
        f"/api/v1/staff/installations/{req_code}/status",
        headers=staff_headers,
        json={"status": "completed", "note": "Wall mounted and tested"},
    )
    assert done.status_code == 200
    assert done.json()["data"]["status"] == "completed"
