"""Round 2 Part 1: edit windows, edit preview/apply, add-items, payment adjustments."""

from __future__ import annotations

import json
import zlib
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.time import IST
from app.integrations.razorpay import RazorpayGateway, verify_checkout_signature
from app.models.catalogue import Sku
from app.models.fulfilment import PickingLine, PickingTask
from app.models.governance import AuditLog
from app.models.identity import Customer
from app.models.inventory import Bin, StockLevel, StockMovement, StockReservation
from app.models.order_edits import OrderEdit, OrderPaymentAdjustment
from app.models.orders import Order, OrderItem, OrderStatusHistory
from app.models.payments import Payment
from app.models.refunds import Refund
from app.models.wallet import WalletLedger
from app.services.compat_service import assert_fit_ack, not_compatible_skus
from app.services.inventory_service import reserve_stock
from app.services.pricing_engine import get_effective_settings, quote_cart
from app.services.returns_policy_service import stamp_for

EDITABLE_STATUSES = ("placed", "confirmed", "on_hold", "released")
PICKING_STARTED_STATUSES = ("in_progress", "completed", "blocked")
SUBST_PREFS = ("remove_refund", "best_match", "call_me")

EDIT_DEFAULTS = {
    "windowMinutes": 5,
    "addItemsPrepaidMinutes": 90,
    "addItemsCodMinutes": 5,
    "extraPaymentMinutes": 10,
}

CLOSED_TEXT = "Changes are allowed for 5 minutes after ordering. Need help? We're here."


# ---------------------------------------------------------------------------
# settings + windows
# ---------------------------------------------------------------------------
async def edit_settings(db: AsyncSession, redis: Redis | None = None) -> dict[str, int]:
    eff = await get_effective_settings(db, redis)
    merged = dict(EDIT_DEFAULTS)
    group = eff.get("orderEdit")
    if isinstance(group, dict):
        merged.update({k: int(v) for k, v in group.items() if k in EDIT_DEFAULTS})
    return merged


async def picking_started(db: AsyncSession, order_id: UUID) -> bool:
    n = await db.scalar(
        select(func.count())
        .select_from(PickingTask)
        .where(
            PickingTask.order_id == order_id,
            PickingTask.status.in_(PICKING_STARTED_STATUSES),
        )
    )
    return bool(n)


def _is_prepaid(order: Order) -> bool:
    return order.payment_method != "cod"


def _window(
    order: Order, *, minutes: int, started: bool, now: datetime, closed_text: str
) -> dict[str, Any]:
    if order.status == "cancelled":
        return {"allowed": False, "reason": "Order is cancelled", "until": None}
    if order.status == "delivered":
        return {"allowed": False, "reason": "Already delivered", "until": None}
    until = order.created_at + timedelta(minutes=minutes)
    until_iso = until.astimezone(IST).isoformat()
    if order.status not in EDITABLE_STATUSES or started:
        return {"allowed": False, "reason": closed_text, "until": until_iso}
    if _is_prepaid(order) and order.payment_status not in ("successful", "partially_refunded"):
        return {"allowed": False, "reason": "Complete payment to change this order", "until": None}
    if now >= until:
        return {"allowed": False, "reason": closed_text, "until": until_iso}
    return {"allowed": True, "until": until_iso}


async def compute_edit_windows(
    db: AsyncSession,
    order: Order,
    *,
    redis: Redis | None = None,
    now: datetime | None = None,
) -> dict[str, dict[str, Any]]:
    now = now or datetime.now(UTC)
    cfg = await edit_settings(db, redis)
    started = await picking_started(db, order.id)
    edit = _window(
        order,
        minutes=cfg["windowMinutes"],
        started=started,
        now=now,
        closed_text=CLOSED_TEXT,
    )
    add_minutes = cfg["addItemsPrepaidMinutes"] if _is_prepaid(order) else cfg["addItemsCodMinutes"]
    add = _window(
        order,
        minutes=add_minutes,
        started=started,
        now=now,
        closed_text="This order can't take new items now. Add it to a new order instead.",
    )
    return {"edit": edit, "addItems": add}


async def assert_edit_window(
    db: AsyncSession, order: Order, *, redis: Redis | None = None, now: datetime | None = None
) -> None:
    win = (await compute_edit_windows(db, order, redis=redis, now=now))["edit"]
    if not win["allowed"]:
        raise AppError("EDIT_WINDOW_CLOSED", win.get("reason") or CLOSED_TEXT, http_status=423)


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
async def _audit(
    db: AsyncSession,
    *,
    order: Order,
    actor_id: str,
    actor_role: str,
    action: str,
    entity_code: str,
    after: dict[str, Any],
    reason: str | None = None,
    now: datetime,
) -> None:
    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=actor_id,
            actor_role=actor_role,
            action=action,
            entity="order_edit",
            entity_code=entity_code,
            after_state=json.dumps(after, default=str),
            reason=reason,
            at=now,
        )
    )


async def _history(
    db: AsyncSession, *, order: Order, actor_id: str, actor_role: str, note: str, now: datetime
) -> None:
    db.add(
        OrderStatusHistory(
            source=order.source,
            order_id=order.id,
            from_status=order.status,
            to_status=order.status,
            actor_id=actor_id,
            actor_role=actor_role,
            note=note,
            at=now,
        )
    )


async def _notify(
    db: AsyncSession,
    *,
    order: Order,
    event_type: str,
    data: dict[str, Any],
    dedupe: str,
    now: datetime,
) -> None:
    from app.services.notification_service import (
        enqueue_event,
        notification_target_for_customer,
    )

    cust = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
    if cust is None:
        return
    await enqueue_event(
        db,
        event_type=event_type,
        recipient_type="customer",
        recipient_id=notification_target_for_customer(cust),
        entity_code=order.order_code,
        link=f"/orders/{order.order_code}",
        data={"code": order.order_code, **data},
        channels=("in_app", "email"),
        dedupe_key=dedupe,
        source=order.source,
        at=now,
    )


def _rupees(paise: int) -> str:
    whole, rem = divmod(abs(paise), 100)
    return f"{whole}" if rem == 0 else f"{whole}.{rem:02d}"


async def wallet_balance(db: AsyncSession, customer_id: UUID) -> int:
    total = await db.scalar(
        select(func.coalesce(func.sum(WalletLedger.delta_paise), 0)).where(
            WalletLedger.customer_id == customer_id
        )
    )
    return max(0, int(total or 0))


async def _active_lines(db: AsyncSession, order: Order) -> list[OrderItem]:
    return list(
        (
            await db.scalars(
                select(OrderItem)
                .where(OrderItem.order_id == order.id, OrderItem.item_status != "cancelled")
                .order_by(OrderItem.line_code)
            )
        ).all()
    )


async def _handling_of(db: AsyncSession, sku_ids: list[UUID]) -> list[list[str]]:
    from app.models.catalogue import Product

    rows = (
        await db.execute(
            select(Product.handling)
            .join(Sku, Sku.product_id == Product.id)
            .where(Sku.id.in_(sku_ids))
        )
    ).all()
    return [list(r[0] or []) for r in rows]


async def _assert_shipments_editable_for(
    db: AsyncSession, order: Order, sku_ids: list[UUID]
) -> None:
    from app.services.shipment_service import assert_shipments_editable

    await assert_shipments_editable(db, order=order, handling_lists=await _handling_of(db, sku_ids))


