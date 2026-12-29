"""Round 3A Part 2: Deal caps, per-customer limits, promise, forecast, and reorder."""

from __future__ import annotations

import json
import math
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.time import IST
from app.models.catalogue import Offer, Product, Sku
from app.models.governance import AuditLog
from app.models.identity import Customer
from app.models.inventory import StockLevel
from app.models.locations import DeliverySlot, SlotBooking
from app.models.offers_reorder import OfferClaim, ReorderSuggestion
from app.models.orders import Order, OrderItem
from app.services.notification_service import enqueue_event
from app.services.pricing_engine import get_effective_settings


def _fmt_rs(paise: int) -> str:
    return f"{paise // 100:,}" if paise % 100 == 0 else f"{paise / 100:,.2f}"


async def _linked_customer_ids(db: AsyncSession, customer_id: UUID) -> list[UUID]:
    cust = await db.scalar(select(Customer).where(Customer.id == customer_id))
    if cust is None:
        return [customer_id]
    rows = (
        await db.scalars(select(Customer.id).where(Customer.phone_e164 == cust.phone_e164))
    ).all()
    return list(rows) or [customer_id]


async def evaluate_offer_for_customer(
    db: AsyncSession,
    redis: Redis,
    *,
    offer: Offer,
    customer_id: UUID | None,
    requested_qty: int,
    normal_unit_paise: int,
    deal_unit_paise: int,
) -> dict[str, Any]:
    if not offer.active or offer.status == "exhausted" or offer.status == "paused":
        return {
            "dealQty": 0,
            "normalQty": requested_qty,
            "dealUnitPaise": deal_unit_paise,
            "normalUnitPaise": normal_unit_paise,
            "lineTotalPaise": requested_qty * normal_unit_paise,
            "splitNote": None,
        }

    cfg = await get_effective_settings(db, redis)
    offers_cfg = cfg.get("offers") or {}
    default_limit = int(offers_cfg.get("defaultPerCustomerLimit", 2))

    cap = offer.deal_stock_cap if offer.deal_stock_cap is not None else offer.stock_limit
    claimed = max(offer.deal_claimed, offer.claimed_count)
    remaining_cap = max(0, cap - claimed) if cap is not None else requested_qty

    limit = offer.per_customer_limit if offer.per_customer_limit is not None else default_limit
    remaining_cust = requested_qty
    if customer_id is not None and limit is not None:
        linked_ids = await _linked_customer_ids(db, customer_id)
        prior = (
            await db.scalar(
                select(func.coalesce(func.sum(OfferClaim.qty), 0)).where(
                    OfferClaim.offer_id == offer.id,
                    OfferClaim.customer_id.in_(linked_ids),
                    OfferClaim.status.in_(("reserved", "confirmed")),
                )
            )
            or 0
        )
        remaining_cust = max(0, limit - int(prior))

    deal_qty = min(requested_qty, remaining_cap, remaining_cust)
    normal_qty = requested_qty - deal_qty
    split_note: str | None = None
    if deal_qty < requested_qty:
        if remaining_cap <= 0:
            split_note = f"Deal ended – sold out at ₹{_fmt_rs(deal_unit_paise)}"
        elif deal_qty > 0 and normal_qty > 0:
            split_note = (
                f"{deal_qty} at deal price ₹{_fmt_rs(deal_unit_paise)}, "
                f"{normal_qty} at ₹{_fmt_rs(normal_unit_paise)} (limit {limit} per customer)"
            )
        elif deal_qty == 0 and limit is not None and remaining_cust == 0:
            split_note = (
                f"Limit {limit} per customer at deal price reached; "
                f"priced at ₹{_fmt_rs(normal_unit_paise)}"
            )

    return {
        "dealQty": deal_qty,
        "normalQty": normal_qty,
        "dealUnitPaise": deal_unit_paise,
        "normalUnitPaise": normal_unit_paise,
        "lineTotalPaise": deal_qty * deal_unit_paise + normal_qty * normal_unit_paise,
        "splitNote": split_note,
    }


