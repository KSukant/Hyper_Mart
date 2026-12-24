"""Round 2 solutions: order edit / add items / substitution, returns, accessory fit."""

from __future__ import annotations

import asyncio
import hmac
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select, text, update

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
from app.services.samples_service import _owner_engine


async def _login(client: AsyncClient, phone: str) -> dict[str, str]:
    await asyncio.sleep(1.2)
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    r1 = await client.post(
        "/api/v1/auth/customer/otp/send", headers={"X-CSRF-Token": csrf}, json={"phone": phone}
    )
    if r1.status_code == 429:
        wait = int(r1.json()["error"]["details"].get("retryAfterSeconds", 3))
        await asyncio.sleep(wait + 0.5)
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
    if sd.get("ackRequired"):
        ack = await client.patch(
            f"/api/v1/checkout/sessions/{sd['sessionCode']}",
            headers=headers,
            json={"returnRulesAck": True},
        )
        assert ack.status_code == 200, ack.text
        sd = ack.json()["data"]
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


# ───────────────────────────── Part 2: returns ─────────────────────────────
from types import SimpleNamespace  # noqa: E402

from app.models.catalogue import Price, ReturnPolicy  # noqa: E402
from app.models.inventory import StockReservation  # noqa: E402
from app.models.refunds import Refund  # noqa: E402
from app.models.returns import Return  # noqa: E402
from app.services import returns_policy_service as rps  # noqa: E402
from app.services import returns_v2_service as rv2  # noqa: E402

RIDER: Any = SimpleNamespace(
    employee_id="DL-501", role_code="delivery_partner", scope="assigned_only", warehouse_code=None
)


def _qc_actor(warehouse: str) -> Any:
    return SimpleNamespace(
        employee_id="WH-411",
        role_code="warehouse_manager",
        scope="own_warehouse",
        warehouse_code=warehouse,
    )


async def _fashion_pair() -> tuple[str, str]:
    """Two sizes of one fashion product: same price, plenty of stock."""
    async with get_session_factory()() as db:
        prods = (
            await db.scalars(
                select(Product).where(
                    Product.department == "fashion", Product.return_policy_code == "rp-fashion"
                )
            )
        ).all()
        for p in prods:
            skus = (
                await db.scalars(select(Sku).where(Sku.product_id == p.id, Sku.active.is_(True)))
            ).all()
            good: list[tuple[int, str]] = []
            for s in skus:
                price = await db.scalar(
                    select(Price.price_paise)
                    .where(Price.sku_id == s.id)
                    .order_by(Price.effective_from.desc())
                )
                st = await db.scalar(
                    select(StockLevel).where(
                        StockLevel.sku_id == s.id, StockLevel.warehouse_code == "wh-cbe-01"
                    )
                )
                if st and st.on_hand - st.reserved - st.picked - st.packed >= 5 and price:
                    good.append((int(price), s.sku_code))
            for a in good:
                for b in good:
                    if a[0] == b[0] and a[1] != b[1] and a[0] < 200000:
                        return a[1], b[1]
    raise AssertionError("no fashion size pair with stock")


async def _deliver(order_code: str, days_ago: float = 1) -> None:
    async with get_session_factory()() as db:
        await db.execute(
            update(Order)
            .where(Order.order_code == order_code)
            .values(status="delivered", updated_at=datetime.now(UTC) - timedelta(days=days_ago))
        )
        await db.commit()


async def _request_return(
    client: AsyncClient, headers: dict[str, str], order_code: str, key: str, **extra: Any
) -> Any:
    line = await _line_code(order_code)
    body = {
        "lines": [{"lineId": line, "qty": 1, "reason": "changed_mind", "evidenceKeys": []}],
        "resolution": "refund",
        "refundMethod": "original",
        "pickupSlotId": "s-09",
        "pickupDate": (today_ist() + timedelta(days=1)).isoformat(),
        **extra,
    }
    return await client.post(
        f"/api/v1/me/orders/{order_code}/returns",
        headers={**headers, "Idempotency-Key": key},
        json=body,
    )


