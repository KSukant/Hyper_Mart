from __future__ import annotations

import json
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import delete, func, select

from app.auth.sessions import CUSTOMER_COOKIE_NAME, STAFF_COOKIE_NAME, create_session
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.db.session import close_connections, get_redis, get_session_factory
from app.models.catalogue import Product
from app.models.governance import AuditLog
from app.models.identity import Customer, Session, Staff
from app.models.orders import Order
from app.services.samples_service import _guard_dev_staging

PARITY_PATH = Path(__file__).parent / "fixtures" / "report_parity.json"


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
            user_agent="pytest-5f",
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
            user_agent="pytest-5f",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(CUSTOMER_COOKIE_NAME)
    client.cookies.set(STAFF_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


async def test_samples_load_verify_report_parity_remove_and_reset(client: AsyncClient) -> None:
    parity = json.loads(PARITY_PATH.read_text(encoding="utf-8"))
    factory = get_session_factory()

    try:
        adm_h = await _staff_login(client, "ADM-001")
        rl = await client.post("/api/v1/admin/samples/reset-and-load", headers=adm_h)
        assert rl.status_code == 200, rl.text
        assert rl.json()["data"]["loaded"] == 5
        sample_codes = rl.json()["data"]["orderCodes"]
        assert len(sample_codes) == 5

        # Idempotent second load
        ld2 = await client.post("/api/v1/admin/samples/load", headers=adm_h)
        assert ld2.status_code == 200
        assert ld2.json()["data"]["alreadyLoaded"] is True
        assert ld2.json()["data"]["loaded"] == 0

        # Consistency verifier
        ver = await client.get("/api/v1/admin/samples/verify", headers=adm_h)
        assert ver.status_code == 200, ver.text
        vdata = ver.json()["data"]
        assert vdata["passed"] is True, [c for c in vdata["checks"] if not c["ok"]]
        assert vdata["failedCount"] == 0
        assert vdata["netRevenuePaise"] == 2623500
        assert vdata["netRevenuePaise"] == parity["netRevenuePaise"] - parity["refundsTotalPaise"]

        # Dashboard KPI parity
        kpi = await client.get("/api/v1/reports/dashboard", headers=adm_h)
        assert kpi.status_code == 200
        kdata = kpi.json()["data"]
        assert kdata["totalOrders"] == parity["totalOrders"]
        assert kdata["deliveredCount"] == parity["deliveredCount"]
        assert kdata["netRevenuePaise"] == 2623500

        # Finance reports (JSON + CSV)
        fm_h = await _staff_login(client, "FIN-201")
        sales = (await client.get("/api/v1/reports/sales", headers=fm_h)).json()["data"]
        assert sales["activeOrderPayablePaise"] == parity["netRevenuePaise"] == 2624000
        assert sales["refundsPaise"] == parity["refundsTotalPaise"] == 500
        assert sales["netRevenuePaise"] == kdata["netRevenuePaise"] == 2623500
        sales_csv = await client.get("/api/v1/reports/sales?format=csv", headers=fm_h)
        assert sales_csv.status_code == 200
        assert "date_ist,orders,gross_paise,net_paise" in sales_csv.text

        gst = (await client.get("/api/v1/reports/gst", headers=fm_h)).json()["data"]
        assert len(gst["invoiceRegister"]) == 5
        for inv in gst["invoiceRegister"]:
            assert inv["cgstPaise"] + inv["sgstPaise"] == inv["taxPaise"]
            assert inv["igstPaise"] == 0
        gst_csv = await client.get("/api/v1/reports/gst?format=csv", headers=fm_h)
        assert gst_csv.status_code == 200
        assert "invoice_no,invoice_date_ist,order_code" in gst_csv.text

        pay_rep = (await client.get("/api/v1/reports/payments", headers=fm_h)).json()["data"]
        assert pay_rep["mismatchCount"] == parity["mismatchCount"]
        assert (
            await client.get("/api/v1/reports/payments?format=csv", headers=fm_h)
        ).status_code == 200

        ref_rep = (await client.get("/api/v1/reports/refunds", headers=fm_h)).json()["data"]
        assert ref_rep["totalAmountPaise"] == parity["refundsTotalPaise"] == 500
        assert (
            await client.get("/api/v1/reports/refunds?format=csv", headers=fm_h)
        ).status_code == 200

        cod_rep = (await client.get("/api/v1/reports/cod", headers=fm_h)).json()["data"]
        assert cod_rep["depositsTotalPaise"] == parity["codSettledPaise"] == 138700
        assert (await client.get("/api/v1/reports/cod?format=csv", headers=fm_h)).status_code == 200

        # Invoice detail: customer owns vs other customer 404 vs Finance masked
        inv_staff = await client.get(f"/api/v1/orders/{sample_codes[0]}/invoice", headers=fm_h)
        assert inv_staff.status_code == 200
        c1_h = await _cust_login(client, "cu-001")
        inv_c1 = await client.get(f"/api/v1/orders/{sample_codes[0]}/invoice", headers=c1_h)
        assert inv_c1.status_code == 200
        c2_h = await _cust_login(client, "cu-002")
        assert (
            await client.get(f"/api/v1/orders/{sample_codes[0]}/invoice", headers=c2_h)
        ).status_code == 404

        # Remove sample orders -> leaves 0 sample orders
        adm_h = await _staff_login(client, "ADM-001")
        rm = await client.post("/api/v1/admin/samples/remove", headers=adm_h)
        assert rm.status_code == 200
        async with factory() as db:
            rem_cnt = await db.scalar(select(func.count(Order.id)).where(Order.source == "sample"))
            assert int(rem_cnt or 0) == 0

        # Reset activity keeps master data & staff
        rst = await client.post("/api/v1/admin/samples/reset-activity", headers=adm_h)
        assert rst.status_code == 200
        async with factory() as db:
            assert int((await db.scalar(select(func.count(Product.id)))) or 0) == 33
            assert int((await db.scalar(select(func.count(Staff.id)))) or 0) >= 14
    finally:
        async with factory() as db:
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


async def test_samples_guards_admin_staff_and_audit_viewer(client: AsyncClient) -> None:
    factory = get_session_factory()

    # Production guard -> 404 HTTP / RuntimeError CLI; non-dev DB -> 403
    prod_settings = Settings(
        APP_ENV="production",
        ENABLE_SAMPLE_ENDPOINTS=False,
        PAYMENT_MODE="razorpay",
        RAZORPAY_KEY_ID="rzp_live_test123",
        RAZORPAY_KEY_SECRET="rzp_live_secret123",
        RAZORPAY_WEBHOOK_SECRET="rzp_webhook_secret123",
        EMAIL_DELIVERY_MODE="resend",
        RESEND_API_KEY="re_test_dummy_key",
        DATABASE_URL="postgresql+asyncpg://hypermart:hypermart@127.0.0.1:5433/hypermart_test",
        MIGRATION_DATABASE_URL=None,
        REDIS_URL="redis://127.0.0.1:6379/0",
        SESSION_SECRET="x" * 32,
        OTP_HMAC_SECRET="y" * 32,
        TOTP_ENCRYPTION_KEY=get_settings().TOTP_ENCRYPTION_KEY,
        OTP_DELIVERY_MODE="msg91",
        STORAGE_BACKEND="s3",
        S3_BUCKET="hm-prod",
        S3_ACCESS_KEY_ID="dummy_access_key",
        S3_SECRET_ACCESS_KEY="dummy_secret_key",
        S3_PUBLIC_BASE_URL="https://cdn.example.test",
    )
    with pytest.raises(AppError) as e_prod:
        _guard_dev_staging(prod_settings, for_http=True)
    assert e_prod.value.http_status == 404

    other_db_settings = Settings(
        APP_ENV="development",
        DATABASE_URL="postgresql+asyncpg://hypermart:hypermart@127.0.0.1:5433/staging_db",
        REDIS_URL="redis://127.0.0.1:6379/0",
        SESSION_SECRET="x" * 32,
    )
    with pytest.raises(AppError) as e_db:
        _guard_dev_staging(other_db_settings, for_http=True)
    assert e_db.value.http_status == 403

    try:
        # Non-Super-Admin gets 403 on samples/reset & staff.manage
        ops_h = await _staff_login(client, "OPS-301")
        assert (await client.post("/api/v1/admin/samples/load", headers=ops_h)).status_code == 403
        assert (await client.get("/api/v1/admin/staff", headers=ops_h)).status_code == 403

        # Super Admin staff CRUD + locked rules
        adm_h = await _staff_login(client, "ADM-001")
        st_list = await client.get("/api/v1/admin/staff", headers=adm_h)
        assert st_list.status_code == 200
        assert st_list.json()["data"]["count"] >= 14

        cr = await client.post(
            "/api/v1/admin/staff",
            headers=adm_h,
            json={
                "employeeId": "WH-999",
                "name": "Temp Picker",
                "roleCode": "picker",
                "portal": "warehouse",
                "warehouseCode": "wh-cbe-01",
                "initialSecret": "1357",
            },
        )
        assert cr.status_code == 201
        upd = await client.patch(
            "/api/v1/admin/staff/WH-999",
            headers=adm_h,
            json={"roleCode": "packer", "active": False},
        )
        assert upd.status_code == 200
        assert upd.json()["data"]["roleCode"] == "packer"
        assert upd.json()["data"]["active"] is False

        # Cannot downgrade Super Admin (self-change returns 409) or deactivate self (403)
        assert (
            await client.patch(
                "/api/v1/admin/staff/ADM-001", headers=adm_h, json={"roleCode": "picker"}
            )
        ).status_code == 409
        assert (
            await client.patch("/api/v1/admin/staff/ADM-001", headers=adm_h, json={"active": False})
        ).status_code == 403

        # Audit viewer masks phone numbers
        async with factory() as db:
            db.add(
                AuditLog(
                    audit_code="AUD-MASK-999",
                    source="real",
                    actor_id="ADM-001",
                    actor_role="super_admin",
                    action="test.mask",
                    entity="customer",
                    entity_code="cu-001",
                    after_state="phone 9876543210",
                )
            )
            await db.commit()
        aud = await client.get("/api/v1/admin/audit-logs?action=test.mask", headers=adm_h)
        assert aud.status_code == 200
        assert "9876543210" not in json.dumps(aud.json())

        # Customers list & detail masked
        custs = await client.get("/api/v1/admin/customers", headers=adm_h)
        assert custs.status_code == 200
        assert custs.json()["data"]["items"][0]["masked"] is True
        # The id is what the audited reveal endpoint takes; the list never carries a raw number.
        first = custs.json()["data"]["items"][0]
        assert len(first["id"]) == 36
        assert first["phone"] != "" and "9876543210" not in json.dumps(first)
        cdet = await client.get("/api/v1/admin/customers/cu-001", headers=adm_h)
        assert cdet.status_code == 200
        assert cdet.json()["data"]["masked"] is True
    finally:
        async with factory() as db:
            await db.execute(delete(Staff).where(Staff.employee_id == "WH-999"))
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()


async def test_reset_activity_resets_counters_and_sample_codes_match_twice(
    client: AsyncClient,
) -> None:
    expected_codes = [
        "HM-261209-0001",
        "HM-261210-0001",
        "HM-261211-0001",
        "HM-261212-0001",
        "HM-261214-0001",
    ]
    factory = get_session_factory()
    try:
        adm_h = await _staff_login(client, "ADM-001")
        for _ in range(2):
            rst = await client.post("/api/v1/admin/samples/reset-activity", headers=adm_h)
            assert rst.status_code == 200
            ld = await client.post("/api/v1/admin/samples/load", headers=adm_h)
            assert ld.status_code == 200, ld.text
            assert ld.json()["data"]["orderCodes"] == expected_codes
    finally:
        async with factory() as db:
            await db.execute(delete(Session))
            await db.commit()
        await close_connections()