async def _sync_order_shipments(db: AsyncSession, order: Order) -> None:
    from app.services.shipment_service import sync_shipments_after_edit

    await db.flush()
    items = await _active_lines(db, order)
    snap = [
        {"skuCode": "x", "qty": 1, "handling": h}
        for h in await _handling_of(db, [i.sku_id for i in items])
    ]
    await sync_shipments_after_edit(db, order=order, items_snapshot=snap)


def _new_sku_codes(calc: dict[str, Any]) -> list[str]:
    """SKUs a change brings into the order (variant swaps only: same-SKU lines were checked)."""
    return [p["sku"].sku_code for p in calc["plan"].values() if p["kind"] == "variant"]


def _stock_units(oi: OrderItem) -> int:
    """Units this line holds in stock reservations: grams if sold by weight, else pieces."""
    if oi.sold_by_weight:
        return int(oi.estimated_weight_grams or 0)
    return int(oi.qty_ordered)


def _line_spec(oi: OrderItem, sku_code: str, qty: int | None = None) -> dict[str, Any]:
    spec: dict[str, Any] = {
        "skuCode": sku_code,
        "qty": 1 if oi.sold_by_weight else int(qty if qty is not None else oi.qty_ordered),
        "weightGrams": None,
    }
    if oi.sold_by_weight:
        spec["weightGrams"] = int(qty if qty is not None else (oi.estimated_weight_grams or 1000))
    return spec


async def _quote(
    db: AsyncSession,
    redis: Redis | None,
    *,
    order: Order,
    customer: Customer,
    lines: list[dict[str, Any]],
) -> dict[str, Any]:
    if not lines:
        return {"lines": [], "summary": {"itemsTotalPaise": 0, "taxInclusivePaise": 0}}
    pin = (order.address_snapshot or {}).get("pincode")
    return await quote_cart(
        db,
        redis,
        lines=lines,
        pincode=str(pin) if pin else None,
        city_code=order.city_code,
        is_member=customer.is_member,
        cod=order.payment_method == "cod",
    )


# ---------------------------------------------------------------------------
# preview
# ---------------------------------------------------------------------------
async def _compute_edit(
    db: AsyncSession,
    redis: Redis | None,
    *,
    order: Order,
    customer: Customer,
    changes: list[dict[str, Any]],
    now: datetime,
) -> dict[str, Any]:
    items = await _active_lines(db, order)
    by_code = {oi.line_code: oi for oi in items}
    sku_ids = {oi.sku_id for oi in items}
    skus = {s.id: s for s in (await db.scalars(select(Sku).where(Sku.id.in_(sku_ids)))).all()}

    seen: set[str] = set()
    plan: dict[str, dict[str, Any]] = {}
    texts: list[str] = []
    for ch in changes:
        kind = ch.get("kind")
        line_id = str(ch.get("lineId") or "")
        oi = by_code.get(line_id)
        if oi is None:
            raise AppError("NOT_FOUND", "Order line not found", http_status=404)
        if line_id in seen:
            raise AppError("VALIDATION_ERROR", "One change per line", http_status=422)
        seen.add(line_id)
        if kind == "qty":
            new_qty = int(ch.get("qty") or ch.get("weightGrams") or 0)
            if new_qty < 1:
                raise AppError("VALIDATION_ERROR", "Quantity must be at least 1", http_status=422)
            plan[line_id] = {"kind": "qty", "qty": new_qty}
            old = int(oi.estimated_weight_grams or 0) if oi.sold_by_weight else oi.qty_ordered
            unit = "g" if oi.sold_by_weight else ""
            texts.append(f"{oi.name} {old}{unit} → {new_qty}{unit}")
        elif kind == "variant":
            target_code = str(ch.get("skuId") or "")
            cur = skus.get(oi.sku_id)
            target = await db.scalar(select(Sku).where(Sku.sku_code == target_code))
            if target is None or cur is None or target.product_id != cur.product_id:
                raise AppError("VALIDATION_ERROR", "That variant isn't available", http_status=422)
            if not target.active:
                raise AppError("OUT_OF_STOCK", f"Sorry, {oi.name} just went out of stock.", 409)
            plan[line_id] = {"kind": "variant", "sku": target}
            texts.append(f"{oi.name}: {cur.sku_code} → {target.sku_code}")
        elif kind == "remove":
            plan[line_id] = {"kind": "remove"}
            texts.append(f"{oi.name} removed")
        else:
            raise AppError("VALIDATION_ERROR", "Unknown change kind", http_status=422)

    old_lines = [_line_spec(oi, skus[oi.sku_id].sku_code) for oi in items]
    new_lines: list[dict[str, Any]] = []
    stock_delta: dict[UUID, int] = {}
    for oi in items:
        p = plan.get(oi.line_code)
        cur_sku = skus[oi.sku_id]
        if p is None:
            new_lines.append(_line_spec(oi, cur_sku.sku_code))
            continue
        # Stock is reserved in units: pieces, or grams for sold-by-weight lines.
        held = _stock_units(oi)
        if p["kind"] == "remove":
            stock_delta[oi.sku_id] = stock_delta.get(oi.sku_id, 0) - held
            continue
        if p["kind"] == "qty":
            new_lines.append(_line_spec(oi, cur_sku.sku_code, p["qty"]))
            stock_delta[oi.sku_id] = stock_delta.get(oi.sku_id, 0) + p["qty"] - held
            continue
        tgt: Sku = p["sku"]
        new_lines.append(_line_spec(oi, tgt.sku_code))
        stock_delta[oi.sku_id] = stock_delta.get(oi.sku_id, 0) - held
        stock_delta[tgt.id] = stock_delta.get(tgt.id, 0) + held

    old_q = await _quote(db, redis, order=order, customer=customer, lines=old_lines)
    new_q = await _quote(db, redis, order=order, customer=customer, lines=new_lines)
    old_items = int(old_q["summary"]["itemsTotalPaise"])
    new_items = int(new_q["summary"]["itemsTotalPaise"])
    delta = new_items - old_items

    # annotate price changes on untouched lines (e.g. an offer no longer applies)
    old_by_sku = {ln["skuCode"]: ln for ln in old_q["lines"]}
    for ln in new_q["lines"]:
        prev = old_by_sku.get(ln["skuCode"])
        if prev and prev["unitFinalPricePaise"] != ln["unitFinalPricePaise"]:
            texts.append(
                f"{ln['name']} price ₹{prev['unitFinalPricePaise'] // 100}"
                f" → ₹{ln['unitFinalPricePaise'] // 100}"
            )

    new_by_sku = {ln["skuCode"]: ln for ln in new_q["lines"]}
    out_lines = []
    for oi in items:
        p = plan.get(oi.line_code)
        if p and p["kind"] == "remove":
            continue
        sku_code = p["sku"].sku_code if p and p["kind"] == "variant" else skus[oi.sku_id].sku_code
        ql = new_by_sku.get(sku_code)
        if ql:
            out_lines.append(
                {
                    "lineId": oi.line_code,
                    "name": oi.name,
                    "qty": ql["qty"],
                    "unitPricePaise": ql["unitFinalPricePaise"],
                    "totalPaise": ql["lineTotalPaise"],
                }
            )

    all_removed = not new_lines
    base_total = int(order.final_payable_paise)
    version_src = json.dumps(
        {"o": str(order.id), "l": new_lines, "d": delta, "u": str(order.updated_at)},
        sort_keys=True,
        default=str,
    )
    quote_version = zlib.crc32(version_src.encode("utf-8")) & 0x7FFFFFFF
    preview = {
        "quoteVersion": quote_version,
        "deltaPaise": delta,
        "allRemoved": all_removed,
        "newQuote": {
            "lines": out_lines,
            "itemsPaise": int(order.items_total_paise) + delta,
            "deliveryPaise": int(order.delivery_fee_paise),
            "totalPaise": max(0, base_total + delta),
        },
        "changes": [{"type": "line", "text": t} for t in texts],
    }
    return {
        "preview": preview,
        "plan": plan,
        "items": items,
        "skus": skus,
        "stock_delta": stock_delta,
        "old_q": old_q,
        "new_q": new_q,
        "delta": delta,
        "texts": texts,
    }