async def _pickup_to_qc(
    client: AsyncClient, headers: dict[str, str], rid: str, *, mismatch: bool
) -> None:
    async with get_session_factory()() as db:
        await db.execute(
            update(Return).where(Return.return_code == rid).values(pickup_partner_id="DL-501")
        )
        await db.commit()
    code = (await client.get(f"/api/v1/me/returns/{rid}/pickup-code")).json()["data"]
    async with get_session_factory()() as db:
        scan = await rv2.scan(db, None, actor=RIDER, token=code["qrPayload"], short_code=None)
        checklist = [{"key": c["key"], "pass": True} for c in scan["checklist"]]
        out = await rv2.record_check(
            db, None, actor=RIDER, return_code=rid, checklist=checklist,
            photos=["ret/photo1.jpg"] if mismatch else [], serial_seen=None,
            mismatch=mismatch, note="Looks different from the listing" if mismatch else None,
        )  # fmt: skip
        assert out["mismatch"] is mismatch
    hc = await client.post(
        f"/api/v1/me/returns/{rid}/handover-confirm", headers=headers, json={"kind": "handover"}
    )
    assert hc.status_code == 200, hc.text
    async with get_session_factory()() as db:
        done = await rv2.complete_pickup(db, None, actor=RIDER, return_code=rid)
        assert done["status"] == "qc_pending"


@pytest.mark.asyncio
async def test_r2_6_eligibility_uses_order_snapshot(client: AsyncClient) -> None:
    sku_a, _ = await _fashion_pair()
    code, h = await _paid_order(client, "+919876600006", sku_code=sku_a)
    await _deliver(code, days_ago=3)
    el = (await client.get(f"/api/v1/me/orders/{code}/returns/eligibility")).json()["data"]
    line = el["lines"][0]
    assert line["eligible"] is True and line["type"] == "returnable"
    until_before = line["returnUntil"]

    # Admin tightens the policy to 1 day. The order was placed under version 1.
    actor: Any = SimpleNamespace(employee_id="ADM-001", role_code="super_admin")
    async with get_session_factory()() as db:
        pol = await db.scalar(select(ReturnPolicy).where(ReturnPolicy.policy_code == "rp-fashion"))
        assert pol is not None
        orig = (await rps.list_versions(db, pol.id))[0]["rules"]
        await rps.create_version(
            db,
            policy_id=pol.id,
            rules=rps.RulesIn(type="returnable", windowDays=1),
            summary=None,
            actor=actor,
        )
    try:
        el2 = (await client.get(f"/api/v1/me/orders/{code}/returns/eligibility")).json()["data"]
        assert el2["lines"][0]["eligible"] is True
        assert el2["lines"][0]["returnUntil"] == until_before
        res = await _request_return(client, h, code, "r6-create")
        assert res.status_code == 201, res.text
        assert res.json()["data"]["status"] == "pickup_scheduled"
    finally:
        async with get_session_factory()() as db:
            pol = await db.scalar(
                select(ReturnPolicy).where(ReturnPolicy.policy_code == "rp-fashion")
            )
            assert pol is not None
            await rps.create_version(
                db, policy_id=pol.id, rules=rps.RulesIn(**orig), summary=None, actor=actor
            )


