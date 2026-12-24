"""Round 2 solutions: order edit / add items / substitution, returns, accessory fit."""

from __future__ import annotations

import asyncio
import hmac
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select, update

from app.core.config import get_settings
from app.core.time import today_ist
from app.db.session import get_session_factory
from app.models.catalogue import Product, Sku
from app.models.fulfilment import PickingLine, PickingTask
from app.models.inventory import StockLevel
from app.models.order_edits import OrderEdit, OrderPaymentAdjustment, SubstitutionRequest
from app.models.orders import Order, OrderItem
from app.services import substitution_service as subs
from app.services.order_edit_service import revert_unpaid_order_edits_in_session


async def _login(client: AsyncClient, phone: str) -> dict[str, str]:
    await asyncio.sleep(1.2)
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    r1 = await client.post(
        "/api/v1/auth/customer/otp/send", headers={"X-CSRF-Token": csrf}, json={"phone": phone}
    )
    assert r1.status_code == 200, r1.text
    otp = (await client.get(f"/api/v1/dev/otp-inbox?phone={phone}")).json()["data"]["code"]
    r2 = await client.post(
        "/api/v1/auth/customer/otp/verify",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone, "code": otp},
    )
    assert r2.status_code == 200, r2.text
    csrf = client.cookies["hm_csrf"]
    await client.patch(
        "/api/v1/customer/profile",
        headers={"X-CSRF-Token": csrf},
        json={"fullName": "Round Two", "email": f"{phone}@example.com", "acceptTerms": True},
    )
    return {"X-CSRF-Token": csrf}


async def _address(client: AsyncClient, headers: dict[str, str], phone: str) -> str:
    r = await client.post(
        "/api/v1/customer/addresses",
        headers=headers,
        json={
            "label": "Home",
            "recipientName": "Round Two",
            "phone": phone,
            "line1": "99 Avinashi Rd",
            "area": "Peelamedu",
            "city": "Coimbatore",
            "state": "Tamil Nadu",
            "pincode": "641004",
        },
    )
    assert r.status_code in (200, 201), r.text
    return str(r.json()["data"]["id"])


async def _plain_sku_code(extra: int = 0) -> str:
    async with get_session_factory()() as db:
        rows = (
            await db.scalars(
                select(Sku.sku_code)
                .join(Product, Product.id == Sku.product_id)
                .where(
                    Sku.active.is_(True),
                    Product.active.is_(True),
                    Sku.sold_by_weight.is_(False),
                    ~Product.handling.overlap(["heavy", "two_person", "restricted_flammable"]),
                    Product.department == "food",
                )
                .order_by(Sku.sku_code)
                .limit(extra + 1)
            )
        ).all()
        return str(rows[extra])


async def _paid_order(
    client: AsyncClient, phone: str, *, qty: int = 1, sku_code: str | None = None
) -> tuple[str, dict[str, str]]:
    headers = await _login(client, phone)
    addr = await _address(client, headers, phone)
    sku_code = sku_code or await _plain_sku_code()
    tomorrow = (today_ist() + timedelta(days=1)).isoformat()
    s1 = await client.post(
        "/api/v1/checkout/sessions",
        headers=headers,
        json={
            "source": "buy_now",
            "items": [{"skuCode": sku_code, "qty": qty}],
            "addressId": addr,
            "slotDate": tomorrow,
            "slotCode": "s-09",
            "paymentMethod": "upi",
        },
    )
    assert s1.status_code in (200, 201), s1.text
    sd = s1.json()["data"]
    pay = await client.post(
        f"/api/v1/checkout/sessions/{sd['sessionCode']}/pay",
        headers={**headers, "Idempotency-Key": f"pay-{phone}"},
        json={"paymentMethod": "upi", "expectedQuoteVersion": sd["quoteVersion"]},
    )
    assert pay.status_code == 200, pay.text
    pd = pay.json()["data"]
    gw_pay = f"pay_mock_{pd['orderCode']}"
    sig = hmac.new(
        (get_settings().razorpay_key_secret or "mock_secret").encode(),
        f"{pd['payment']['gatewayOrderId']}|{gw_pay}".encode(),
        sha256,
    ).hexdigest()
    ver = await client.post(
        f"/api/v1/checkout/sessions/{sd['sessionCode']}/verify",
        headers={**headers, "Idempotency-Key": f"ver-{phone}"},
        json={
            "gatewayOrderId": pd["payment"]["gatewayOrderId"],
            "gatewayPaymentId": gw_pay,
            "signature": sig,
        },
    )
    assert ver.status_code == 200, ver.text
    return str(pd["orderCode"]), headers


