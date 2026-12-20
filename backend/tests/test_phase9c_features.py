from __future__ import annotations

from io import BytesIO

import pytest
from httpx import AsyncClient
from PIL import Image
from sqlalchemy import select

from app.auth.sessions import CUSTOMER_COOKIE_NAME, STAFF_COOKIE_NAME, create_session
from app.core.config import get_settings
from app.db.session import get_redis, get_session_factory
from app.models.catalogue import Price, Sku
from app.models.identity import Customer, Staff


async def _staff_login(client: AsyncClient, employee_id: str) -> dict[str, str]:
    factory = get_session_factory()
    redis = get_redis()
    settings = get_settings()
    async with factory() as db:
        st = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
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
            user_agent="pytest-9c",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(CUSTOMER_COOKIE_NAME)
    client.cookies.set(STAFF_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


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
            user_agent="pytest-9c",
            settings=settings,
        )
        await db.commit()
    client.cookies.delete(STAFF_COOKIE_NAME)
    client.cookies.set(CUSTOMER_COOKIE_NAME, raw_sid)
    csrf = await client.get("/api/v1/auth/csrf")
    tok = client.cookies.get("hm_csrf") or csrf.cookies.get("hm_csrf") or ""
    return {"X-CSRF-Token": tok}


@pytest.mark.asyncio
async def test_price_approval_workflow_and_no_self_approval(client: AsyncClient) -> None:
    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(select(Sku).where(Sku.active.is_(True)).limit(1))
        assert sku is not None
        sku_code = sku.sku_code
        cur_price = await db.scalar(
            select(Price)
            .where(Price.sku_id == sku.id, Price.city_code == "cbe", Price.effective_to.is_(None))
            .limit(1)
        )
        assert cur_price is not None
        old_paise = cur_price.price_paise

    # Enable priceApprovalEnabled setting first
    adm_setup_h = await _staff_login(client, "ADM-001")
    cur_settings = (await client.get("/api/v1/admin/settings", headers=adm_setup_h)).json()["data"][
        "settings"
    ]
    pr = dict(cur_settings["pricingRules"])
    pr["priceApprovalEnabled"] = True
    pr["priceChangeApprovalThresholdPct"] = 30
    set_res = await client.put(
        "/api/v1/admin/settings/pricingRules",
        headers=adm_setup_h,
        json={"value": pr, "reason": "Enable price approval workflow for test"},
    )
    assert set_res.status_code == 200, set_res.text

    try:
        # Requester ADM-002 (catalogue_manager) submits >30% price change -> 202 approval_required
        req_h = await _staff_login(client, "ADM-002")
        new_paise = max(old_paise * 2, old_paise + 5000)
        up = await client.put(
            f"/api/v1/admin/catalogue/skus/{sku_code}/price",
            headers=req_h,
            json={
                "cityCode": "cbe",
                "pricePaise": new_paise,
                "mrpPaise": new_paise + 1000,
                "reason": "Testing large price approval flow",
            },
        )
        assert up.status_code == 202, up.text
        req_code = up.json()["data"]["requestCode"]
        assert req_code.startswith("APR-")

        # Requester cannot self-approve
        self_app = await client.post(
            f"/api/v1/admin/catalogue/price-approvals/{req_code}/decide",
            headers=req_h,
            json={"decision": "approve", "note": "Self approve attempt"},
        )
        assert self_app.status_code == 403
        assert self_app.json()["error"]["code"] == "SELF_APPROVAL_FORBIDDEN"

        # Another authorized user (ADM-001) approves -> applies new price
        adm_h = await _staff_login(client, "ADM-001")
        app_res = await client.post(
            f"/api/v1/admin/catalogue/price-approvals/{req_code}/decide",
            headers=adm_h,
            json={"decision": "approve", "note": "Verified supplier cost"},
        )
        assert app_res.status_code == 200, app_res.text
        assert app_res.json()["data"]["status"] == "approved"

        async with factory() as db:
            sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
            assert sku is not None
            latest_price = await db.scalar(
                select(Price)
                .where(
                    Price.sku_id == sku.id, Price.city_code == "cbe", Price.effective_to.is_(None)
                )
                .limit(1)
            )
            assert latest_price is not None
            assert latest_price.price_paise == new_paise
    finally:
        # Restore original price so subsequent parity tests see unmodified master data.
        async with factory() as db:
            sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
            if sku is not None:
                prices = list(
                    (
                        await db.scalars(
                            select(Price)
                            .where(Price.sku_id == sku.id, Price.city_code == "cbe")
                            .order_by(Price.effective_from.asc())
                        )
                    ).all()
                )
                for p in prices:
                    if p.price_paise == old_paise:
                        p.effective_to = None
                    elif p.price_paise != old_paise:
                        await db.delete(p)
                await db.commit()


@pytest.mark.asyncio
async def test_invoice_pdf_owner_vs_other_customer(client: AsyncClient) -> None:
    adm_h = await _staff_login(client, "ADM-001")
    load_res = await client.post("/api/v1/admin/samples/load", headers=adm_h)
    assert load_res.status_code == 200, load_res.text

    # HM-261209-0001 belongs to cu-001
    c1_h = await _cust_login(client, "cu-001")
    del c1_h
    pdf_ok = await client.get("/api/v1/orders/HM-261209-0001/invoice.pdf")
    assert pdf_ok.status_code == 200, pdf_ok.text
    assert pdf_ok.headers["content-type"].startswith("application/pdf")
    assert pdf_ok.content.startswith(b"%PDF-")

    # Another customer (cu-002) gets 404
    c2_h = await _cust_login(client, "cu-002")
    del c2_h
    pdf_other = await client.get("/api/v1/orders/HM-261209-0001/invoice.pdf")
    assert pdf_other.status_code == 404


@pytest.mark.asyncio
async def test_upload_rejects_non_image_and_accepts_png(client: AsyncClient) -> None:
    adm_h = await _staff_login(client, "ADM-001")

    bad = await client.post(
        "/api/v1/uploads/product-image",
        headers=adm_h,
        files={"file": ("evil.txt", b"not-an-image-payload", "text/plain")},
    )
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "INVALID_FILE_TYPE"

    buf = BytesIO()
    Image.new("RGB", (20, 20), color=(10, 120, 60)).save(buf, format="PNG")
    good = await client.post(
        "/api/v1/uploads/product-image",
        headers=adm_h,
        files={"file": ("sample.png", buf.getvalue(), "image/png")},
    )
    assert good.status_code == 201, good.text
    data = good.json()["data"]
    assert data["objectKey"].startswith("product/")
    assert data["url"].startswith("/api/v1/uploads/product/")