@pytest.mark.asyncio
async def test_r2_7_checkout_ack_only_for_special_rules(client: AsyncClient) -> None:
    phone = "+919876600007"
    headers = await _login(client, phone)
    addr = await _address(client, headers, phone)
    async with get_session_factory()() as db:
        special = await db.scalar(
            select(Sku.sku_code)
            .join(Product, Product.id == Sku.product_id)
            .where(Product.return_policy_code == "rp-packaged-food", Sku.active.is_(True))
            .order_by(Sku.sku_code)
        )
    normal_a, _ = await _fashion_pair()
    tomorrow = (today_ist() + timedelta(days=1)).isoformat()

    async def _session(sku: str) -> dict[str, Any]:
        r = await client.post(
            "/api/v1/checkout/sessions",
            headers=headers,
            json={
                "source": "buy_now",
                "items": [{"skuCode": sku, "qty": 1}],
                "addressId": addr,
                "slotDate": tomorrow,
                "slotCode": "s-09",
                "paymentMethod": "upi",
            },
        )
        assert r.status_code in (200, 201), r.text
        return dict(r.json()["data"])

    plain = await _session(normal_a)
    assert plain["ackRequired"] is False and plain["returnRules"]

    sd = await _session(str(special))
    assert sd["ackRequired"] is True and len(sd["ackLines"]) == 1
    pay = await client.post(
        f"/api/v1/checkout/sessions/{sd['sessionCode']}/pay",
        headers={**headers, "Idempotency-Key": "r7-pay-1"},
        json={"paymentMethod": "upi", "expectedQuoteVersion": sd["quoteVersion"]},
    )
    assert pay.status_code == 422 and pay.json()["error"]["code"] == "RETURN_ACK_REQUIRED"

    pr = await client.patch(
        f"/api/v1/checkout/sessions/{sd['sessionCode']}",
        headers=headers,
        json={"returnRulesAck": True},
    )
    assert pr.status_code == 200, pr.text
    d2 = pr.json()["data"]
    assert d2["ackRequired"] is False
    pay2 = await client.post(
        f"/api/v1/checkout/sessions/{sd['sessionCode']}/pay",
        headers={**headers, "Idempotency-Key": "r7-pay-2"},
        json={"paymentMethod": "upi", "expectedQuoteVersion": d2["quoteVersion"]},
    )
    assert pay2.status_code == 200, pay2.text
    async with get_session_factory()() as db:
        o = await db.scalar(
            select(Order).where(Order.order_code == pay2.json()["data"]["orderCode"])
        )
        assert o is not None and o.return_rules_ack_at is not None
        assert len(o.return_rules_ack_lines or []) == 1


@pytest.mark.asyncio
async def test_r2_8_pickup_mismatch_holds_refund_qc_decides(client: AsyncClient) -> None:
    sku_a, _ = await _fashion_pair()
    code, h = await _paid_order(client, "+919876600008", sku_code=sku_a)
    await _deliver(code)
    rid = (await _request_return(client, h, code, "r8-a")).json()["data"]["returnId"]
    await _pickup_to_qc(client, h, rid, mismatch=True)
    async with get_session_factory()() as db:
        ret = await db.scalar(select(Return).where(Return.return_code == rid))
        assert ret is not None and ret.refund_hold is True and ret.mismatch is True
        wh = (await db.scalar(select(Order.warehouse_code).where(Order.order_code == code))) or ""
        assert (await db.scalar(select(Refund).where(Refund.order_id == ret.order_id))) is None
        out = await rv2.qc_decide(
            db, None, actor=_qc_actor(wh), return_code=rid, result="passed", notes=None, photos=[]
        )
        assert out["status"] == "refunded" and out["refundCode"]
        refund = await db.scalar(select(Refund).where(Refund.refund_code == out["refundCode"]))
        assert refund is not None and refund.refund_source == "return" and refund.amount_paise > 0

    # Second return: QC fails, so no refund is created.
    code2, h2 = await _paid_order(client, "+919876600018", sku_code=sku_a)
    await _deliver(code2)
    rid2 = (await _request_return(client, h2, code2, "r8-b")).json()["data"]["returnId"]
    await _pickup_to_qc(client, h2, rid2, mismatch=False)
    async with get_session_factory()() as db:
        wh2 = (await db.scalar(select(Order.warehouse_code).where(Order.order_code == code2))) or ""
        out2 = await rv2.qc_decide(
            db, None, actor=_qc_actor(wh2), return_code=rid2, result="failed",
            notes="Item is worn", photos=["qc/p1.jpg"],
        )  # fmt: skip
        assert out2["status"] == "qc_failed" and out2["refundCode"] is None
        ret2 = await db.scalar(select(Return).where(Return.return_code == rid2))
        assert ret2 is not None
        assert (await db.scalar(select(Refund).where(Refund.order_id == ret2.order_id))) is None