async def _age_order(order_code: str, minutes: float) -> None:
    async with get_session_factory()() as db:
        await db.execute(
            update(Order)
            .where(Order.order_code == order_code)
            .values(created_at=datetime.now(UTC) - timedelta(minutes=minutes))
        )
        await db.commit()


async def _line_code(order_code: str) -> str:
    async with get_session_factory()() as db:
        o = await db.scalar(select(Order).where(Order.order_code == order_code))
        oi = await db.scalar(select(OrderItem).where(OrderItem.order_id == o.id))
        return str(oi.line_code)


async def _preview(
    client: AsyncClient, headers: dict[str, str], code: str, changes: list[dict[str, Any]]
) -> Any:
    return await client.post(
        f"/api/v1/me/orders/{code}/edit-preview", headers=headers, json={"changes": changes}
    )


async def _edit(
    client: AsyncClient,
    headers: dict[str, str],
    code: str,
    changes: list[dict[str, Any]],
    key: str,
) -> Any:
    pv = await _preview(client, headers, code, changes)
    assert pv.status_code == 200, pv.text
    return await client.post(
        f"/api/v1/me/orders/{code}/edit",
        headers={**headers, "Idempotency-Key": key},
        json={"changes": changes, "quoteVersion": pv.json()["data"]["quoteVersion"]},
    )


async def _start_picking(order_code: str) -> None:
    async with get_session_factory()() as db:
        o = await db.scalar(select(Order).where(Order.order_code == order_code))
        task = await db.scalar(select(PickingTask).where(PickingTask.order_id == o.id))
        if task is None:
            task = PickingTask(
                task_code=f"PICK-T-{order_code[-4:]}",
                order_id=o.id,
                warehouse_code=o.warehouse_code,
                assigned_to="WH-411",
                status="in_progress",
            )
            db.add(task)
        else:
            task.status = "in_progress"
            task.assigned_to = "WH-411"
        await db.commit()


@pytest.mark.asyncio
async def test_r2_1_edit_window_and_cancel(client: AsyncClient) -> None:
    code, h = await _paid_order(client, "+919876600001", qty=2)
    line = await _line_code(code)
    res = await _edit(client, h, code, [{"kind": "qty", "lineId": line, "qty": 1}], "e1")
    assert res.status_code == 200, res.text
    assert res.json()["data"]["status"] == "applied"
    acts = (await client.get(f"/api/v1/orders/{code}")).json()["data"]["actions"]
    assert acts["edit"]["allowed"] is True, acts

    await _age_order(code, 5 + 1 / 60)
    late = await _preview(client, h, code, [{"kind": "qty", "lineId": line, "qty": 2}])
    assert late.status_code == 423
    assert late.json()["error"]["code"] == "EDIT_WINDOW_CLOSED"
    cancel = await client.post(
        f"/api/v1/me/orders/{code}/cancel",
        headers={**h, "Idempotency-Key": "c1"},
        json={"reason": "changed my mind"},
    )
    assert cancel.status_code == 423

    code2, h2 = await _paid_order(client, "+919876600002", qty=2)
    await _start_picking(code2)
    line2 = await _line_code(code2)
    blocked = await _preview(client, h2, code2, [{"kind": "qty", "lineId": line2, "qty": 1}])
    assert blocked.status_code == 423