async def _load_order(db: AsyncSession, *, customer_id: UUID, order_code: str, lock: bool) -> Order:
    stmt = select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    if lock:
        stmt = stmt.with_for_update()
    order = (await db.execute(stmt)).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    return order


async def preview_edit(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    order_code: str,
    changes: list[dict[str, Any]],
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    order = await _load_order(db, customer_id=customer_id, order_code=order_code, lock=False)
    await assert_edit_window(db, order, redis=redis, now=now)
    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    assert customer is not None
    calc = await _compute_edit(db, redis, order=order, customer=customer, changes=changes, now=now)
    win = (await compute_edit_windows(db, order, redis=redis, now=now))["edit"]
    warn = await not_compatible_skus(db, customer_id, _new_sku_codes(calc))
    return {**calc["preview"], "editUntil": win.get("until"), "compatWarnings": warn}


# ---------------------------------------------------------------------------
# stock + money plumbing
# ---------------------------------------------------------------------------
async def _release_partial(
    db: AsyncSession, *, order: Order, sku_id: UUID, qty: int, actor_id: str
) -> None:
    """Release `qty` units of this order's open reservation for one SKU."""
    remaining = qty
    rows = (
        await db.scalars(
            select(StockReservation)
            .where(
                StockReservation.order_code == order.order_code,
                StockReservation.sku_id == sku_id,
                StockReservation.released_at.is_(None),
            )
            .order_by(StockReservation.created_at)
            .with_for_update()
        )
    ).all()
    st = await db.scalar(
        select(StockLevel)
        .where(StockLevel.sku_id == sku_id, StockLevel.warehouse_code == order.warehouse_code)
        .with_for_update()
    )
    now = datetime.now(UTC)
    freed = 0
    for res in rows:
        if remaining <= 0:
            break
        take = min(res.qty, remaining)
        if take == res.qty:
            res.released_at = now
        else:
            res.qty -= take
        remaining -= take
        freed += take
    if st is not None and freed:
        st.reserved = max(0, st.reserved - freed)
        st.version += 1
    if freed:
        mv = await next_business_code(db, "MOV")
        db.add(
            StockMovement(
                movement_code=mv,
                source=order.source,
                warehouse_code=order.warehouse_code,
                sku_id=sku_id,
                qty=freed,
                from_state="reserved",
                to_state="available",
                reason="released",
                reference_code=order.order_code,
                actor_id=actor_id,
            )
        )
    await db.flush()


async def _reserve_increases(
    db: AsyncSession, *, order: Order, stock_delta: dict[UUID, int], actor_id: str
) -> list[dict[str, Any]]:
    inc = [(sid, q) for sid, q in stock_delta.items() if q > 0]
    if not inc:
        return []
    await reserve_stock(
        db,
        order_code=order.order_code,
        warehouse_code=order.warehouse_code,
        lines=inc,
        ttl_seconds=10**8,
        actor_id=actor_id,
        source=order.source,
    )
    return [{"skuId": str(sid), "qty": q} for sid, q in inc]


async def _wallet_entry(
    db: AsyncSession, *, order: Order, delta: int, reason: str, ref: str
) -> None:
    db.add(
        WalletLedger(
            source=order.source,
            customer_id=order.customer_id,
            delta_paise=delta,
            reason=reason,
            reference_code=ref,
        )
    )
    await db.flush()


async def _new_adjustment(
    db: AsyncSession,
    *,
    order: Order,
    direction: str,
    amount: int,
    method: str,
    edit: OrderEdit | None = None,
    substitution_id: UUID | None = None,
    status: str = "pending",
    expires_at: datetime | None = None,
) -> OrderPaymentAdjustment:
    adj = OrderPaymentAdjustment(
        adjustment_code=await next_business_code(db, "PA", pad=5),
        order_id=order.id,
        edit_id=edit.id if edit else None,
        substitution_id=substitution_id,
        direction=direction,
        amount_paise=amount,
        method=method,
        status=status,
        expires_at=expires_at,
    )
    db.add(adj)
    await db.flush()
    return adj


async def refund_difference(
    db: AsyncSession,
    *,
    order: Order,
    amount: int,
    reason: str,
    edit: OrderEdit | None = None,
    substitution_id: UUID | None = None,
    refund_source: str = "order_edit",
    actor_id: str = "system",
    now: datetime,
) -> dict[str, Any]:
    """Return money to the customer: wallet credit, original method, or lower COD due."""
    from app.services.refund_service import create_refund

    if amount <= 0:
        return {"amountPaise": 0, "method": "none"}
    if order.payment_method == "cod" and order.advance_paid_paise <= 0:
        order.cod_due_paise = max(0, order.cod_due_paise - amount)
        await _new_adjustment(
            db, order=order, direction="refund", amount=amount, method="cod_due",
            edit=edit, substitution_id=substitution_id, status="succeeded",
        )  # fmt: skip
        return {"amountPaise": amount, "method": "cod_due"}

    payment = await db.scalar(
        select(Payment)
        .where(
            Payment.order_id == order.id, Payment.status.in_(("successful", "partially_refunded"))
        )
        .order_by(Payment.created_at.desc())
    )
    online_ok = (
        payment is not None
        and order.payment_method not in ("wallet",)
        and bool(payment.gateway_payment_id)
    )
    online_part = 0
    if online_ok and payment is not None:
        prior = int(
            (
                await db.scalar(
                    select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                        Refund.payment_id == payment.id, Refund.status != "rejected"
                    )
                )
            )
            or 0
        )
        online_part = max(0, min(amount, payment.amount_paise - prior))
    wallet_part = amount - online_part
    first_adj: OrderPaymentAdjustment | None = None
    if online_part > 0 and payment is not None:
        ref = await create_refund(
            db,
            order=order,
            payment=payment,
            amount_paise=online_part,
            reason=reason,
            refund_source=refund_source,
            initiated_by=actor_id,
            auto_release=True,
            at=now,
        )
        first_adj = await _new_adjustment(
            db, order=order, direction="refund", amount=online_part, method="original",
            edit=edit, substitution_id=substitution_id, status="succeeded",
        )  # fmt: skip
        first_adj.refund_id = ref.id
    if wallet_part > 0:
        adj = await _new_adjustment(
            db, order=order, direction="refund", amount=wallet_part, method="wallet",
            edit=edit, substitution_id=substitution_id, status="succeeded",
        )  # fmt: skip
        await _wallet_entry(
            db, order=order, delta=wallet_part, reason=reason, ref=adj.adjustment_code
        )
        first_adj = first_adj or adj
    if order.payment_method == "cod" and order.advance_paid_paise > 0:
        order.advance_paid_paise = max(0, order.advance_paid_paise - amount)
    if edit is not None and first_adj is not None:
        edit.payment_adjustment_id = first_adj.id
    method = "original payment" if online_part and not wallet_part else "wallet"
    return {
        "amountPaise": amount,
        "method": "original" if online_part else "wallet",
        "label": method,
    }


