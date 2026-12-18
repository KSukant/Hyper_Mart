"""Endpoints the staff portals rely on: permissions on /auth/me, packing and QC task lists."""

from __future__ import annotations

import asyncio
import json

from httpx import AsyncClient
from sqlalchemy import select

from app.db.session import get_redis, get_session_factory
from app.models.catalogue import Product, Sku
from app.services.realtime_bus import EVENTS_CHANNEL

from .test_operations_warehouse_qc import _cust_login, _place_order, _staff_login


async def _cod_sku() -> tuple[str, str]:
    async with get_session_factory()() as db:
        sku = await db.scalar(
            select(Sku)
            .join(Product, Product.id == Sku.product_id)
            .where(Sku.active.is_(True), Product.active.is_(True), Product.cod_allowed.is_(True))
            .where(Sku.sold_by_weight.is_(False))
            .limit(1)
        )
        assert sku is not None
        return sku.sku_code, sku.barcode


async def test_me_lists_permissions_for_staff_only(client: AsyncClient) -> None:
    await _staff_login(client, "WH-401")
    me = (await client.get("/api/v1/auth/me")).json()["data"]
    assert me["actorType"] == "staff"
    perms = me["permissions"]
    assert "task.pick.assign" in perms
    assert "stock.adjust.approve" in perms
    assert "order.release" not in perms  # warehouse managers do not release orders

    await _staff_login(client, "WH-411")
    picker = (await client.get("/api/v1/auth/me")).json()["data"]["permissions"]
    assert "task.pick.complete" in picker
    assert "order.release" not in picker
    assert "stock.adjust.approve" not in picker

    await _staff_login(client, "OPS-301")
    ops = (await client.get("/api/v1/auth/me")).json()["data"]["permissions"]
    assert "order.release" in ops

    await _cust_login(client, "cu-001")
    cust = (await client.get("/api/v1/auth/me")).json()["data"]
    assert cust["actorType"] == "customer"
    assert "permissions" not in cust


async def test_packing_and_qc_lists_carry_lines_packages_and_invoice(client: AsyncClient) -> None:
    sku_code, barcode = await _cod_sku()
    order = await _place_order(client, sku_code=sku_code)
    order_code = str(order["orderCode"])

    ops = await _staff_login(client, "OPS-301")
    rel = await client.post(f"/api/v1/operations/orders/{order_code}/release", headers=ops, json={})
    assert rel.status_code == 200, rel.text
    pick = rel.json()["data"]["pickingTaskCode"]

    mgr = await _staff_login(client, "WH-401")
    assert (
        await client.post(
            f"/api/v1/fulfilment/picking/{pick}/assign", headers=mgr, json={"employeeId": "WH-411"}
        )
    ).status_code == 200

    picker = await _staff_login(client, "WH-411")
    assert (
        await client.post(f"/api/v1/fulfilment/picking/{pick}/start", headers=picker)
    ).status_code == 200
    scan = await client.post(
        f"/api/v1/fulfilment/picking/{pick}/scan", headers=picker, json={"code": barcode, "qty": 1}
    )
    assert scan.status_code == 200, scan.text
    done = await client.post(f"/api/v1/fulfilment/picking/{pick}/complete", headers=picker)
    assert done.status_code == 200, done.text
    pack = done.json()["data"]["packingTaskCode"]

    # A picker may not list or assign packing work.
    assert (await client.get("/api/v1/fulfilment/packing")).status_code == 403

    # Staff order detail shows warehouse progress; the customer's own view does not.
    await _staff_login(client, "OPS-301")
    detail = (await client.get(f"/api/v1/operations/orders/{order_code}")).json()["data"]
    assert detail["items"][0]["pickedQty"] == 1 and detail["items"][0]["barcode"] == barcode
    await _cust_login(client, "cu-001")
    own = (await client.get(f"/api/v1/orders/{order_code}")).json()["data"]
    assert "barcode" not in own["items"][0] and "pickedQty" not in own["items"][0]

    mgr = await _staff_login(client, "WH-401")
    listed = (await client.get("/api/v1/fulfilment/packing")).json()["data"]["items"]
    task = next(t for t in listed if t["taskCode"] == pack)
    assert task["assignedTo"] is None and task["packages"] == []
    assert task["lines"][0]["pickedQty"] == 1 and task["lines"][0]["packedQty"] == 0
    filtered = await client.get("/api/v1/fulfilment/packing?status=in_progress")
    assert all(t["status"] == "in_progress" for t in filtered.json()["data"]["items"])

    assert (
        await client.post(
            f"/api/v1/fulfilment/packing/{pack}/assign", headers=mgr, json={"employeeId": "WH-421"}
        )
    ).status_code == 200

    packer = await _staff_login(client, "WH-421")
    assert (
        await client.post(f"/api/v1/fulfilment/packing/{pack}/start", headers=packer)
    ).status_code == 200
    mine = (await client.get("/api/v1/fulfilment/packing/my")).json()["data"]["items"]
    mine_task = next(t for t in mine if t["taskCode"] == pack)
    line_code = mine_task["lines"][0]["lineCode"]
    assert mine_task["lines"][0]["barcode"] == barcode

    pkg = await client.post(
        f"/api/v1/fulfilment/packing/{pack}/packages",
        headers=packer,
        json={
            "packagingType": "Box S",
            "weightKg": 1.0,
            "items": [{"lineCode": line_code, "qty": 1}],
        },
    )
    assert pkg.status_code == 201, pkg.text
    mine_task = next(
        t
        for t in (await client.get("/api/v1/fulfilment/packing/my")).json()["data"]["items"]
        if t["taskCode"] == pack
    )
    assert mine_task["packages"][0]["packageCode"] == pkg.json()["data"]["packageCode"]
    assert mine_task["packages"][0]["items"] == [{"lineCode": line_code, "qty": 1}]
    assert mine_task["lines"][0]["packedQty"] == 1

    comp = await client.post(
        f"/api/v1/fulfilment/packing/{pack}/complete",
        headers=packer,
        json={"checklist": [{"key": "seal", "ok": True}]},
    )
    assert comp.status_code == 200, comp.text
    qc_code = comp.json()["data"]["qcCode"]

    # QC tasks: manager list, then the checker's own list with lines/packages and the invoice.
    mgr = await _staff_login(client, "WH-401")
    qc_list = (await client.get("/api/v1/fulfilment/qc")).json()["data"]["items"]
    qc_task = next(q for q in qc_list if q["qcCode"] == qc_code)
    assert qc_task["packages"][0]["items"] == [{"lineCode": line_code, "qty": 1}]
    assert qc_task["invoiceNo"] is None
    assert (
        await client.post(
            f"/api/v1/fulfilment/qc/{qc_code}/assign", headers=mgr, json={"employeeId": "WH-431"}
        )
    ).status_code == 200

    qc = await _staff_login(client, "WH-431")
    assert (await client.get("/api/v1/fulfilment/qc")).status_code == 403
    decide = await client.post(
        f"/api/v1/fulfilment/qc/{qc_code}/decide",
        headers=qc,
        json={"decision": "pass", "checks": [{"checkKey": "seal", "passed": True}]},
    )
    assert decide.status_code == 200, decide.text
    after = next(
        q
        for q in (await client.get("/api/v1/fulfilment/qc/my")).json()["data"]["items"]
        if q["qcCode"] == qc_code
    )
    assert after["status"] == "passed"
    assert after["invoiceNo"] == decide.json()["data"]["invoiceNo"]