@pytest.mark.asyncio
async def test_r2_2_prepaid_increase_reverts_when_unpaid(client: AsyncClient) -> None:
    code, h = await _paid_order(client, "+919876600003", qty=1)
    line = await _line_code(code)
    async with get_session_factory()() as db:
        sku_id = await db.scalar(select(OrderItem.sku_id).where(OrderItem.line_code == line))
        reserved_before = (
            await db.scalar(select(StockLevel.reserved).where(StockLevel.sku_id == sku_id))
        ) or 0
    res = await _edit(client, h, code, [{"kind": "qty", "lineId": line, "qty": 3}], "e2")
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["status"] == "pending_payment"
    assert data["payment"]["amountPaise"] > 0
    again = await _edit(client, h, code, [{"kind": "qty", "lineId": line, "qty": 4}], "e2b")
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "EDIT_PENDING_PAYMENT"

    async with get_session_factory()() as db:
        reserved_mid = await db.scalar(
            select(StockLevel.reserved).where(StockLevel.sku_id == sku_id)
        )
        assert reserved_mid == reserved_before + 2
        await db.execute(
            update(OrderPaymentAdjustment).values(
                expires_at=datetime.now(UTC) - timedelta(minutes=1)
            )
        )
        n = await revert_unpaid_order_edits_in_session(db, None)
        await db.commit()
        assert n == 1
        edit = await db.scalar(select(OrderEdit).order_by(OrderEdit.created_at.desc()))
        assert edit.status == "reverted"
        reserved_after = await db.scalar(
            select(StockLevel.reserved).where(StockLevel.sku_id == sku_id)
        )
        assert reserved_after == reserved_before
        o = await db.scalar(select(Order).where(Order.order_code == code))
        item = await db.scalar(select(OrderItem).where(OrderItem.order_id == o.id))
        assert item.qty_ordered == 1


@pytest.mark.asyncio
async def test_r2_3_decrease_refunds_cod_lowers_due_fee_unchanged(client: AsyncClient) -> None:
    code, h = await _paid_order(client, "+919876600004", qty=3)
    line = await _line_code(code)
    async with get_session_factory()() as db:
        o = await db.scalar(select(Order).where(Order.order_code == code))
        fee_before = o.delivery_fee_paise
        total_before = o.final_payable_paise
    res = await _edit(client, h, code, [{"kind": "qty", "lineId": line, "qty": 1}], "e3")
    assert res.status_code == 200, res.text
    assert res.json()["data"]["refund"]["amountPaise"] > 0
    async with get_session_factory()() as db:
        o = await db.scalar(select(Order).where(Order.order_code == code))
        assert o.delivery_fee_paise == fee_before
        assert o.final_payable_paise < total_before
        adj = await db.scalar(
            select(OrderPaymentAdjustment).where(
                OrderPaymentAdjustment.order_id == o.id,
                OrderPaymentAdjustment.direction == "refund",
            )
        )
        assert adj is not None and adj.amount_paise > 0

    code2, h2 = await _paid_order(client, "+919876600005", qty=3)
    line2 = await _line_code(code2)
    async with get_session_factory()() as db:
        await db.execute(
            update(Order)
            .where(Order.order_code == code2)
            .values(
                payment_method="cod", advance_paid_paise=0, cod_due_paise=Order.final_payable_paise
            )
        )
        await db.commit()
        o2 = await db.scalar(select(Order).where(Order.order_code == code2))
        due_before = o2.cod_due_paise
    res2 = await _edit(client, h2, code2, [{"kind": "qty", "lineId": line2, "qty": 1}], "e3b")
    assert res2.status_code == 200, res2.text
    async with get_session_factory()() as db:
        o2 = await db.scalar(select(Order).where(Order.order_code == code2))
        assert o2.cod_due_paise < due_before