# ---------------------------------------------------------------------------
# apply
# ---------------------------------------------------------------------------
async def _apply_lines(
    db: AsyncSession, *, order: Order, calc: dict[str, Any], actor_id: str
) -> None:
    """Mutate order lines + totals + pick lines + release decreased stock."""
    new_by_sku = {ln["skuCode"]: ln for ln in calc["new_q"]["lines"]}
    old_gst = int(calc["old_q"]["summary"].get("taxInclusivePaise", 0))
    new_gst = int(calc["new_q"]["summary"].get("taxInclusivePaise", 0))
    for oi in calc["items"]:
        p = calc["plan"].get(oi.line_code)
        if p is None:
            continue
        pl = await db.scalar(
            select(PickingLine).where(PickingLine.order_item_id == oi.id).with_for_update()
        )
        if p["kind"] == "remove":
            oi.item_status = "cancelled"
            oi.line_total_paise = 0
            if pl is not None:
                await db.delete(pl)
            continue
        if p["kind"] == "variant":
            tgt: Sku = p["sku"]
            oi.sku_id = tgt.id
            bin_code = await db.scalar(
                select(Bin.bin_code)
                .join(StockLevel, StockLevel.bin_id == Bin.id)
                .where(
                    StockLevel.sku_id == tgt.id, StockLevel.warehouse_code == order.warehouse_code
                )
            )
            oi.bin_code = bin_code or "UNASSIGNED"
            if pl is not None:
                pl.bin_code = oi.bin_code
        sku_code = p["sku"].sku_code if p["kind"] == "variant" else calc["skus"][oi.sku_id].sku_code
        ql = new_by_sku.get(sku_code)
        if p["kind"] == "qty":
            if oi.sold_by_weight:
                oi.estimated_weight_grams = int(p["qty"])
            else:
                oi.qty_ordered = int(p["qty"])
                if pl is not None:
                    pl.required_qty = int(p["qty"])
        if ql is not None:
            oi.unit_price_paise = int(ql["unitFinalPricePaise"])
            oi.line_total_paise = int(ql["lineTotalPaise"])
    delta = calc["delta"]
    order.items_total_paise += delta
    order.payable_paise = max(0, order.payable_paise + delta)
    order.final_payable_paise = max(0, order.final_payable_paise + delta)
    order.gst_included_paise = max(0, order.gst_included_paise + (new_gst - old_gst))
    for sid, q in calc["stock_delta"].items():
        if q < 0:
            await _release_partial(db, order=order, sku_id=sid, qty=-q, actor_id=actor_id)
    await _sync_order_shipments(db, order)


def _advance_required(order: Order) -> int:
    if order.payment_method != "cod" or order.advance_paid_paise <= 0:
        return 0
    return int(
        (Decimal(order.final_payable_paise) * Decimal("0.20")).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )


async def _reconcile_cod_after_change(db: AsyncSession, order: Order, now: datetime) -> None:
    if order.payment_method != "cod":
        return
    required = _advance_required(order)
    if order.advance_paid_paise > 0 and order.advance_paid_paise > required:
        excess = order.advance_paid_paise - required
        await refund_difference(
            db, order=order, amount=excess, reason="Excess COD advance after order edit", now=now
        )
        order.advance_paid_paise = required
    order.cod_due_paise = max(0, order.final_payable_paise - order.advance_paid_paise)


def _summary_text(texts: list[str]) -> str:
    return "; ".join(texts[:3]) if texts else "Items updated"


def _razorpay_payload(
    *, order: Order, adj: OrderPaymentAdjustment, customer: Customer
) -> dict[str, Any]:
    cfg = get_settings()
    return {
        "razorpayOrderId": adj.razorpay_order_id,
        "amountPaise": adj.amount_paise,
        "currency": "INR",
        "keyId": cfg.razorpay_key_id if cfg.PAYMENT_MODE != "mock" else "rzp_mock_test",
        "expiresAt": adj.expires_at.astimezone(IST).isoformat() if adj.expires_at else None,
        "adjustmentCode": adj.adjustment_code,
        "prefill": {"name": customer.full_name, "contact": customer.phone_e164},
    }


async def _idem_replay(
    db: AsyncSession, *, scope: str, key: str, payload: dict[str, Any], now: datetime
) -> dict[str, Any] | None:
    from app.services.order_actions_service import _check_or_replay_idempotency

    return await _check_or_replay_idempotency(
        db, scope_key=scope, idempotency_key=key, payload=payload, now=now
    )


async def _idem_save(
    db: AsyncSession,
    *,
    scope: str,
    key: str,
    payload: dict[str, Any],
    response: dict[str, Any],
    now: datetime,
) -> None:
    from app.services.order_actions_service import _save_idempotency

    await _save_idempotency(
        db,
        scope_key=scope,
        idempotency_key=key,
        payload=payload,
        response_json=response,
        now=now,
    )