async def claim_offer_units(
    db: AsyncSession,
    redis: Redis,
    *,
    offer_id: UUID,
    order_id: UUID,
    customer_id: UUID,
    sku_id: UUID,
    qty: int,
) -> OfferClaim:
    if qty <= 0:
        raise AppError("INVALID_QTY", "Claim qty must be positive", http_status=422)

    offer = await db.scalar(select(Offer).where(Offer.id == offer_id).with_for_update())
    if offer is None or not offer.active or offer.status == "exhausted":
        raise AppError("QUOTE_CHANGED", "This deal has sold out", http_status=409)

    cfg = await get_effective_settings(db, redis)
    offers_cfg = cfg.get("offers") or {}
    default_limit = int(offers_cfg.get("defaultPerCustomerLimit", 2))

    cap = offer.deal_stock_cap if offer.deal_stock_cap is not None else offer.stock_limit
    claimed = max(offer.deal_claimed, offer.claimed_count)
    if cap is not None and claimed + qty > cap:
        raise AppError("QUOTE_CHANGED", "Deal stock cap reached", http_status=409)

    limit = offer.per_customer_limit if offer.per_customer_limit is not None else default_limit
    if limit is not None:
        linked_ids = await _linked_customer_ids(db, customer_id)
        prior = (
            await db.scalar(
                select(func.coalesce(func.sum(OfferClaim.qty), 0)).where(
                    OfferClaim.offer_id == offer.id,
                    OfferClaim.customer_id.in_(linked_ids),
                    OfferClaim.status.in_(("reserved", "confirmed")),
                )
            )
            or 0
        )
        if int(prior) + qty > limit:
            raise AppError(
                "QUOTE_CHANGED",
                f"Limit of {limit} per customer at deal price exceeded",
                http_status=409,
            )

    claim = OfferClaim(
        offer_id=offer.id,
        order_id=order_id,
        customer_id=customer_id,
        sku_id=sku_id,
        qty=qty,
        status="reserved",
    )
    db.add(claim)
    offer.deal_claimed += qty
    offer.claimed_count += qty
    if cap is not None and offer.deal_claimed >= cap:
        offer.status = "exhausted"
    await db.flush()
    return claim


async def release_offer_claims_for_order(db: AsyncSession, *, order_id: UUID) -> int:
    claims = (
        await db.scalars(
            select(OfferClaim)
            .where(
                OfferClaim.order_id == order_id,
                OfferClaim.status.in_(("reserved", "confirmed")),
            )
            .with_for_update()
        )
    ).all()
    released = 0
    for c in claims:
        offer = await db.scalar(select(Offer).where(Offer.id == c.offer_id).with_for_update())
        c.status = "released"
        if offer is not None:
            offer.deal_claimed = max(0, offer.deal_claimed - c.qty)
            offer.claimed_count = max(0, offer.claimed_count - c.qty)
            cap = offer.deal_stock_cap if offer.deal_stock_cap is not None else offer.stock_limit
            if offer.status == "exhausted" and (cap is None or offer.deal_claimed < cap):
                offer.status = "active"
        released += 1
    await db.flush()
    return released


async def next_available_promise(
    db: AsyncSession,
    redis: Redis | None,
    *,
    pincode: str = "641004",
    warehouse_code: str = "wh-cbe-01",
    now: datetime | None = None,
) -> dict[str, Any]:
    cache_key = f"hm:promise:{warehouse_code}:{pincode}"
    if redis is not None:
        cached = await redis.get(cache_key)
        if cached:
            return dict(json.loads(cached))

    now_ist = (now or datetime.now(UTC)).astimezone(IST)
    today = now_ist.date()
    tomorrow = today + timedelta(days=1)

    slots = (
        await db.scalars(
            select(DeliverySlot)
            .where(DeliverySlot.active.is_(True))
            .order_by(DeliverySlot.from_time.asc())
        )
    ).all()

    chosen: dict[str, Any] | None = None
    for offset in range(1, 8):
        target_d = today + timedelta(days=offset)
        bookings = (
            await db.scalars(
                select(SlotBooking).where(
                    SlotBooking.warehouse_code == warehouse_code,
                    SlotBooking.slot_date == target_d,
                )
            )
        ).all()
        booked_by_slot = {b.slot_code: b.booked_count for b in bookings}

        for sl in slots:
            booked = booked_by_slot.get(sl.slot_code, 0)
            if booked < sl.capacity_per_warehouse:
                if target_d == tomorrow:
                    label = f"Arrives tomorrow {sl.label}"
                    reason = None
                else:
                    label = (
                        f"Arrives {target_d.strftime('%a')}, "
                        f"{target_d.day} {target_d.strftime('%b')}"
                    )
                    reason = "Tomorrow's slots are full."
                chosen = {
                    "label": label,
                    "date": target_d.isoformat(),
                    "slotCode": sl.slot_code,
                    "slotStart": (
                        f"{target_d.isoformat()}T{sl.from_time.strftime('%H:%M:%S')}+05:30"
                    ),
                    "reason": reason,
                }
                break
        if chosen is not None:
            break

    if chosen is None:
        fallback_d = today + timedelta(days=2)
        chosen = {
            "label": (
                f"Arrives {fallback_d.strftime('%a')}, {fallback_d.day} {fallback_d.strftime('%b')}"
            ),
            "date": fallback_d.isoformat(),
            "slotCode": None,
            "slotStart": None,
            "reason": "Upcoming slots are busy.",
        }

    if redis is not None:
        await redis.set(cache_key, json.dumps(chosen), ex=60)
    return chosen