@pytest.mark.asyncio
async def test_r2_9_size_exchange_reserves_and_releases_on_failed_check(
    client: AsyncClient,
) -> None:
    sku_a, sku_b = await _fashion_pair()
    code, h = await _paid_order(client, "+919876600009", sku_code=sku_a)
    await _deliver(code)

    async def _reserved(sku_code: str) -> int:
        async with get_session_factory()() as db:
            sid = await db.scalar(select(Sku.id).where(Sku.sku_code == sku_code))
            st = await db.scalar(
                select(StockLevel).where(
                    StockLevel.sku_id == sid, StockLevel.warehouse_code == "wh-cbe-01"
                )
            )
            return int(st.reserved) if st else 0

    before = await _reserved(sku_b)
    res = await _request_return(
        client, h, code, "r9-ex", resolution="size_exchange", exchangeSkuId=sku_b, refundMethod=None
    )
    assert res.status_code == 201, res.text
    rid = res.json()["data"]["returnId"]
    assert await _reserved(sku_b) == before + 1

    async with get_session_factory()() as db:
        await db.execute(
            update(Return).where(Return.return_code == rid).values(pickup_partner_id="DL-501")
        )
        await db.commit()
    tok = (await client.get(f"/api/v1/me/returns/{rid}/pickup-code")).json()["data"]["qrPayload"]
    async with get_session_factory()() as db:
        scan = await rv2.scan(db, None, actor=RIDER, token=tok, short_code=None)
        assert scan["exchange"] is not None
        checklist = [{"key": c["key"], "pass": False} for c in scan["checklist"]]
        out = await rv2.record_check(
            db, None, actor=RIDER, return_code=rid, checklist=checklist,
            photos=["ret/worn.jpg"], serial_seen=None, mismatch=False, note=None,
        )  # fmt: skip
        assert out["exchangeBlocked"] is True
        with pytest.raises(Exception) as exc:
            await rv2.exchange_handover(db, None, actor=RIDER, return_code=rid)
        assert "new item" in str(exc.value) or getattr(exc.value, "code", "") == "INVALID_STATE"
    assert await _reserved(sku_b) == before
    async with get_session_factory()() as db:
        ret = await db.scalar(select(Return).where(Return.return_code == rid))
        assert ret is not None and ret.exchange_state == "released"
        active = await db.scalar(
            select(StockReservation).where(
                StockReservation.order_code == f"{rid}-EX", StockReservation.released_at.is_(None)
            )
        )
        assert active is None


# ───────────────────────────── Part 3: accessory fit ─────────────────────────────
from app.services import compat_service as compat  # noqa: E402