async def apply_edit(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    order_code: str,
    changes: list[dict[str, Any]],
    quote_version: int,
    idempotency_key: str,
    kind: str = "mixed",
    compat_ack: set[str] | None = None,
    gateway: RazorpayGateway | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    scope = f"order_edit:{customer_id}:{order_code}"
    idem_payload = {"changes": changes, "quoteVersion": quote_version}
    replay = await _idem_replay(db, scope=scope, key=idempotency_key, payload=idem_payload, now=now)
    if replay is not None:
        return replay

    order = await _load_order(db, customer_id=customer_id, order_code=order_code, lock=True)
    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    assert customer is not None
    pending = await db.scalar(
        select(OrderEdit.id).where(
            OrderEdit.order_id == order.id, OrderEdit.status == "pending_payment"
        )
    )
    if pending is not None:
        raise AppError(
            "EDIT_PENDING_PAYMENT", "Finish paying for your last change first.", http_status=409
        )
    await assert_edit_window(db, order, redis=redis, now=now)

    calc = await _compute_edit(db, redis, order=order, customer=customer, changes=changes, now=now)
    await assert_fit_ack(db, customer_id, _new_sku_codes(calc), compat_ack or set())
    touched = [calc["skus"][oi.sku_id].id for oi in calc["items"] if oi.line_code in calc["plan"]]
    touched += [p["sku"].id for p in calc["plan"].values() if p["kind"] == "variant"]
    await _assert_shipments_editable_for(db, order, touched)
    if calc["preview"]["quoteVersion"] != quote_version:
        raise AppError(
            "QUOTE_CHANGED",
            "Prices changed a moment ago. Please review the new total.",
            http_status=409,
            details={"preview": calc["preview"]},
        )
    if calc["preview"]["allRemoved"]:
        from app.services.order_service import cancel_customer_order

        res = await cancel_customer_order(
            db,
            customer_id=customer_id,
            order_code=order_code,
            reason="All items removed by customer",
            idempotency_key=None,
            at=now,
        )
        return {"status": "applied", "cancelled": True, **res}

    actor = customer.customer_code
    delta = int(calc["delta"])
    edit = OrderEdit(
        edit_code=await next_business_code(db, "OE", pad=5),
        order_id=order.id,
        kind=kind if kind != "mixed" else _single_kind(changes),
        before={"lines": [{"lineId": o.line_code, "qty": o.qty_ordered} for o in calc["items"]]},
        after={"changes": changes, "summary": calc["texts"]},
        delta_paise=delta,
        status="applied",
        created_by=actor,
    )
    db.add(edit)
    await db.flush()

    reserved = await _reserve_increases(
        db, order=order, stock_delta=calc["stock_delta"], actor_id=actor
    )  # raises OUT_OF_STOCK
    edit.after = {**edit.after, "reserved": reserved}

    result: dict[str, Any]
    needs_online = 0
    if delta > 0:
        if order.payment_method == "cod":
            new_total = order.final_payable_paise + delta
            req_adv = int(
                (Decimal(new_total) * Decimal("0.20")).quantize(
                    Decimal("1"), rounding=ROUND_HALF_UP
                )
            )
            needs_online = (
                max(0, req_adv - order.advance_paid_paise) if order.advance_paid_paise > 0 else 0
            )
        else:
            needs_online = delta
    if needs_online > 0:
        bal = await wallet_balance(db, customer_id)
        if order.payment_method != "cod" and bal >= needs_online:
            adj = await _new_adjustment(
                db, order=order, direction="collect", amount=needs_online, method="wallet",
                edit=edit, status="succeeded",
            )  # fmt: skip
            await _wallet_entry(
                db, order=order, delta=-needs_online,
                reason=f"Order edit {edit.edit_code}", ref=adj.adjustment_code,
            )  # fmt: skip
            edit.payment_adjustment_id = adj.id
            needs_online = 0
    if needs_online > 0:
        cfg = await edit_settings(db, redis)
        expires = now + timedelta(minutes=cfg["extraPaymentMinutes"])
        gw = gateway or RazorpayGateway(get_settings())
        adj = await _new_adjustment(
            db, order=order, direction="collect", amount=needs_online, method="razorpay",
            edit=edit, expires_at=expires,
        )  # fmt: skip
        gw_order = await gw.create_order(
            amount_paise=needs_online,
            receipt=adj.adjustment_code,
            notes={"orderCode": order.order_code, "adjustment": adj.adjustment_code},
        )
        adj.razorpay_order_id = str(gw_order["id"])
        edit.status = "pending_payment"
        edit.payment_adjustment_id = adj.id
        await _history(
            db, order=order, actor_id=actor, actor_role="customer",
            note=f"Change waiting for payment of ₹{_rupees(needs_online)}", now=now,
        )  # fmt: skip
        await _audit(
            db, order=order, actor_id=actor, actor_role="customer", action="order.edit_pending",
            entity_code=edit.edit_code, after={"deltaPaise": delta, "payPaise": needs_online},
            now=now,
        )  # fmt: skip
        await _notify(
            db, order=order, event_type="order_edit_payment_needed",
            data={
                "amount": _rupees(needs_online),
                "time": expires.astimezone(IST).strftime("%I:%M %p").lstrip("0"),
            },
            dedupe=f"edit-pay:{edit.edit_code}", now=now,
        )  # fmt: skip
        result = {
            "status": "pending_payment",
            "editCode": edit.edit_code,
            "payment": _razorpay_payload(order=order, adj=adj, customer=customer),
        }
    else:
        result = await _finalize_edit(
            db,
            redis,
            order=order,
            edit=edit,
            calc=calc,
            actor=actor,
            actor_role="customer",
            now=now,
        )

    await _idem_save(
        db, scope=scope, key=idempotency_key, payload=idem_payload, response=result, now=now
    )
    return result


def _single_kind(changes: list[dict[str, Any]]) -> str:
    kinds = {str(c.get("kind")) for c in changes}
    return kinds.pop() if len(kinds) == 1 else "mixed"


async def _finalize_edit(
    db: AsyncSession,
    redis: Redis | None,
    *,
    order: Order,
    edit: OrderEdit,
    calc: dict[str, Any],
    actor: str,
    actor_role: str,
    now: datetime,
) -> dict[str, Any]:
    await _apply_lines(db, order=order, calc=calc, actor_id=actor)
    delta = int(calc["delta"])
    refund_info: dict[str, Any] | None = None
    if delta < 0:
        refund_info = await refund_difference(
            db, order=order, amount=-delta, reason=f"Order edit {edit.edit_code}", edit=edit,
            actor_id=actor, now=now,
        )  # fmt: skip
    await _reconcile_cod_after_change(db, order, now)
    edit.status = "applied"
    edit.applied_at = now
    summary = _summary_text(calc["texts"])
    await _history(
        db, order=order, actor_id=actor, actor_role=actor_role,
        note=f"Order edited: {summary}", now=now,
    )  # fmt: skip
    await _audit(
        db, order=order, actor_id=actor, actor_role=actor_role, action="order.edit_applied",
        entity_code=edit.edit_code, after={"deltaPaise": delta, "summary": summary}, now=now,
    )  # fmt: skip
    await _notify(
        db, order=order, event_type="order_edit_applied",
        data={"summary": summary, "total": _rupees(order.final_payable_paise)},
        dedupe=f"edit-ok:{edit.edit_code}", now=now,
    )  # fmt: skip
    out: dict[str, Any] = {"status": "applied", "editCode": edit.edit_code}
    if refund_info and refund_info.get("amountPaise"):
        out["refund"] = {
            "amountPaise": refund_info["amountPaise"],
            "method": refund_info["method"],
        }
        await _notify(
            db, order=order, event_type="order_edit_refund",
            data={
                "amount": _rupees(refund_info["amountPaise"]),
                "method": refund_info.get("label", "original payment"),
            },
            dedupe=f"edit-refund:{edit.edit_code}", now=now,
        )  # fmt: skip
    return out


# ---------------------------------------------------------------------------
# pending payment: verify / revert
# ---------------------------------------------------------------------------
async def _finish_pending(
    db: AsyncSession,
    redis: Redis | None,
    *,
    order: Order,
    edit: OrderEdit,
    adj: OrderPaymentAdjustment,
    gateway_payment_id: str,
    now: datetime,
) -> dict[str, Any]:
    customer = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
    assert customer is not None
    adj.status = "succeeded"
    adj.gateway_payment_id = gateway_payment_id
    changes = list(edit.after.get("changes") or [])
    calc = await _compute_edit(db, redis, order=order, customer=customer, changes=changes, now=now)
    if edit.after.get("kind") == "add":
        return await _finalize_add(db, redis, order=order, edit=edit, now=now)
    return await _finalize_edit(
        db, redis, order=order, edit=edit, calc=calc, actor=customer.customer_code,
        actor_role="customer", now=now,
    )  # fmt: skip


async def verify_edit_payment(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    order_code: str,
    gateway_order_id: str,
    gateway_payment_id: str,
    signature: str,
    gateway: RazorpayGateway | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    cfg = get_settings()
    order = await _load_order(db, customer_id=customer_id, order_code=order_code, lock=True)
    adj = await db.scalar(
        select(OrderPaymentAdjustment)
        .where(
            OrderPaymentAdjustment.order_id == order.id,
            OrderPaymentAdjustment.razorpay_order_id == gateway_order_id,
        )
        .with_for_update()
    )
    if adj is None:
        raise AppError("NOT_FOUND", "Payment not found", http_status=404)
    edit = await db.scalar(select(OrderEdit).where(OrderEdit.id == adj.edit_id).with_for_update())
    if edit is None:
        raise AppError("NOT_FOUND", "Payment not found", http_status=404)
    if adj.status == "succeeded":
        return {"status": "applied", "editCode": edit.edit_code}
    if cfg.PAYMENT_MODE != "mock":
        if not verify_checkout_signature(
            gateway_order_id, gateway_payment_id, signature, cfg.razorpay_key_secret
        ):
            raise AppError("INVALID_SIGNATURE", "Invalid payment signature", http_status=400)
        gw = gateway or RazorpayGateway(cfg)
        pay = await gw.fetch_payment(gateway_payment_id)
        if str(pay.get("status") or "") not in ("authorized", "captured"):
            raise AppError("PAYMENT_MISMATCH", "Payment not completed", http_status=400)
    if edit.status != "pending_payment":
        # reverted before the money arrived -> give it straight back
        return await _refund_late_payment(
            db, order=order, adj=adj, gateway_payment_id=gateway_payment_id, now=now
        )
    return await _finish_pending(
        db, redis, order=order, edit=edit, adj=adj, gateway_payment_id=gateway_payment_id, now=now
    )


async def _refund_late_payment(
    db: AsyncSession,
    *,
    order: Order,
    adj: OrderPaymentAdjustment,
    gateway_payment_id: str,
    now: datetime,
) -> dict[str, Any]:
    adj.gateway_payment_id = gateway_payment_id
    adj.status = "succeeded"
    # the extra payment has no Payment row; credit it back to the wallet (closed-loop, instant)
    await _wallet_entry(
        db,
        order=order,
        delta=adj.amount_paise,
        reason="Refund of late payment for an unsaved order change",
        ref=adj.adjustment_code,
    )
    await _notify(
        db,
        order=order,
        event_type="order_edit_refund",
        data={"amount": _rupees(adj.amount_paise), "method": "wallet"},
        dedupe=f"edit-late:{adj.adjustment_code}",
        now=now,
    )
    return {"status": "reverted", "refundedToWallet": adj.amount_paise}


async def apply_adjustment_payment_from_gateway(
    db: AsyncSession,
    redis: Redis | None,
    *,
    gateway_order_id: str,
    gateway_payment_id: str,
    amount_paise: int | None,
    now: datetime | None = None,
) -> bool:
    """Webhook / reconcile entry. Returns True if the gateway order belonged to an adjustment."""
    now = now or datetime.now(UTC)
    adj = await db.scalar(
        select(OrderPaymentAdjustment)
        .where(OrderPaymentAdjustment.razorpay_order_id == gateway_order_id)
        .with_for_update()
    )
    if adj is None:
        return False
    if amount_paise is not None and int(amount_paise) != adj.amount_paise:
        raise AppError("PAYMENT_MISMATCH", "Adjustment amount mismatch", http_status=400)
    if adj.status == "succeeded":
        return True
    order = (
        await db.execute(select(Order).where(Order.id == adj.order_id).with_for_update())
    ).scalar_one()
    if adj.return_id is not None:
        from app.services.returns_v2_service import on_exchange_payment

        await on_exchange_payment(db, order=order, adj=adj, gateway_payment_id=gateway_payment_id)
        return True
    if adj.substitution_id is not None:
        from app.services import substitution_service

        await substitution_service.on_substitution_payment(
            db, redis, order=order, adj=adj, gateway_payment_id=gateway_payment_id, now=now
        )
        return True
    edit = await db.scalar(select(OrderEdit).where(OrderEdit.id == adj.edit_id).with_for_update())
    if edit is None:
        return True
    if edit.status == "pending_payment":
        await _finish_pending(
            db, redis, order=order, edit=edit, adj=adj, gateway_payment_id=gateway_payment_id,
            now=now,
        )  # fmt: skip
    else:
        await _refund_late_payment(
            db, order=order, adj=adj, gateway_payment_id=gateway_payment_id, now=now
        )
    return True


async def revert_unpaid_order_edits_in_session(
    db: AsyncSession, redis: Redis | None = None, *, at: datetime | None = None
) -> int:
    """ARQ job: revert pending_payment edits whose payment window ended or picking started."""
    now = at or datetime.now(UTC)
    rows = (
        await db.execute(
            select(OrderEdit, OrderPaymentAdjustment)
            .join(
                OrderPaymentAdjustment, OrderPaymentAdjustment.id == OrderEdit.payment_adjustment_id
            )
            .where(OrderEdit.status == "pending_payment")
            .with_for_update(of=OrderEdit, skip_locked=True)
        )
    ).all()
    count = 0
    for edit, adj in rows:
        order = (
            await db.execute(select(Order).where(Order.id == edit.order_id).with_for_update())
        ).scalar_one()
        expired = adj.expires_at is not None and adj.expires_at <= now
        if not expired and not await picking_started(db, order.id):
            continue
        await _revert_edit(db, order=order, edit=edit, adj=adj, now=now)
        count += 1
    return count


async def _revert_edit(
    db: AsyncSession,
    *,
    order: Order,
    edit: OrderEdit,
    adj: OrderPaymentAdjustment,
    now: datetime,
) -> None:
    for r in edit.after.get("reserved") or []:
        await _release_partial(
            db, order=order, sku_id=UUID(r["skuId"]), qty=int(r["qty"]), actor_id="system"
        )
    edit.status = "reverted"
    edit.reverted_at = now
    adj.status = "cancelled"
    await _history(
        db, order=order, actor_id="system", actor_role="system",
        note="Change not saved: payment not completed", now=now,
    )  # fmt: skip
    await _audit(
        db, order=order, actor_id="system", actor_role="system", action="order.edit_reverted",
        entity_code=edit.edit_code, after={"deltaPaise": edit.delta_paise}, now=now,
    )  # fmt: skip
    await _notify(
        db, order=order, event_type="order_edit_reverted", data={},
        dedupe=f"edit-revert:{edit.edit_code}", now=now,
    )  # fmt: skip


# ---------------------------------------------------------------------------
# add items to an open order
# ---------------------------------------------------------------------------
async def list_eligible_orders(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    sku_code: str | None,
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    now = now or datetime.now(UTC)
    rows = (
        await db.scalars(
            select(Order)
            .where(
                Order.customer_id == customer_id,
                Order.status.in_(EDITABLE_STATUSES),
            )
            .order_by(Order.created_at.desc())
            .limit(10)
        )
    ).all()
    out: list[dict[str, Any]] = []
    for o in rows:
        win = (await compute_edit_windows(db, o, redis=redis, now=now))["addItems"]
        if not win["allowed"]:
            continue
        if sku_code:
            try:
                await _check_fits(db, order=o, sku_code=sku_code)
            except AppError:
                continue
        out.append(
            {
                "orderCode": o.order_code,
                "slotLabel": _slot_label(o),
                "addUntil": win["until"],
                "paymentMode": "prepaid" if _is_prepaid(o) else "cod",
            }
        )
    return out


def _slot_label(o: Order) -> str:
    from app.core.time import today_ist

    today = today_ist()
    if o.slot_date == today:
        day = "Today"
    elif o.slot_date == today + timedelta(days=1):
        day = "Tomorrow"
    else:
        day = o.slot_date.strftime("%a %d %b")
    return f"{day} {o.slot_code}"


async def _check_fits(db: AsyncSession, *, order: Order, sku_code: str) -> Sku:
    from app.models.catalogue import Product
    from app.services.shipment_service import plan_shipments_for_items

    sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code, Sku.active.is_(True)))
    if sku is None:
        raise AppError("NOT_FOUND", "Item not found", http_status=404)
    prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
    handling = list(prod.handling or []) if prod else []
    plan = await plan_shipments_for_items(
        db,
        items_snapshot=[{"skuCode": sku.sku_code, "qty": 1, "handling": handling}],
        slot_code=order.slot_code,
    )
    item_is_van = any(s.get("shipmentType") == "van" for s in plan.get("shipments", []))
    if item_is_van and not await _order_has_van(db, order):
        raise AppError(
            "NEEDS_SEPARATE_DELIVERY", "This item needs a separate delivery.", http_status=422
        )
    if plan.get("heatBlocked"):
        raise AppError(
            "NEEDS_SEPARATE_DELIVERY", "This item needs a separate delivery.", http_status=422
        )
    return sku


async def _order_has_van(db: AsyncSession, order: Order) -> bool:
    from app.models.catalogue import Product
    from app.services.shipment_service import plan_shipments_for_items

    items = await _active_lines(db, order)
    rows = (
        await db.execute(
            select(Product.handling)
            .join(Sku, Sku.product_id == Product.id)
            .where(Sku.id.in_([i.sku_id for i in items]))
        )
    ).all()
    snap = [{"skuCode": "x", "qty": 1, "handling": list(r[0] or [])} for r in rows]
    plan = await plan_shipments_for_items(db, items_snapshot=snap)
    return any(s.get("shipmentType") == "van" for s in plan.get("shipments", []))


async def _compute_add(
    db: AsyncSession,
    redis: Redis | None,
    *,
    order: Order,
    customer: Customer,
    items_in: list[dict[str, Any]],
) -> dict[str, Any]:
    cur_items = await _active_lines(db, order)
    cur_skus = {
        s.id: s
        for s in (
            await db.scalars(select(Sku).where(Sku.id.in_([i.sku_id for i in cur_items])))
        ).all()
    }
    old_lines = [_line_spec(oi, cur_skus[oi.sku_id].sku_code) for oi in cur_items]
    add_skus: list[tuple[Sku, int]] = []
    for it in items_in:
        qty = int(it.get("qty") or 0)
        if qty < 1:
            raise AppError("VALIDATION_ERROR", "Quantity must be at least 1", http_status=422)
        sku = await _check_fits(db, order=order, sku_code=str(it.get("skuId") or ""))
        add_skus.append((sku, qty))
    merged: dict[str, int] = {}
    for oi in cur_items:
        if not oi.sold_by_weight:
            merged[cur_skus[oi.sku_id].sku_code] = oi.qty_ordered
    new_lines = [dict(ln) for ln in old_lines]
    texts: list[str] = []
    for sku, qty in add_skus:
        existing = next(
            (ln for ln in new_lines if ln["skuCode"] == sku.sku_code and not ln["weightGrams"]),
            None,
        )
        if existing:
            existing["qty"] += qty
        else:
            new_lines.append({"skuCode": sku.sku_code, "qty": qty, "weightGrams": None})
    old_q = await _quote(db, redis, order=order, customer=customer, lines=old_lines)
    new_q = await _quote(db, redis, order=order, customer=customer, lines=new_lines)
    delta = int(new_q["summary"]["itemsTotalPaise"]) - int(old_q["summary"]["itemsTotalPaise"])
    by_sku = {ln["skuCode"]: ln for ln in new_q["lines"]}
    for sku, qty in add_skus:
        texts.append(f"{by_sku[sku.sku_code]['name']} × {qty} added")
    version_src = json.dumps(
        {"o": str(order.id), "l": new_lines, "d": delta, "u": str(order.updated_at)},
        sort_keys=True,
        default=str,
    )
    qv = zlib.crc32(version_src.encode("utf-8")) & 0x7FFFFFFF
    return {
        "preview": {
            "quoteVersion": qv,
            "deltaPaise": delta,
            "newQuote": {
                "itemsPaise": int(order.items_total_paise) + delta,
                "deliveryPaise": int(order.delivery_fee_paise),
                "totalPaise": int(order.final_payable_paise) + delta,
            },
            "changes": [{"type": "add", "text": t} for t in texts],
        },
        "add_skus": add_skus,
        "old_q": old_q,
        "new_q": new_q,
        "delta": delta,
        "texts": texts,
        "cur_items": cur_items,
        "cur_skus": cur_skus,
    }


async def preview_add(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    order_code: str,
    items: list[dict[str, Any]],
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    order = await _load_order(db, customer_id=customer_id, order_code=order_code, lock=False)
    win = (await compute_edit_windows(db, order, redis=redis, now=now))["addItems"]
    if not win["allowed"]:
        raise AppError("ADD_WINDOW_CLOSED", win["reason"], http_status=423)
    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    assert customer is not None
    calc = await _compute_add(db, redis, order=order, customer=customer, items_in=items)
    warn = await not_compatible_skus(db, customer_id, [str(i["skuId"]) for i in items])
    return {**calc["preview"], "addUntil": win["until"], "compatWarnings": warn}


async def apply_add(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    order_code: str,
    items: list[dict[str, Any]],
    quote_version: int,
    idempotency_key: str,
    compat_ack: set[str] | None = None,
    gateway: RazorpayGateway | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    scope = f"order_add:{customer_id}:{order_code}"
    idem_payload = {"items": items, "quoteVersion": quote_version}
    replay = await _idem_replay(db, scope=scope, key=idempotency_key, payload=idem_payload, now=now)
    if replay is not None:
        return replay
    order = await _load_order(db, customer_id=customer_id, order_code=order_code, lock=True)
    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    assert customer is not None
    if await db.scalar(
        select(OrderEdit.id).where(
            OrderEdit.order_id == order.id, OrderEdit.status == "pending_payment"
        )
    ):
        raise AppError(
            "EDIT_PENDING_PAYMENT", "Finish paying for your last change first.", http_status=409
        )
    win = (await compute_edit_windows(db, order, redis=redis, now=now))["addItems"]
    if not win["allowed"]:
        raise AppError("ADD_WINDOW_CLOSED", win["reason"], http_status=423)
    calc = await _compute_add(db, redis, order=order, customer=customer, items_in=items)
    await assert_fit_ack(db, customer_id, [str(i["skuId"]) for i in items], compat_ack or set())
    await _assert_shipments_editable_for(db, order, [sku.id for sku, _ in calc["add_skus"]])
    if calc["preview"]["quoteVersion"] != quote_version:
        raise AppError(
            "QUOTE_CHANGED",
            "Prices changed a moment ago. Please review the new total.",
            http_status=409,
            details={"preview": calc["preview"]},
        )
    actor = customer.customer_code
    delta = int(calc["delta"])
    edit = OrderEdit(
        edit_code=await next_business_code(db, "OE", pad=5),
        order_id=order.id,
        kind="add",
        before={
            "lines": [{"lineId": o.line_code, "qty": o.qty_ordered} for o in calc["cur_items"]]
        },
        after={
            "kind": "add",
            "items": items,
            "summary": calc["texts"],
        },
        delta_paise=delta,
        status="applied",
        created_by=actor,
    )
    db.add(edit)
    await db.flush()
    stock_delta: dict[UUID, int] = {}
    for sku, qty in calc["add_skus"]:
        stock_delta[sku.id] = stock_delta.get(sku.id, 0) + qty
    reserved = await _reserve_increases(db, order=order, stock_delta=stock_delta, actor_id=actor)
    edit.after = {**edit.after, "reserved": reserved}

    needs_online = delta if (delta > 0 and order.payment_method != "cod") else 0
    if needs_online > 0 and await wallet_balance(db, customer_id) >= needs_online:
        adj = await _new_adjustment(
            db, order=order, direction="collect", amount=needs_online, method="wallet",
            edit=edit, status="succeeded",
        )  # fmt: skip
        await _wallet_entry(
            db, order=order, delta=-needs_online, reason=f"Items added {edit.edit_code}",
            ref=adj.adjustment_code,
        )  # fmt: skip
        edit.payment_adjustment_id = adj.id
        needs_online = 0
    if needs_online > 0:
        cfg = await edit_settings(db, redis)
        expires = now + timedelta(minutes=cfg["extraPaymentMinutes"])
        gw = gateway or RazorpayGateway(get_settings())
        adj = await _new_adjustment(
            db, order=order, direction="collect", amount=needs_online, method="razorpay",
            edit=edit, expires_at=expires,
        )  # fmt: skip
        gw_order = await gw.create_order(
            amount_paise=needs_online,
            receipt=adj.adjustment_code,
            notes={"orderCode": order.order_code, "adjustment": adj.adjustment_code},
        )
        adj.razorpay_order_id = str(gw_order["id"])
        edit.status = "pending_payment"
        edit.payment_adjustment_id = adj.id
        await _notify(
            db, order=order, event_type="order_edit_payment_needed",
            data={
                "amount": _rupees(needs_online),
                "time": expires.astimezone(IST).strftime("%I:%M %p").lstrip("0"),
            },
            dedupe=f"edit-pay:{edit.edit_code}", now=now,
        )  # fmt: skip
        result: dict[str, Any] = {
            "status": "pending_payment",
            "editCode": edit.edit_code,
            "payment": _razorpay_payload(order=order, adj=adj, customer=customer),
        }
    else:
        result = await _finalize_add(db, redis, order=order, edit=edit, now=now)
    await _idem_save(
        db, scope=scope, key=idempotency_key, payload=idem_payload, response=result, now=now
    )
    return result


async def _finalize_add(
    db: AsyncSession, redis: Redis | None, *, order: Order, edit: OrderEdit, now: datetime
) -> dict[str, Any]:
    customer = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
    assert customer is not None
    items_in = list(edit.after.get("items") or [])
    calc = await _compute_add(db, redis, order=order, customer=customer, items_in=items_in)
    by_sku = {ln["skuCode"]: ln for ln in calc["new_q"]["lines"]}
    task = await db.scalar(
        select(PickingTask).where(
            PickingTask.order_id == order.id,
            PickingTask.status.in_(("unassigned", "assigned")),
        )
    )
    existing_count = int(
        await db.scalar(
            select(func.count()).select_from(OrderItem).where(OrderItem.order_id == order.id)
        )
        or 0
    )
    for sku, qty in calc["add_skus"]:
        merged = next(
            (o for o in calc["cur_items"] if o.sku_id == sku.id and not o.sold_by_weight), None
        )
        ql = by_sku[sku.sku_code]
        if merged is not None:
            merged.qty_ordered += qty
            merged.unit_price_paise = int(ql["unitFinalPricePaise"])
            merged.line_total_paise = int(ql["lineTotalPaise"])
            pl = await db.scalar(select(PickingLine).where(PickingLine.order_item_id == merged.id))
            if pl is not None:
                pl.required_qty = merged.qty_ordered
            continue
        existing_count += 1
        bin_code = await db.scalar(
            select(Bin.bin_code)
            .join(StockLevel, StockLevel.bin_id == Bin.id)
            .where(StockLevel.sku_id == sku.id, StockLevel.warehouse_code == order.warehouse_code)
        )
        from app.models.catalogue import Product

        prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
        oi = OrderItem(
            source=order.source,
            order_id=order.id,
            line_code=f"{order.order_code}-L{existing_count:02d}",
            sku_id=sku.id,
            department=ql.get("department") or (prod.department if prod else "food"),
            name=ql["name"],
            bin_code=bin_code or "UNASSIGNED",
            return_policy_code=prod.return_policy_code if prod else "rp-food-01",
            **await stamp_for(db, prod.return_policy_code if prod else "rp-food-01"),
            qty_ordered=qty,
            unit_price_paise=int(ql["unitFinalPricePaise"]),
            line_total_paise=int(ql["lineTotalPaise"]),
        )
        db.add(oi)
        await db.flush()
        if task is not None:
            db.add(
                PickingLine(
                    source=order.source,
                    picking_task_id=task.id,
                    order_item_id=oi.id,
                    bin_code=oi.bin_code,
                    required_qty=qty,
                )
            )
    delta = int(calc["delta"])
    order.items_total_paise += delta
    order.payable_paise += delta
    order.final_payable_paise += delta
    order.gst_included_paise = max(
        0,
        order.gst_included_paise
        + int(calc["new_q"]["summary"].get("taxInclusivePaise", 0))
        - int(calc["old_q"]["summary"].get("taxInclusivePaise", 0)),
    )
    if order.payment_method == "cod":
        order.cod_due_paise += delta
    await _sync_order_shipments(db, order)
    edit.status = "applied"
    edit.applied_at = now
    summary = _summary_text(calc["texts"])
    await _history(
        db, order=order, actor_id=edit.created_by, actor_role="customer",
        note=f"Added to delivery: {summary}", now=now,
    )  # fmt: skip
    await _audit(
        db, order=order, actor_id=edit.created_by, actor_role="customer",
        action="order.items_added", entity_code=edit.edit_code,
        after={"deltaPaise": delta, "summary": summary}, now=now,
    )  # fmt: skip
    await _notify(
        db, order=order, event_type="items_added",
        data={"item": summary, "slot": _slot_label(order)},
        dedupe=f"items-added:{edit.edit_code}", now=now,
    )  # fmt: skip
    return {"status": "applied", "editCode": edit.edit_code}


# ---------------------------------------------------------------------------
# timeline
# ---------------------------------------------------------------------------
async def edit_timeline(db: AsyncSession, order_id: UUID) -> list[dict[str, Any]]:
    rows = (
        await db.scalars(
            select(OrderEdit).where(OrderEdit.order_id == order_id).order_by(OrderEdit.created_at)
        )
    ).all()
    out: list[dict[str, Any]] = []
    for e in rows:
        summary = "; ".join(e.after.get("summary") or []) or e.kind
        if e.status == "applied":
            text = f"You changed your order: {summary}"
        elif e.status == "pending_payment":
            text = f"Change waiting for payment: {summary}"
        elif e.status == "reverted":
            text = f"Change not saved (payment not completed): {summary}"
        else:
            text = f"Change failed: {summary}"
        out.append({"at": e.created_at.astimezone(IST).isoformat(), "text": text, "kind": "edit"})
    return out


async def list_order_changes(
    db: AsyncSession, *, customer_id: UUID, order_code: str
) -> list[dict[str, Any]]:
    """Plain-words log of edits / swaps (history rows that do not change the status)."""
    order = await _load_order(db, customer_id=customer_id, order_code=order_code, lock=False)
    rows = (
        await db.scalars(
            select(OrderStatusHistory)
            .where(OrderStatusHistory.order_id == order.id)
            .order_by(OrderStatusHistory.at)
        )
    ).all()
    return [
        {"at": h.at.astimezone(IST).isoformat(), "text": h.note}
        for h in rows
        if h.from_status == h.to_status and h.note
    ]