async def test_staff_changed_event_follows_commit_without_ids_or_customer_data(
    client: AsyncClient,
) -> None:
    sku_code, _ = await _cod_sku()
    order = await _place_order(client, sku_code=sku_code)
    order_code = str(order["orderCode"])
    ops = await _staff_login(client, "OPS-301")

    pubsub = get_redis().pubsub()
    await pubsub.subscribe(EVENTS_CHANNEL)
    try:
        rel = await client.post(
            f"/api/v1/operations/orders/{order_code}/release", headers=ops, json={}
        )
        assert rel.status_code == 200, rel.text

        seen: list[dict[str, object]] = []
        deadline = asyncio.get_running_loop().time() + 5
        while asyncio.get_running_loop().time() < deadline:
            msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=0.5)
            if msg and msg.get("type") == "message":
                seen.append(json.loads(msg["data"]))
                if any(p.get("event") == "staff.changed" for p in seen):
                    break
    finally:
        await pubsub.unsubscribe(EVENTS_CHANNEL)
        await pubsub.aclose()  # type: ignore[no-untyped-call]

    changed = [p for p in seen if p.get("event") == "staff.changed"]
    assert len(changed) == 1, seen
    meta = changed[0]["meta"]
    assert isinstance(meta, dict)
    assert {"orders", "picking"} <= set(meta["kinds"])
    # No identifiers, names or phone numbers travel with it.
    assert order_code not in json.dumps(changed[0])
    assert "customerCode" not in changed[0] and "orderCode" not in changed[0]

    # A failed request (rolled back) publishes nothing.
    pubsub = get_redis().pubsub()
    await pubsub.subscribe(EVENTS_CHANNEL)
    try:
        again = await client.post(
            f"/api/v1/operations/orders/{order_code}/release", headers=ops, json={}
        )
        assert again.status_code in (200, 409)
        if again.status_code == 409:
            await asyncio.sleep(0.5)
            msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=0.5)
            assert msg is None or "staff.changed" not in str(msg.get("data"))
    finally:
        await pubsub.unsubscribe(EVENTS_CHANNEL)
        await pubsub.aclose()  # type: ignore[no-untyped-call]


async def test_warehouse_manager_sees_masked_orders_but_pickers_do_not(client: AsyncClient) -> None:
    sku_code, _ = await _cod_sku()
    order = await _place_order(client, sku_code=sku_code)
    order_code = str(order["orderCode"])

    await _staff_login(client, "WH-401")
    listed = await client.get("/api/v1/operations/orders?size=100")
    assert listed.status_code == 200, listed.text
    row = next(o for o in listed.json()["data"]["items"] if o["orderCode"] == order_code)
    assert row["customer"]["masked"] is True
    detail = await client.get(f"/api/v1/operations/orders/{order_code}")
    assert detail.status_code == 200
    body = detail.json()["data"]
    assert body["customer"]["masked"] is True and body["address"]["masked"] is True
    assert body["deliveryCode"] is None

    # Releasing stays an Operations-only action.
    mgr = await _staff_login(client, "WH-401")
    assert (
        await client.post(f"/api/v1/operations/orders/{order_code}/release", headers=mgr, json={})
    ).status_code == 403

    for emp in ("WH-411", "DL-501"):
        await _staff_login(client, emp)
        assert (await client.get("/api/v1/operations/orders")).status_code == 403
        assert (await client.get(f"/api/v1/operations/orders/{order_code}")).status_code == 403