async def forecast_offer_impact(
    db: AsyncSession,
    redis: Redis,
    *,
    sku_ids: list[UUID],
    deal_price_paise: int,
    starts_at: datetime,
    ends_at: datetime,
    cap: int | None,
    limit: int | None,
) -> dict[str, Any]:
    cfg = await get_effective_settings(db, redis)
    offers_cfg = cfg.get("offers") or {}
    cap_cfg = cfg.get("capacity") or {}
    reorder_cfg = cfg.get("reorder") or {}

    uplift_pct = int(offers_cfg.get("forecastUpliftPct", 300))
    pack_cap = int(cap_cfg.get("packOrdersPerDay", 300))
    lookback_days = int(reorder_cfg.get("lookbackDays", 7))

    since = datetime.now(UTC) - timedelta(days=lookback_days)
    total_units_sold = 0
    total_available = 0

    if sku_ids:
        sold_q = await db.scalar(
            select(func.coalesce(func.sum(OrderItem.qty_ordered), 0))
            .join(Order, Order.id == OrderItem.order_id)
            .where(
                OrderItem.sku_id.in_(sku_ids),
                Order.status != "cancelled",
                Order.created_at >= since,
            )
        )
        total_units_sold = int(sold_q or 0)

        avail_q = await db.scalar(
            select(func.coalesce(func.sum(StockLevel.on_hand - StockLevel.reserved), 0)).where(
                StockLevel.sku_id.in_(sku_ids)
            )
        )
        total_available = max(0, int(avail_q or 0))

    avg_daily = max(1.0, total_units_sold / max(1, lookback_days))
    expected_units_day = avg_daily * (1.0 + uplift_pct / 100.0)
    expected_orders_day = max(1, math.ceil(expected_units_day / 1.5))

    slots = (await db.scalars(select(DeliverySlot).where(DeliverySlot.active.is_(True)))).all()
    slot_cap_day = sum(s.capacity_per_warehouse for s in slots)
    daily_capacity = slot_cap_day if slot_cap_day > 0 else pack_cap

    stock_runway_days = (
        round(total_available / expected_units_day, 1) if expected_units_day > 0 else 99.0
    )

    warnings: list[str] = []
    if stock_runway_days < 2.0:
        warnings.append(f"Stock lasts ~{stock_runway_days} days at sale pace")
    if expected_orders_day > daily_capacity:
        ratio = round(expected_orders_day / max(1, daily_capacity), 1)
        warnings.append(f"Orders may exceed packing capacity by ~{ratio}x")

    suggested_cap = (
        max(10, min(total_available, math.floor(daily_capacity * 1.5)))
        if total_available > 0
        else 20
    )
    suggested_limit = int(offers_cfg.get("defaultPerCustomerLimit", 2))

    days_chart = [
        {
            "day": (date.today() + timedelta(days=i)).isoformat(),
            "expectedOrders": expected_orders_day,
            "capacity": daily_capacity,
            "overCapacity": expected_orders_day > daily_capacity,
        }
        for i in range(1, 4)
    ]

    return {
        "dealPricePaise": deal_price_paise,
        "expectedUnitsPerDay": round(expected_units_day, 1),
        "expectedOrdersPerDay": expected_orders_day,
        "dailyCapacity": daily_capacity,
        "totalAvailableStock": total_available,
        "stockRunwayDays": stock_runway_days,
        "warnings": warnings,
        "suggestedCap": suggested_cap,
        "suggestedLimit": suggested_limit,
        "days": days_chart,
    }


