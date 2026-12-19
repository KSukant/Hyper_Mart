from __future__ import annotations

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.db.session import close_connections, get_session_factory
from app.models.catalogue import Sku
from tests.test_returns_refunds_support import (
    _cust_login,
    _deliver_order,
    _staff_login,
)


@pytest.mark.asyncio
async def test_help_facts_endpoint_public(client: AsyncClient) -> None:
    resp = await client.get("/api/v1/help/facts")
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert "Coimbatore" in data["launchCities"]
    assert len(data["serviceablePincodes"]) > 0
    assert data["paymentWindowMinutes"] == 15
    assert data["deliveryCodeDigits"] == 4
    assert "freeDeliveryThresholdPaise" in data["deliveryRules"]
    assert "feePaise" in data["codRules"]
    assert "electronics" in data["returnWindowsDays"]


@pytest.mark.asyncio
async def test_complaint_create_dedupe_support_queue_and_isolation(
    client: AsyncClient,
) -> None:
    await close_connections()
    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(select(Sku).where(Sku.active.is_(True)).limit(1))
        assert sku is not None
        sku_code = sku.sku_code

    order_code, _ = await _deliver_order(client, sku_code=sku_code, payment_method="cod")
    c1_h = await _cust_login(client, "cu-001")

    # 1. Create complaint
    r1 = await client.post(
        "/api/v1/support/cases",
        headers=c1_h,
        json={
            "orderCode": order_code,
            "category": "missing_item",
            "message": "One item from my order was missing at delivery.",
            "preferredResolution": "refund",
            "contactPreference": "in_app",
        },
    )
    assert r1.status_code == 201, r1.text
    c1_data = r1.json()["data"]
    case_code = c1_data["caseCode"]
    assert c1_data["priority"] == "high"
    assert c1_data.get("duplicate") is not True

    # 2. Duplicate open complaint on same order + category returns existing case
    r2 = await client.post(
        "/api/v1/support/cases",
        headers=c1_h,
        json={
            "orderCode": order_code,
            "category": "missing_item",
            "message": "Duplicate click on same missing item complaint.",
        },
    )
    assert r2.status_code == 201, r2.text
    assert r2.json()["data"]["caseCode"] == case_code
    assert r2.json()["data"]["duplicate"] is True

    # 3. Appears in Support queue
    sup_h = await _staff_login(client, "SUP-102")
    queue = await client.get("/api/v1/support/cases", headers=sup_h)
    assert queue.status_code == 200, queue.text
    assert any(c["caseCode"] == case_code for c in queue.json()["data"]["items"])

    # 4. Another customer gets 404
    c2_h = await _cust_login(client, "cu-002")
    assert (
        await client.get(f"/api/v1/support/cases/my/{case_code}", headers=c2_h)
    ).status_code == 404
    assert (
        await client.post(f"/api/v1/support/cases/my/{case_code}/resolve", headers=c2_h)
    ).status_code == 404

    # 5. Customer resolves own complaint
    c1_h = await _cust_login(client, "cu-001")
    res = await client.post(f"/api/v1/support/cases/my/{case_code}/resolve", headers=c1_h)
    assert res.status_code == 200, res.text
    assert res.json()["data"]["status"] == "resolved"