@pytest.mark.asyncio
async def test_r2_10_compat_unknown_ack_and_ownership(client: AsyncClient) -> None:
    admin: Any = SimpleNamespace(employee_id="ADM-001", role_code="super_admin")
    async with get_session_factory()() as db:
        prod = await db.scalar(select(Product).where(Product.product_code == "p-elec-005"))
        assert prod is not None
        sku_code = str(await db.scalar(select(Sku.sku_code).where(Sku.product_id == prod.id)))
        prior_type = prod.accessory_type
        prod.accessory_type = "charger"
        await db.commit()
        slug = prod.slug
        model = await compat.admin_create_model(
            db,
            actor=admin,
            body={
                "type": "phone",
                "brand": "R2Test",
                "model": "Galaxy S23 R2",
                "aliases": ["r2s23"],
            },
        )
    dev = model["id"]
    try:
        # The customer saves the phone as the main device.
        headers = await _login(client, "+919876600010")
        add = await client.post(
            "/api/v1/me/fit-devices",
            headers=headers,
            json={"deviceModelId": dev, "isPrimary": True},
        )
        assert add.status_code == 201, add.text
        fit_id = add.json()["data"]["id"]
        assert add.json()["data"]["isPrimary"] is True

        # No row = unknown. Never inferred.
        r = await client.get(f"/api/v1/products/{slug}/compatibility?device={dev}")
        assert r.json()["data"]["status"] == "unknown"

        # Admin says it doesn't fit.
        async with get_session_factory()() as db:
            await compat.admin_put_compat(
                db,
                actor=admin,
                rows=[
                    {
                        "productId": "p-elec-005",
                        "deviceModelId": dev,
                        "status": "not_compatible",
                        "note": "Needs 45 W",
                    }
                ],
            )
        r = await client.get(f"/api/v1/products/{slug}/compatibility?device={dev}")
        assert r.json()["data"]["status"] == "not_compatible"

        # Checkout: the not_compatible line needs the ack before the order is placed.
        addr = await _address(client, headers, "+919876600010")
        s = await client.post(
            "/api/v1/checkout/sessions",
            headers=headers,
            json={
                "source": "buy_now",
                "items": [{"skuCode": sku_code, "qty": 1}],
                "addressId": addr,
                "slotDate": (today_ist() + timedelta(days=1)).isoformat(),
                "slotCode": "s-09",
                "paymentMethod": "upi",
            },
        )
        assert s.status_code in (200, 201), s.text
        sd = s.json()["data"]
        assert sd["compat"][sku_code]["status"] == "not_compatible"
        assert sd["compatAckRequired"] is True

        async def pay(data: dict[str, Any], key: str) -> Any:
            return await client.post(
                f"/api/v1/checkout/sessions/{data['sessionCode']}/pay",
                headers={**headers, "Idempotency-Key": key},
                json={"paymentMethod": "upi", "expectedQuoteVersion": data["quoteVersion"]},
            )

        if sd.get("ackRequired"):  # electronics return rules, unrelated to fit
            sd = (
                await client.patch(
                    f"/api/v1/checkout/sessions/{sd['sessionCode']}",
                    headers=headers,
                    json={"returnRulesAck": True},
                )
            ).json()["data"]
        blocked = await pay(sd, "r10-pay-1")
        assert blocked.status_code == 422
        assert blocked.json()["error"]["code"] == "COMPAT_ACK_REQUIRED"

        ok = await client.patch(
            f"/api/v1/checkout/sessions/{sd['sessionCode']}",
            headers=headers,
            json={"compatAck": {sku_code: True}},
        )
        assert ok.status_code == 200, ok.text
        placed = await pay(ok.json()["data"], "r10-pay-2")
        assert placed.status_code == 200, placed.text
        async with get_session_factory()() as db:
            item = await db.scalar(
                select(OrderItem)
                .join(Order, Order.id == OrderItem.order_id)
                .where(Order.order_code == placed.json()["data"]["orderCode"])
            )
            assert item is not None
            assert item.compat_result == "not_compatible" and item.compat_ack_other_device is True

        # Another customer cannot touch this fit device.
        await _login(client, "+919876600011")
        other = await client.patch(
            f"/api/v1/me/fit-devices/{fit_id}", headers=await _csrf(client), json={"nickname": "x"}
        )
        assert other.status_code == 404
    finally:
        async with get_session_factory()() as db:
            await db.execute(
                update(Product)
                .where(Product.product_code == "p-elec-005")
                .values(accessory_type=prior_type)
            )
            await db.commit()
        # Remove only what this test created, by id. The app role cannot delete these
        # tables, so the owner connection does it.
        eng = _owner_engine(get_settings())
        try:
            async with eng.begin() as conn:
                dm_id = await conn.scalar(
                    text("SELECT id FROM device_models WHERE device_code = :c"), {"c": dev}
                )
                if dm_id is not None:
                    for tbl in (
                        "accessory_compatibility",
                        "customer_fit_devices",
                        "compat_requests",
                    ):
                        await conn.execute(
                            text(f"DELETE FROM {tbl} WHERE device_model_id = :d"),  # noqa: S608
                            {"d": dm_id},
                        )
                    await conn.execute(
                        text(
                            "UPDATE order_items SET compat_device_model_id = NULL "
                            "WHERE compat_device_model_id = :d"
                        ),
                        {"d": dm_id},
                    )
                    await conn.execute(
                        text("DELETE FROM device_models WHERE id = :d"), {"d": dm_id}
                    )
        finally:
            await eng.dispose()


async def _csrf(client: AsyncClient) -> dict[str, str]:
    return {"X-CSRF-Token": client.cookies["hm_csrf"]}