async def scan_reorder_suggestions_in_session(
    db: AsyncSession,
    redis: Redis,
    *,
    now: datetime | None = None,
) -> dict[str, int]:
    now = now or datetime.now(UTC)
    cfg = await get_effective_settings(db, redis)
    r_cfg = cfg.get("reorder") or {}
    lookback_days = int(r_cfg.get("lookbackDays", 7))
    lead_days = int(r_cfg.get("leadTimeDays", 3))
    safety_days = int(r_cfg.get("safetyDays", 2))
    alert_below = float(r_cfg.get("alertWhenDaysLeftBelow", 3))

    since = now - timedelta(days=lookback_days)
    skus = (await db.scalars(select(Sku).where(Sku.active.is_(True)))).all()
    created = 0

    for sku in skus:
        sold = (
            await db.scalar(
                select(func.coalesce(func.sum(OrderItem.qty_ordered), 0))
                .join(Order, Order.id == OrderItem.order_id)
                .where(
                    OrderItem.sku_id == sku.id,
                    Order.status != "cancelled",
                    Order.created_at >= since,
                )
            )
            or 0
        )
        if int(sold) <= 0:
            continue
        avg_daily = float(sold) / max(1, lookback_days)
        avail = (
            await db.scalar(
                select(func.coalesce(func.sum(StockLevel.on_hand - StockLevel.reserved), 0)).where(
                    StockLevel.sku_id == sku.id
                )
            )
            or 0
        )
        avail_int = max(0, int(avail))
        days_left = avail_int / avg_daily
        if days_left >= alert_below:
            continue

        existing_open = await db.scalar(
            select(ReorderSuggestion).where(
                ReorderSuggestion.sku_id == sku.id, ReorderSuggestion.status == "open"
            )
        )
        if existing_open is not None:
            continue

        target_days = lead_days + safety_days + 7
        suggested_qty = max(1, math.ceil(avg_daily * target_days) - avail_int)
        db.add(
            ReorderSuggestion(
                sku_id=sku.id,
                avg_daily_sales=Decimal(f"{avg_daily:.2f}"),
                days_left=Decimal(f"{days_left:.2f}"),
                suggested_qty=suggested_qty,
                status="open",
            )
        )
        await enqueue_event(
            db,
            event_type="reorder_suggestion",
            recipient_type="staff",
            recipient_id="WH-441",
            entity_code=sku.sku_code,
            link="/portal/inventory/reorder",
            data={"sku": sku.sku_code, "days": f"{days_left:.1f}", "qty": suggested_qty},
            channels=("in_app",),
            dedupe_key=f"reorder:{sku.sku_code}:{now.date().isoformat()}",
            at=now,
        )
        created += 1

    await db.flush()
    return {"created": created}


async def list_reorder_suggestions(
    db: AsyncSession, *, status: str | None = None
) -> list[dict[str, Any]]:
    q = select(ReorderSuggestion).order_by(ReorderSuggestion.days_left.asc())
    if status:
        q = q.where(ReorderSuggestion.status == status)
    rows = (await db.scalars(q)).all()
    if not rows:
        return []
    sku_ids = {r.sku_id for r in rows}
    skus = (await db.scalars(select(Sku).where(Sku.id.in_(sku_ids)))).all()
    sku_map = {s.id: s for s in skus}
    prod_ids = {s.product_id for s in skus}
    prods = (await db.scalars(select(Product).where(Product.id.in_(prod_ids)))).all()
    prod_map = {p.id: p for p in prods}

    return [
        {
            "id": str(r.id),
            "skuId": str(r.sku_id),
            "skuCode": sku_map[r.sku_id].sku_code if r.sku_id in sku_map else "",
            "productName": prod_map[sku_map[r.sku_id].product_id].name
            if r.sku_id in sku_map and sku_map[r.sku_id].product_id in prod_map
            else "",
            "avgDailySales": float(r.avg_daily_sales),
            "daysLeft": float(r.days_left),
            "suggestedQty": r.suggested_qty,
            "status": r.status,
            "decidedBy": r.decided_by,
            "reason": r.reason,
            "createdAt": r.created_at.isoformat(),
        }
        for r in rows
    ]


async def decide_reorder_suggestion(
    db: AsyncSession,
    *,
    suggestion_id: UUID,
    status: str,
    actor_id: str,
    qty: int | None = None,
    reason: str | None = None,
    now: datetime,
) -> dict[str, Any]:
    row = await db.scalar(
        select(ReorderSuggestion).where(ReorderSuggestion.id == suggestion_id).with_for_update()
    )
    if row is None:
        raise AppError("NOT_FOUND", "Reorder suggestion not found", http_status=404)
    if qty is not None and qty > 0:
        row.suggested_qty = qty
    row.status = status
    row.decided_by = actor_id
    row.decided_at = now
    row.reason = reason
    db.add(
        AuditLog(
            audit_code=f"AUD-{uuid4().hex[:10].upper()}",
            source="real",
            actor_id=actor_id,
            actor_role="staff",
            action=f"reorder.{status}",
            entity="reorder_suggestion",
            entity_code=str(row.id),
            after_state=json.dumps({"suggestedQty": row.suggested_qty, "reason": reason}),
            reason=reason,
        )
    )
    await db.flush()
    return {"id": str(row.id), "status": row.status, "suggestedQty": row.suggested_qty}
