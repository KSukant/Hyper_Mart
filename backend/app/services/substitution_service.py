"""Round 2 Part 1: live substitution (candidates, customer decision, expiry)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.time import IST
from app.integrations.razorpay import RazorpayGateway, verify_checkout_signature
from app.models.batch4 import CustomerProfile
from app.models.catalogue import Price, Product, ProductImage, Sku
from app.models.fulfilment import PickingLine, PickingTask
from app.models.identity import Customer
from app.models.inventory import Bin, StockBatch, StockLevel
from app.models.order_edits import (
    OpsCallTask,
    OrderPaymentAdjustment,
    SubstitutionRequest,
)
from app.models.orders import Order, OrderItem
from app.services.compat_service import assert_fit_ack, not_compatible_skus
from app.services.order_adjustments import apply_item_adjustment, recompute_order_owed
from app.services.order_edit_service import (
    SUBST_PREFS,
    _history,
    _new_adjustment,
    _notify,
    _rupees,
    _wallet_entry,
    edit_settings,
    wallet_balance,
)
from app.services.pricing_engine import get_effective_settings
from app.services.returns_policy_service import stamp_for

SUBST_DEFAULTS: dict[str, Any] = {
    "replyMinutes": 10,
    "priceBandPct": 15,
    "candidates": 3,
    "defaultPref": "ask",
}

# order-level legacy prefs -> Round 2 prefs
_LEGACY = {"cancel_item": "remove_refund", "substitute_similar": "ask", "call_me": "call_me"}


async def subst_settings(db: AsyncSession, redis: Redis | None = None) -> dict[str, Any]:
    eff = await get_effective_settings(db, redis)
    merged = dict(SUBST_DEFAULTS)
    group = eff.get("substitution")
    if isinstance(group, dict):
        merged.update({k: v for k, v in group.items() if k in SUBST_DEFAULTS})
    return merged


def normalize_pref(raw: str | None, default: str) -> str:
    if raw in SUBST_PREFS:
        return str(raw)
    if raw in _LEGACY:
        return _LEGACY[str(raw)]
    return default


def _veg(prod: Product | None) -> bool | None:
    if prod is None:
        return None
    tags = {str(t).lower().replace("_", "-") for t in (prod.tags or [])}
    if tags & {"non-veg", "nonveg", "egg"}:
        return False
    if tags & {"veg", "vegetarian", "vegan"}:
        return True
    attrs = prod.attrs_json or {}
    mark = str(attrs.get("vegMark") or "").lower()
    if mark in ("nonveg", "non-veg", "egg"):
        return False
    if mark == "veg":
        return True
    for key in ("isVeg", "veg", "vegetarian"):
        if key in attrs:
            return bool(attrs[key])
    return None


def _pack_grams(sku: Sku) -> int | None:
    if sku.estimated_weight_grams:
        return int(sku.estimated_weight_grams)
    val = (sku.attrs_json or {}).get("packGrams")
    return int(val) if val else None


def _rating(prod: Product) -> float:
    try:
        return float((prod.attrs_json or {}).get("rating") or 0)
    except (TypeError, ValueError):
        return 0.0


def line_pref(order: Order, oi: OrderItem, default: str) -> str:
    return normalize_pref(oi.substitution_pref or order.substitution_pref, default)


def _allergens(prod: Product | None) -> set[str]:
    if prod is None:
        return set()
    attrs = prod.attrs_json or {}
    out: set[str] = set()
    for src in (
        attrs.get("allergens"),
        (attrs.get("food") or {}).get("allergens") if isinstance(attrs.get("food"), dict) else None,
        (
            (attrs.get("beauty") or {}).get("allergens")
            if isinstance(attrs.get("beauty"), dict)
            else None
        ),
    ):
        if isinstance(src, list):
            for x in src:
                s = str(x).strip().lower()
                if s and s not in ("none", "nil", "no allergens"):
                    out.add(s)
    return out


async def build_candidates(
    db: AsyncSession,
    *,
    order: Order,
    oi: OrderItem,
    short_qty: int,
    cfg: dict[str, Any],
) -> list[dict[str, Any]]:
    orig_sku = await db.scalar(select(Sku).where(Sku.id == oi.sku_id))
    if orig_sku is None:
        return []
    orig_prod = await db.scalar(select(Product).where(Product.id == orig_sku.product_id))
    if orig_prod is None:
        return []
    band = int(cfg["priceBandPct"])
    unit = int(oi.unit_price_paise)
    lo, hi = unit * (100 - band) / 100, unit * (100 + band) / 100
    orig_veg = _veg(orig_prod)
    orig_pack = _pack_grams(orig_sku)
    orig_allergens = _allergens(orig_prod)
    prof = await db.scalar(
        select(CustomerProfile).where(CustomerProfile.customer_id == order.customer_id)
    )
    cust_avoid = {
        str(x).strip().lower()
        for x in (
            ((prof.beauty or {}).get("avoidIngredients") if prof else None)
            or ((prof.fit or {}).get("avoidAllergens") if prof else None)
            or []
        )
        if x
    }
    today = datetime.now(IST).date()

    rows = (
        await db.execute(
            select(Sku, Product, Price, StockLevel)
            .join(Product, Product.id == Sku.product_id)
            .join(Price, (Price.sku_id == Sku.id) & (Price.city_code == order.city_code))
            .join(
                StockLevel,
                (StockLevel.sku_id == Sku.id) & (StockLevel.warehouse_code == order.warehouse_code),
            )
            .where(
                Product.category_code == orig_prod.category_code,
                Sku.id != orig_sku.id,
                Sku.active.is_(True),
                Product.active.is_(True),
                Sku.sold_by_weight.is_(bool(oi.sold_by_weight)),
            )
        )
    ).all()
    scored: list[tuple[tuple[int, int, float], dict[str, Any]]] = []
    for sku, prod, price, st in rows:
        avail = st.on_hand - st.reserved - st.picked - st.packed - st.damaged
        if avail < short_qty:
            continue
        if _veg(prod) != orig_veg:
            continue
        cand_allergens = _allergens(prod)
        # Candidate cannot introduce allergens absent from original, or match customer avoid list
        if not cand_allergens.issubset(orig_allergens):
            continue
        if cust_avoid and (cand_allergens & cust_avoid):
            continue
        batches = (
            await db.scalars(select(StockBatch).where(StockBatch.stock_level_id == st.id))
        ).all()
        if batches:
            min_days = 1 if prod.department == "food" else 0
            cutoff = today + timedelta(days=min_days)
            sellable_batch_qty = sum(
                b.qty
                for b in batches
                if b.status == "active" and (b.expiry_date is None or b.expiry_date >= cutoff)
            )
            if sellable_batch_qty < short_qty:
                continue
        pp = int(price.price_paise)
        if not (lo <= pp <= hi):
            continue
        pack = _pack_grams(sku)
        if orig_pack and pack and not (orig_pack * 0.75 <= pack <= orig_pack * 1.25):
            continue
        same_brand = 0 if prod.brand_code == orig_prod.brand_code else 1
        diff = pp - unit
        reason = "Same brand" if same_brand == 0 else "Similar item"
        if diff == 0:
            reason += ", same price"
        img = await db.scalar(
            select(ProductImage.src)
            .where(ProductImage.product_id == prod.id)
            .order_by(ProductImage.is_primary.desc(), ProductImage.sort_order)
            .limit(1)
        )
        scored.append(
            (
                (same_brand, abs(diff), -_rating(prod)),
                {
                    "skuId": sku.sku_code,
                    "productName": sku.sku_name or prod.name,
                    "image": img,
                    "unit": prod.unit,
                    "pricePaise": pp,
                    "diffPaise": diff,
                    "matchReason": reason,
                },
            )
        )
    scored.sort(key=lambda t: t[0])
    return [c for _, c in scored[: int(cfg["candidates"])]]


# ---------------------------------------------------------------------------
# picker side
# ---------------------------------------------------------------------------
async def _load_pick_line(
    db: AsyncSession, *, line_id: str, warehouse_scope: str | None, picker_id: str | None
) -> tuple[PickingLine, PickingTask, Order, OrderItem]:
    """Find a pick line by its UUID or by the order-line code the picker screen uses."""
    stmt = (
        select(PickingLine, PickingTask, Order, OrderItem)
        .join(PickingTask, PickingTask.id == PickingLine.picking_task_id)
        .join(Order, Order.id == PickingTask.order_id)
        .join(OrderItem, OrderItem.id == PickingLine.order_item_id)
        .with_for_update(of=PickingLine)
    )
    try:
        stmt = stmt.where(PickingLine.id == UUID(line_id))
    except ValueError:
        stmt = stmt.where(OrderItem.line_code == line_id, PickingTask.status == "in_progress")
    row = (await db.execute(stmt)).first()
    if row is None:
        raise AppError("NOT_FOUND", "Picking line not found", http_status=404)
    pl, task, order, oi = row
    if warehouse_scope is not None and order.warehouse_code != warehouse_scope:
        raise AppError("NOT_FOUND", "Picking line not found", http_status=404)
    if picker_id is not None and task.assigned_to != picker_id:
        raise AppError("NOT_FOUND", "Picking line not found", http_status=404)
    if task.status != "in_progress":
        raise AppError("INVALID_TASK_STATE", "Task must be in progress", http_status=409)
    return pl, task, order, oi


async def mark_line_short(
    db: AsyncSession,
    redis: Redis | None,
    *,
    line_id: str,
    short_qty: int,
    warehouse_scope: str | None,
    picker_id: str | None,
) -> dict[str, Any]:
    pl, _task, order, oi = await _load_pick_line(
        db, line_id=line_id, warehouse_scope=warehouse_scope, picker_id=picker_id
    )
    if short_qty < 1 or pl.picked_qty + pl.short_qty + short_qty > pl.required_qty:
        raise AppError("VALIDATION_ERROR", "Invalid shortage quantity", http_status=422)
    cfg = await subst_settings(db, redis)
    cands = await build_candidates(db, order=order, oi=oi, short_qty=short_qty, cfg=cfg)
    return {"lineId": str(pl.id), "shortQty": short_qty, "candidates": cands}


async def offer_substitution(
    db: AsyncSession,
    redis: Redis | None,
    *,
    line_id: str,
    short_qty: int,
    sku_codes: list[str],
    warehouse_scope: str | None,
    picker_id: str | None,
    actor_id: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    pl, task, order, oi = await _load_pick_line(
        db, line_id=line_id, warehouse_scope=warehouse_scope, picker_id=picker_id
    )
    if short_qty < 1 or pl.picked_qty + pl.short_qty + short_qty > pl.required_qty:
        raise AppError("VALIDATION_ERROR", "Invalid shortage quantity", http_status=422)
    if await db.scalar(
        select(SubstitutionRequest.id).where(
            SubstitutionRequest.order_item_id == oi.id, SubstitutionRequest.status == "waiting"
        )
    ):
        raise AppError("CONFLICT", "This item is already waiting for the customer", 409)
    cfg = await subst_settings(db, redis)
    allowed = {
        c["skuId"]: c
        for c in await build_candidates(db, order=order, oi=oi, short_qty=short_qty, cfg=cfg)
    }
    chosen = [allowed[s] for s in sku_codes if s in allowed]  # picker can only remove, never add
    pref = line_pref(order, oi, str(cfg["defaultPref"]))
    req = SubstitutionRequest(
        request_code=await next_business_code(db, "SR", pad=5),
        order_id=order.id,
        order_item_id=oi.id,
        pick_task_id=task.id,
        short_qty=short_qty,
        candidates=chosen,
        pref=pref,
        status="waiting",
        expires_at=now + timedelta(minutes=int(cfg["replyMinutes"])),
    )
    db.add(req)
    await db.flush()
    if not chosen:
        await _expire_one(db, redis, req=req, now=now, via_empty=True)
        return _req_dict(req)
    if pref == "call_me":
        db.add(
            OpsCallTask(
                task_code=await next_business_code(db, "CALL", pad=5),
                order_id=order.id,
                reason="substitution_call",
                ref_id=req.id,
            )
        )
    await _notify(
        db,
        order=order,
        event_type="substitution_requested",
        data={"item": oi.name, "minutes": int(cfg["replyMinutes"])},
        dedupe=f"subst-req:{req.request_code}",
        now=now,
    )
    return _req_dict(req)


def _req_dict(
    r: SubstitutionRequest, *, order_code: str | None = None, item: str | None = None
) -> dict[str, Any]:
    return {
        "requestId": str(r.id),
        "requestCode": r.request_code,
        "orderCode": order_code,
        "itemName": item,
        "status": r.status,
        "shortQty": int(r.short_qty),
        "candidates": r.candidates,
        "expiresAt": r.expires_at.astimezone(IST).isoformat(),
        "chosenSkuId": None,
        "decidedBy": r.decided_by,
        "resultText": r.result_text,
    }


async def get_request_for_picker(
    db: AsyncSession, *, request_id: UUID, warehouse_scope: str | None
) -> dict[str, Any]:
    row = (
        await db.execute(
            select(SubstitutionRequest, Order, OrderItem)
            .join(Order, Order.id == SubstitutionRequest.order_id)
            .join(OrderItem, OrderItem.id == SubstitutionRequest.order_item_id)
            .where(SubstitutionRequest.id == request_id)
        )
    ).first()
    if row is None or (warehouse_scope is not None and row[1].warehouse_code != warehouse_scope):
        raise AppError("NOT_FOUND", "Request not found", http_status=404)
    return _req_dict(row[0], order_code=row[1].order_code, item=row[2].name)


# ---------------------------------------------------------------------------
# resolution
# ---------------------------------------------------------------------------
async def _skip(
    db: AsyncSession,
    *,
    req: SubstitutionRequest,
    order: Order,
    oi: OrderItem,
    decided_by: str,
    status: str,
    now: datetime,
    actor_id: str,
) -> str:
    qty = int(req.short_qty)
    amount = int(oi.unit_price_paise) * qty
    pl = await db.scalar(select(PickingLine).where(PickingLine.order_item_id == oi.id))
    if pl is not None:
        pl.short_qty += qty
        pl.short_reason = "Out of stock - customer reply"
    oi.short_qty += qty
    oi.short_reason = "Out of stock - removed"
    if oi.short_qty >= oi.qty_ordered:
        oi.item_status = "cancelled" if (pl is None or pl.picked_qty == 0) else "short_picked"
    await apply_item_adjustment(
        db,
        order_item_id=oi.id,
        reason="oos_removed",
        amount_paise=amount,
        qty=qty,
        source_ref=req.request_code,
        idempotency_key=f"sub-skip:{req.request_code}",
        substitution_id=req.id,
    )
    req.status = status
    req.decided_by = decided_by
    req.decided_at = now
    text = f"We removed {oi.name}"
    if order.payment_method == "cod":
        text += f" and reduced your cash due by ₹{_rupees(amount)}"
    else:
        text += f" and queued ₹{_rupees(amount)} back"
    req.result_text = text + "."
    return req.result_text


async def _apply_swap(
    db: AsyncSession,
    redis: Redis | None,
    *,
    req: SubstitutionRequest,
    order: Order,
    oi: OrderItem,
    cand: dict[str, Any],
    decided_by: str,
    status: str,
    now: datetime,
    actor_id: str,
    collected: bool,
) -> str:
    from app.services.inventory_service import reserve_stock

    sku = await db.scalar(select(Sku).where(Sku.sku_code == cand["skuId"]))
    if sku is None:
        return await _skip(
            db, req=req, order=order, oi=oi, decided_by=decided_by, status=status, now=now,
            actor_id=actor_id,
        )  # fmt: skip
    qty = int(req.short_qty)
    try:
        await reserve_stock(
            db,
            order_code=order.order_code,
            warehouse_code=order.warehouse_code,
            lines=[(sku.id, qty)],
            ttl_seconds=10**8,
            actor_id=actor_id,
            source=order.source,
        )
    except AppError:
        return await _skip(
            db, req=req, order=order, oi=oi, decided_by=decided_by, status=status, now=now,
            actor_id=actor_id,
        )  # fmt: skip
    orig_amt = int(oi.unit_price_paise) * qty
    new_amt = int(cand["pricePaise"]) * qty
    diff = new_amt - orig_amt
    pl = await db.scalar(select(PickingLine).where(PickingLine.order_item_id == oi.id))
    if pl is not None:
        pl.short_qty += qty
        pl.short_reason = f"Swapped to {cand['productName']}"
    oi.short_qty += qty
    oi.short_reason = f"Swapped to {cand['productName']}"
    oi.line_total_paise = max(0, oi.line_total_paise - orig_amt)
    if oi.short_qty >= oi.qty_ordered:
        oi.item_status = "substituted"
    count = len(
        (await db.scalars(select(OrderItem.id).where(OrderItem.order_id == order.id))).all()
    )
    prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
    bin_code = await db.scalar(
        select(Bin.bin_code)
        .join(StockLevel, StockLevel.bin_id == Bin.id)
        .where(StockLevel.sku_id == sku.id, StockLevel.warehouse_code == order.warehouse_code)
    )
    new_item = OrderItem(
        source=order.source,
        order_id=order.id,
        line_code=f"{order.order_code}-L{count + 1:02d}",
        sku_id=sku.id,
        department=oi.department,
        name=cand["productName"],
        bin_code=bin_code or "UNASSIGNED",
        return_policy_code=prod.return_policy_code if prod else oi.return_policy_code,
        **await stamp_for(db, prod.return_policy_code if prod else oi.return_policy_code),
        qty_ordered=qty,
        unit_price_paise=int(cand["pricePaise"]),
        line_total_paise=new_amt,
        substitution_pref=oi.substitution_pref,
    )
    db.add(new_item)
    await db.flush()
    db.add(
        PickingLine(
            source=order.source,
            picking_task_id=req.pick_task_id,
            order_item_id=new_item.id,
            bin_code=new_item.bin_code,
            required_qty=qty,
        )
    )
    if diff > 0:
        order.items_total_paise += diff
        order.payable_paise = max(0, order.payable_paise + diff)
    await apply_item_adjustment(
        db,
        order_item_id=oi.id,
        reason="substituted",
        amount_paise=-diff if diff < 0 else 0,
        qty=qty,
        source_ref=req.request_code,
        idempotency_key=f"sub-swap:{req.request_code}",
        substitution_id=req.id,
    )
    await recompute_order_owed(db, order)
    req.status = status
    req.chosen_sku_id = sku.id
    req.decided_by = decided_by
    req.decided_at = now
    req.result_text = f"Done ✓ We'll pack {cand['productName']}."
    return req.result_text


async def _finalize(
    db: AsyncSession,
    redis: Redis | None,
    *,
    req: SubstitutionRequest,
    skip: bool,
    sku_code: str | None,
    decided_by: str,
    status: str,
    now: datetime,
    actor_id: str,
    collected: bool = False,
) -> str:
    order = (
        await db.execute(select(Order).where(Order.id == req.order_id).with_for_update())
    ).scalar_one()
    oi = (
        await db.execute(
            select(OrderItem).where(OrderItem.id == req.order_item_id).with_for_update()
        )
    ).scalar_one()
    if skip or sku_code is None:
        text = await _skip(
            db, req=req, order=order, oi=oi, decided_by=decided_by, status=status, now=now,
            actor_id=actor_id,
        )  # fmt: skip
    else:
        cand = next((c for c in req.candidates if c["skuId"] == sku_code), None)
        if cand is None:
            raise AppError("VALIDATION_ERROR", "That swap isn't on offer", http_status=422)
        text = await _apply_swap(
            db, redis, req=req, order=order, oi=oi, cand=cand, decided_by=decided_by,
            status=status, now=now, actor_id=actor_id, collected=collected,
        )  # fmt: skip
    await _history(
        db, order=order, actor_id=actor_id, actor_role=decided_by, note=f"Swap update: {text}",
        now=now,
    )  # fmt: skip
    from sqlalchemy import update

    await db.execute(
        update(OpsCallTask)
        .where(OpsCallTask.ref_id == req.id, OpsCallTask.status == "open")
        .values(status="done")
    )
    await _notify(
        db, order=order, event_type="substitution_result", data={"result_text": text},
        dedupe=f"subst-res:{req.request_code}", now=now,
    )  # fmt: skip
    return text


async def _expire_one(
    db: AsyncSession,
    redis: Redis | None,
    *,
    req: SubstitutionRequest,
    now: datetime,
    via_empty: bool = False,
) -> None:
    order = await db.scalar(select(Order).where(Order.id == req.order_id))
    assert order is not None
    pending_adj = await db.scalar(
        select(OrderPaymentAdjustment).where(
            OrderPaymentAdjustment.substitution_id == req.id,
            OrderPaymentAdjustment.status == "pending",
        )
    )
    if pending_adj is not None:  # approved swap whose extra payment never arrived
        pending_adj.status = "cancelled"
        await _finalize(
            db, redis, req=req, skip=True, sku_code=None, decided_by="system",
            status="expired", now=now, actor_id="system",
        )  # fmt: skip
        return
    pref = req.pref
    take_swap = (
        pref == "best_match"
        and req.candidates
        and int(req.candidates[0]["diffPaise"]) <= 0
        # An automatic swap never brings in an accessory that does not fit the customer's device.
        and not await not_compatible_skus(db, order.customer_id, [str(req.candidates[0]["skuId"])])
    )
    if take_swap:
        await _finalize(
            db, redis, req=req, skip=False, sku_code=req.candidates[0]["skuId"],
            decided_by="system", status="auto_applied", now=now, actor_id="system",
        )  # fmt: skip
    else:
        await _finalize(
            db, redis, req=req, skip=True, sku_code=None, decided_by="system",
            status="auto_applied" if via_empty else "expired", now=now, actor_id="system",
        )  # fmt: skip


async def expire_substitution_requests_in_session(
    db: AsyncSession, redis: Redis | None = None, *, at: datetime | None = None
) -> int:
    now = at or datetime.now(UTC)
    rows = (
        await db.scalars(
            select(SubstitutionRequest)
            .where(SubstitutionRequest.status == "waiting", SubstitutionRequest.expires_at <= now)
            .with_for_update(skip_locked=True)
        )
    ).all()
    for r in rows:
        await _expire_one(db, redis, req=r, now=now)
    return len(rows)


# ---------------------------------------------------------------------------
# customer side
# ---------------------------------------------------------------------------
async def active_for_customer(db: AsyncSession, *, customer_id: UUID) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(SubstitutionRequest, Order, OrderItem)
            .join(Order, Order.id == SubstitutionRequest.order_id)
            .join(OrderItem, OrderItem.id == SubstitutionRequest.order_item_id)
            .where(Order.customer_id == customer_id, SubstitutionRequest.status == "waiting")
            .order_by(SubstitutionRequest.expires_at)
        )
    ).all()
    return [_req_dict(r, order_code=o.order_code, item=i.name) for r, o, i in rows]


async def decide(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    request_id: UUID,
    sku_code: str | None,
    skip: bool,
    compat_ack: set[str] | None = None,
    gateway: RazorpayGateway | None = None,
    staff_actor: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    stmt = (
        select(SubstitutionRequest, Order)
        .join(Order, Order.id == SubstitutionRequest.order_id)
        .where(SubstitutionRequest.id == request_id)
        .with_for_update(of=SubstitutionRequest)
    )
    if staff_actor is None:
        stmt = stmt.where(Order.customer_id == customer_id)
    row = (await db.execute(stmt)).first()
    if row is None:
        raise AppError("NOT_FOUND", "Request not found", http_status=404)
    req, order = row
    if req.status != "waiting" or req.expires_at <= now:
        if req.status == "waiting":
            await _expire_one(db, redis, req=req, now=now)
            await db.commit()
        raise AppError(
            "SUBSTITUTION_EXPIRED",
            "Time's up. We followed your earlier choice.",
            http_status=410,
            details={"resultText": req.result_text, "status": req.status},
        )
    if not skip and not sku_code:
        raise AppError("VALIDATION_ERROR", "Pick a swap or skip", http_status=422)
    decided_by = "staff" if staff_actor else "customer"
    actor = staff_actor or str(customer_id)
    if skip:
        text = await _finalize(
            db, redis, req=req, skip=True, sku_code=None, decided_by=decided_by,
            status="skipped", now=now, actor_id=actor,
        )  # fmt: skip
        return {"status": req.status, "resultText": text}
    cand = next((c for c in req.candidates if c["skuId"] == sku_code), None)
    if cand is None:
        raise AppError("VALIDATION_ERROR", "That swap isn't on offer", http_status=422)
    if staff_actor is None:
        await assert_fit_ack(db, order.customer_id, [str(sku_code)], compat_ack or set())
    oi = await db.scalar(select(OrderItem).where(OrderItem.id == req.order_item_id))
    assert oi is not None
    diff = (int(cand["pricePaise"]) - int(oi.unit_price_paise)) * int(req.short_qty)
    if diff > 0 and order.payment_method != "cod":
        if staff_actor is None and await wallet_balance(db, order.customer_id) >= diff:
            adj = await _new_adjustment(
                db, order=order, direction="collect", amount=diff, method="wallet",
                substitution_id=req.id, status="succeeded",
            )  # fmt: skip
            await _wallet_entry(
                db, order=order, delta=-diff, reason=f"Swap {req.request_code}",
                ref=adj.adjustment_code,
            )  # fmt: skip
        else:
            cfg = await edit_settings(db, redis)
            expires = now + timedelta(minutes=cfg["extraPaymentMinutes"])
            gw = gateway or RazorpayGateway(get_settings())
            adj = await _new_adjustment(
                db, order=order, direction="collect", amount=diff, method="razorpay",
                substitution_id=req.id, expires_at=expires,
            )  # fmt: skip
            gw_order = await gw.create_order(
                amount_paise=diff,
                receipt=adj.adjustment_code,
                notes={"orderCode": order.order_code, "adjustment": adj.adjustment_code},
            )
            adj.razorpay_order_id = str(gw_order["id"])
            req.chosen_sku_id = await db.scalar(select(Sku.id).where(Sku.sku_code == sku_code))
            req.expires_at = expires
            customer = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
            cfg_s = get_settings()
            return {
                "status": "waiting",
                "needsPayment": True,
                "payment": {
                    "razorpayOrderId": adj.razorpay_order_id,
                    "amountPaise": diff,
                    "currency": "INR",
                    "keyId": cfg_s.razorpay_key_id
                    if cfg_s.PAYMENT_MODE != "mock"
                    else "rzp_mock_test",
                    "expiresAt": expires.astimezone(IST).isoformat(),
                    "prefill": {
                        "name": customer.full_name if customer else None,
                        "contact": customer.phone_e164 if customer else None,
                    },
                },
            }
    text = await _finalize(
        db, redis, req=req, skip=False, sku_code=sku_code, decided_by=decided_by,
        status="approved", now=now, actor_id=actor, collected=True,
    )  # fmt: skip
    return {"status": req.status, "resultText": text}


async def on_substitution_payment(
    db: AsyncSession,
    redis: Redis | None,
    *,
    order: Order,
    adj: OrderPaymentAdjustment,
    gateway_payment_id: str,
    now: datetime,
) -> None:
    adj.status = "succeeded"
    adj.gateway_payment_id = gateway_payment_id
    req = await db.scalar(
        select(SubstitutionRequest)
        .where(SubstitutionRequest.id == adj.substitution_id)
        .with_for_update()
    )
    if req is None:
        return
    if req.status != "waiting" or req.chosen_sku_id is None:
        # too late: put the money back in the wallet
        await _wallet_entry(
            db, order=order, delta=adj.amount_paise,
            reason="Refund of late payment for an expired swap", ref=adj.adjustment_code,
        )  # fmt: skip
        return
    sku_code = await db.scalar(select(Sku.sku_code).where(Sku.id == req.chosen_sku_id))
    await _finalize(
        db, redis, req=req, skip=False, sku_code=sku_code, decided_by="customer",
        status="approved", now=now, actor_id=str(order.customer_id), collected=True,
    )  # fmt: skip


async def verify_substitution_payment(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    request_id: UUID,
    gateway_order_id: str,
    gateway_payment_id: str,
    signature: str,
    gateway: RazorpayGateway | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    cfg = get_settings()
    row = (
        await db.execute(
            select(SubstitutionRequest, Order)
            .join(Order, Order.id == SubstitutionRequest.order_id)
            .where(SubstitutionRequest.id == request_id, Order.customer_id == customer_id)
            .with_for_update(of=SubstitutionRequest)
        )
    ).first()
    if row is None:
        raise AppError("NOT_FOUND", "Request not found", http_status=404)
    req, order = row
    adj = await db.scalar(
        select(OrderPaymentAdjustment)
        .where(
            OrderPaymentAdjustment.substitution_id == req.id,
            OrderPaymentAdjustment.razorpay_order_id == gateway_order_id,
        )
        .with_for_update()
    )
    if adj is None:
        raise AppError("NOT_FOUND", "Payment not found", http_status=404)
    if cfg.PAYMENT_MODE != "mock":
        if not verify_checkout_signature(
            gateway_order_id, gateway_payment_id, signature, cfg.razorpay_key_secret
        ):
            raise AppError("INVALID_SIGNATURE", "Invalid payment signature", http_status=400)
        gw = gateway or RazorpayGateway(cfg)
        pay = await gw.fetch_payment(gateway_payment_id)
        if str(pay.get("status") or "") not in ("authorized", "captured"):
            raise AppError("PAYMENT_MISMATCH", "Payment not completed", http_status=400)
    if adj.status != "succeeded":
        await on_substitution_payment(
            db, redis, order=order, adj=adj, gateway_payment_id=gateway_payment_id, now=now
        )
    return {"status": req.status, "resultText": req.result_text}


# ---------------------------------------------------------------------------
# ops monitor
# ---------------------------------------------------------------------------
async def list_for_ops(db: AsyncSession, *, status: str | None) -> list[dict[str, Any]]:
    stmt = (
        select(SubstitutionRequest, Order, OrderItem)
        .join(Order, Order.id == SubstitutionRequest.order_id)
        .join(OrderItem, OrderItem.id == SubstitutionRequest.order_item_id)
        .order_by(SubstitutionRequest.created_at.desc())
        .limit(200)
    )
    if status == "waiting":
        stmt = stmt.where(SubstitutionRequest.status == "waiting")
    elif status == "auto_applied":
        stmt = stmt.where(SubstitutionRequest.status.in_(("auto_applied", "expired")))
    elif status:
        stmt = stmt.where(SubstitutionRequest.status == status)
    rows = (await db.execute(stmt)).all()
    from app.core.security import mask_phone

    return [
        {
            **_req_dict(r, order_code=o.order_code, item=i.name),
            "customerPhone": mask_phone(o.customer_phone),
        }
        for r, o, i in rows
    ]


async def list_call_tasks(db: AsyncSession, *, status: str | None) -> list[dict[str, Any]]:
    stmt = (
        select(OpsCallTask, Order)
        .join(Order, Order.id == OpsCallTask.order_id)
        .order_by(OpsCallTask.created_at.desc())
        .limit(200)
    )
    if status:
        stmt = stmt.where(OpsCallTask.status == status)
    from app.core.security import mask_phone

    return [
        {
            "id": str(t.id),
            "taskCode": t.task_code,
            "orderCode": o.order_code,
            "reason": t.reason,
            "status": t.status,
            "assignedTo": t.assigned_to,
            "note": t.note,
            "customerPhone": mask_phone(o.customer_phone),
            "createdAt": t.created_at.astimezone(IST).isoformat(),
        }
        for t, o in (await db.execute(stmt)).all()
    ]