@pytest.mark.asyncio
async def test_r2_4_add_items_windows_and_vehicle_rule(client: AsyncClient) -> None:
    code, h = await _paid_order(client, "+919876600006", qty=1)
    other = await _plain_sku_code(1)
    await _age_order(code, 60)
    elig = await client.get(f"/api/v1/me/open-orders/eligible?skuId={other}")
    assert elig.status_code == 200
    assert [e["orderCode"] for e in elig.json()["data"]] == [code]
    pv = await client.post(
        f"/api/v1/me/orders/{code}/add-items/preview",
        headers=h,
        json={"items": [{"skuId": other, "qty": 1}]},
    )
    assert pv.status_code == 200, pv.text

    async with get_session_factory()() as db:
        heavy = await db.scalar(
            select(Sku.sku_code)
            .join(Product, Product.id == Sku.product_id)
            .where(Product.handling.overlap(["heavy", "two_person"]), Sku.active.is_(True))
            .limit(1)
        )
    assert heavy is not None
    bad = await client.post(
        f"/api/v1/me/orders/{code}/add-items/preview",
        headers=h,
        json={"items": [{"skuId": heavy, "qty": 1}]},
    )
    assert bad.status_code == 422
    assert bad.json()["error"]["code"] == "NEEDS_SEPARATE_DELIVERY"

    code2, h2 = await _paid_order(client, "+919876600007", qty=1)
    async with get_session_factory()() as db:
        await db.execute(
            update(Order)
            .where(Order.order_code == code2)
            .values(payment_method="cod", advance_paid_paise=0, payment_status="pending")
        )
        await db.commit()
    await _age_order(code2, 6)
    closed = await client.post(
        f"/api/v1/me/orders/{code2}/add-items/preview",
        headers=h2,
        json={"items": [{"skuId": other, "qty": 1}]},
    )
    assert closed.status_code == 423
    assert closed.json()["error"]["code"] == "ADD_WINDOW_CLOSED"


@pytest.mark.asyncio
async def test_r2_5_substitution_candidates_and_expiry(client: AsyncClient) -> None:
    code, _h = await _paid_order(client, "+919876600008", qty=2)
    await _start_picking(code)
    async with get_session_factory()() as db:
        o = await db.scalar(select(Order).where(Order.order_code == code))
        oi = await db.scalar(select(OrderItem).where(OrderItem.order_id == o.id))
        task = await db.scalar(select(PickingTask).where(PickingTask.order_id == o.id))
        pl = await db.scalar(select(PickingLine).where(PickingLine.order_item_id == oi.id))
        if pl is None:
            pl = PickingLine(
                picking_task_id=task.id,
                order_item_id=oi.id,
                bin_code=oi.bin_code,
                required_qty=oi.qty_ordered,
            )
            db.add(pl)
            await db.flush()
        cfg = await subs.subst_settings(db)
        cands = await subs.build_candidates(db, order=o, oi=oi, short_qty=1, cfg=cfg)
        orig = await db.scalar(select(Sku).where(Sku.id == oi.sku_id))
        orig_prod = await db.scalar(select(Product).where(Product.id == orig.product_id))
        band = int(cfg["priceBandPct"])
        assert len(cands) <= int(cfg["candidates"])
        for c in cands:
            sku = await db.scalar(select(Sku).where(Sku.sku_code == c["skuId"]))
            prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
            assert prod.category_code == orig_prod.category_code
            assert abs(c["pricePaise"] - oi.unit_price_paise) <= oi.unit_price_paise * band / 100
            assert sku.sku_code != orig.sku_code

        # remove_refund on expiry removes + refunds
        now = datetime.now(UTC)
        req = SubstitutionRequest(
            request_code="SR-T-0001",
            order_id=o.id,
            order_item_id=oi.id,
            pick_task_id=task.id,
            short_qty=1,
            candidates=[
                {
                    "skuId": orig.sku_code,
                    "productName": "Pricier",
                    "image": None,
                    "unit": "1",
                    "pricePaise": oi.unit_price_paise + 500,
                    "diffPaise": 500,
                    "matchReason": "x",
                }
            ],
            pref="best_match",
            status="waiting",
            expires_at=now - timedelta(seconds=1),
        )
        db.add(req)
        await db.flush()
        items_before = len(
            (await db.scalars(select(OrderItem).where(OrderItem.order_id == o.id))).all()
        )
        n = await subs.expire_substitution_requests_in_session(db, None, at=now)
        assert n == 1
        await db.refresh(req)
        assert req.status == "expired"  # pricier best_match is never auto-picked
        items_after = len(
            (await db.scalars(select(OrderItem).where(OrderItem.order_id == o.id))).all()
        )
        assert items_after == items_before
        refunds = (
            await db.scalars(
                select(OrderPaymentAdjustment).where(
                    OrderPaymentAdjustment.substitution_id == req.id,
                    OrderPaymentAdjustment.direction == "refund",
                )
            )
        ).all()
        assert refunds and sum(r.amount_paise for r in refunds) == oi.unit_price_paise
        await db.rollback()
