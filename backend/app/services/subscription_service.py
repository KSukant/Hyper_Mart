from __future__ import annotations

import io
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code, next_order_code
from app.core.time import now_ist, today_ist
from app.integrations.razorpay import RazorpayGateway, verify_checkout_signature
from app.models.catalogue import Offer, Price, Product, Sku
from app.models.identity import Customer, CustomerAddress
from app.models.inventory import Bin, StockLevel
from app.models.locations import DeliverySlot, SlotBooking
from app.models.orders import Order, OrderItem, OrderStatusHistory
from app.models.subscriptions import (
    Subscription,
    SubscriptionDayOverride,
    SubscriptionItem,
    SubscriptionPause,
    SubscriptionRun,
    WalletTopup,
)
from app.models.wallet import WalletLedger
from app.services.inventory_service import release_reservation, reserve_stock, restock_return
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.pricing_engine import compute_sku_price, get_effective_settings
from app.services.serviceability import require_serviceable

WEEKDAY_KEYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
MORNING_SLOT_CODE = "s-sub-05"


def _parse_hhmm(raw: str, default_hh: int = 22, default_mm: int = 0) -> time:
    try:
        parts = str(raw).strip().split(":")
        return time(int(parts[0]), int(parts[1]))
    except Exception:
        return time(default_hh, default_mm)


def is_day_locked(
    target_date: date,
    *,
    cutoff_time_str: str = "22:00",
    at: datetime | None = None,
) -> bool:
    """Return True if target_date is past or after D-1 cutoffTime IST."""
    ist_now = now_ist(at)
    today = ist_now.date()
    if target_date <= today:
        return True
    if target_date == today + timedelta(days=1):
        cutoff_t = _parse_hhmm(cutoff_time_str, 22, 0)
        return ist_now.time() >= cutoff_t
    return False


def next_unlocked_date(
    *,
    cutoff_time_str: str = "22:00",
    at: datetime | None = None,
) -> date:
    ist_now = now_ist(at)
    tomorrow = ist_now.date() + timedelta(days=1)
    if is_day_locked(tomorrow, cutoff_time_str=cutoff_time_str, at=at):
        return tomorrow + timedelta(days=1)
    return tomorrow


async def get_wallet_balance_paise(db: AsyncSession, customer_id: UUID) -> int:
    total = await db.scalar(
        select(func.coalesce(func.sum(WalletLedger.delta_paise), 0)).where(
            WalletLedger.customer_id == customer_id
        )
    )
    return max(0, int(total or 0))


async def get_wallet_summary(db: AsyncSession, customer_id: UUID) -> dict[str, Any]:
    balance = await get_wallet_balance_paise(db, customer_id)
    rows = list(
        (
            await db.scalars(
                select(WalletLedger)
                .where(WalletLedger.customer_id == customer_id)
                .order_by(WalletLedger.created_at.desc())
                .limit(25)
            )
        ).all()
    )
    return {
        "balancePaise": balance,
        "ledger": [
            {
                "id": str(r.id),
                "deltaPaise": r.delta_paise,
                "reason": r.reason,
                "referenceCode": r.reference_code,
                "createdAt": r.created_at.isoformat(),
            }
            for r in rows
        ],
    }


async def create_wallet_topup(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    amount_paise: int,
    idempotency_key: str | None = None,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
) -> dict[str, Any]:
    cfg = settings or get_settings()
    eff = await get_effective_settings(db, redis)
    min_topup = int(eff.get("subscription.minTopUp", 20000))
    if amount_paise < min_topup:
        raise AppError(
            "VALIDATION_ERROR",
            f"Minimum top-up is ₹{round(min_topup / 100)}",
            http_status=422,
        )

    if idempotency_key:
        existing = await db.scalar(
            select(WalletTopup).where(
                WalletTopup.customer_id == customer_id,
                WalletTopup.idempotency_key == idempotency_key,
            )
        )
        if existing is not None:
            return {
                "topupCode": existing.topup_code,
                "amountPaise": existing.amount_paise,
                "status": existing.status,
                "gatewayOrderId": existing.gateway_order_id,
                "keyId": cfg.razorpay_key_id if cfg.PAYMENT_MODE != "mock" else "rzp_mock_test",
                "currency": "INR",
            }

    topup_code = await next_business_code(db, "TOP", pad=6)
    gw = gateway or RazorpayGateway(cfg)
    gw_order = await gw.create_order(
        amount_paise=amount_paise,
        receipt=topup_code,
        notes={"topupCode": topup_code, "type": "wallet_topup"},
    )
    gw_order_id = str(gw_order["id"])

    row = WalletTopup(
        topup_code=topup_code,
        customer_id=customer_id,
        amount_paise=amount_paise,
        status="pending",
        gateway_order_id=gw_order_id,
        idempotency_key=idempotency_key,
    )
    db.add(row)
    await db.flush()
    return {
        "topupCode": row.topup_code,
        "amountPaise": row.amount_paise,
        "status": row.status,
        "gatewayOrderId": gw_order_id,
        "keyId": cfg.razorpay_key_id if cfg.PAYMENT_MODE != "mock" else "rzp_mock_test",
        "currency": "INR",
    }


async def verify_wallet_topup(
    db: AsyncSession,
    *,
    customer_id: UUID,
    topup_code: str,
    gateway_order_id: str,
    gateway_payment_id: str,
    signature: str,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
) -> dict[str, Any]:
    cfg = settings or get_settings()
    row = await db.scalar(
        select(WalletTopup)
        .where(WalletTopup.topup_code == topup_code, WalletTopup.customer_id == customer_id)
        .with_for_update()
    )
    if row is None:
        raise AppError("NOT_FOUND", "Top-up not found", http_status=404)
    if row.status == "successful":
        bal = await get_wallet_balance_paise(db, customer_id)
        return {"topupCode": row.topup_code, "status": "successful", "balancePaise": bal}

    if row.gateway_order_id != gateway_order_id:
        raise AppError("PAYMENT_MISMATCH", "Gateway order ID mismatch", http_status=400)

    if cfg.PAYMENT_MODE != "mock":
        if not verify_checkout_signature(
            gateway_order_id, gateway_payment_id, signature, cfg.razorpay_key_secret
        ):
            raise AppError("INVALID_SIGNATURE", "Invalid payment signature", http_status=400)
        gw = gateway or RazorpayGateway(cfg)
        gw_pay = await gw.fetch_payment(gateway_payment_id)
        if str(gw_pay.get("status") or "") not in ("authorized", "captured"):
            raise AppError("PAYMENT_MISMATCH", "Payment not authorized/captured", http_status=400)

    row.status = "successful"
    row.gateway_payment_id = gateway_payment_id
    db.add(
        WalletLedger(
            source="real",
            customer_id=customer_id,
            delta_paise=row.amount_paise,
            reason=f"Morning Basket wallet top-up {row.topup_code}",
            reference_code=row.topup_code,
        )
    )
    await db.flush()
    bal = await get_wallet_balance_paise(db, customer_id)
    return {"topupCode": row.topup_code, "status": "successful", "balancePaise": bal}


async def _load_owned_subscription(
    db: AsyncSession,
    *,
    customer_id: UUID,
    subscription_code: str,
    for_update: bool = False,
) -> Subscription:
    stmt = select(Subscription).where(
        Subscription.subscription_code == subscription_code,
        Subscription.customer_id == customer_id,
    )
    if for_update:
        stmt = stmt.with_for_update()
    sub = await db.scalar(stmt)
    if sub is None:
        raise AppError("NOT_FOUND", "Subscription not found", http_status=404)
    return sub


async def _compute_day_basket(
    db: AsyncSession,
    *,
    subs: list[Subscription],
    target_date: date,
    is_member: bool,
    at: datetime | None = None,
) -> tuple[list[dict[str, Any]], int, str | None]:
    """Compute merged daily basket for a customer's subscriptions on target_date.

    Returns (lines, total_paise, skip_reason).
    """
    if not subs:
        return [], 0, "no_subscription"

    sub_ids = [s.id for s in subs]
    active_subs = [s for s in subs if s.status == "active"]
    if not active_subs:
        return [], 0, "paused"

    pauses = list(
        (
            await db.scalars(
                select(SubscriptionPause).where(
                    SubscriptionPause.subscription_id.in_(sub_ids),
                    SubscriptionPause.from_date <= target_date,
                    SubscriptionPause.to_date >= target_date,
                )
            )
        ).all()
    )
    paused_sub_ids = {p.subscription_id for p in pauses}

    overrides = list(
        (
            await db.scalars(
                select(SubscriptionDayOverride).where(
                    SubscriptionDayOverride.subscription_id.in_(sub_ids),
                    SubscriptionDayOverride.date == target_date,
                )
            )
        ).all()
    )
    skip_day_subs = {ov.subscription_id for ov in overrides if ov.action == "skip_day"}

    eff_subs = [s for s in active_subs if s.id not in paused_sub_ids and s.id not in skip_day_subs]
    if not eff_subs:
        return [], 0, "paused"

    eff_ids = [s.id for s in eff_subs]
    items = list(
        (
            await db.scalars(
                select(SubscriptionItem).where(
                    SubscriptionItem.subscription_id.in_(eff_ids),
                    SubscriptionItem.active.is_(True),
                    SubscriptionItem.start_date <= target_date,
                )
            )
        ).all()
    )

    weekday_key = WEEKDAY_KEYS[target_date.weekday()]
    qty_by_sku: dict[UUID, int] = {}
    ripeness_by_sku: dict[UUID, str | None] = {}

    for it in items:
        if it.end_date is not None and it.end_date < target_date:
            continue
        base_qty = int((it.qty_by_weekday or {}).get(weekday_key, 0) or 0)
        if base_qty > 0:
            qty_by_sku[it.sku_id] = qty_by_sku.get(it.sku_id, 0) + base_qty
            if it.ripeness_pref:
                ripeness_by_sku[it.sku_id] = it.ripeness_pref

    for ov in overrides:
        if ov.subscription_id not in eff_ids or ov.sku_id is None:
            continue
        if ov.action == "skip_item":
            qty_by_sku[ov.sku_id] = 0
        elif ov.action == "set_qty":
            qty_by_sku[ov.sku_id] = max(0, int(ov.qty))
        elif ov.action == "add_once":
            qty_by_sku[ov.sku_id] = qty_by_sku.get(ov.sku_id, 0) + max(0, int(ov.qty))

    final_sku_ids = [sid for sid, q in qty_by_sku.items() if q > 0]
    if not final_sku_ids:
        return [], 0, "no_items"

    skus = {s.id: s for s in (await db.scalars(select(Sku).where(Sku.id.in_(final_sku_ids)))).all()}
    prod_ids = [s.product_id for s in skus.values()]
    prods = {
        p.id: p for p in (await db.scalars(select(Product).where(Product.id.in_(prod_ids)))).all()
    }
    now_dt = at or datetime.now(UTC)
    price_rows = (
        await db.scalars(
            select(Price)
            .where(Price.sku_id.in_(final_sku_ids), Price.effective_to.is_(None))
            .order_by(Price.effective_from.desc())
        )
    ).all()
    prices_by_sku: dict[UUID, Price] = {}
    for pr in price_rows:
        prices_by_sku.setdefault(pr.sku_id, pr)
    prod_codes = [p.product_code for p in prods.values()]
    active_offers = list(
        (
            await db.scalars(
                select(Offer).where(Offer.product_code.in_(prod_codes), Offer.active.is_(True))
            )
        ).all()
    )
    offers_by_prod: dict[str, list[Offer]] = {}
    for off in active_offers:
        offers_by_prod.setdefault(off.product_code, []).append(off)

    lines: list[dict[str, Any]] = []
    total_paise = 0
    for sid in final_sku_ids:
        sku = skus.get(sid)
        if sku is None or not sku.active:
            continue
        prod = prods.get(sku.product_id)
        if prod is None or prod.status != "active":
            continue
        price_row = prices_by_sku.get(sid)
        if price_row is None:
            continue
        qty = qty_by_sku[sid]
        priced = compute_sku_price(
            prod,
            sku,
            price_row,
            offers_by_prod.get(prod.product_code, []),
            city_code="cbe",
            is_member=is_member,
            at=now_dt,
        )
        unit_paise = int(priced.final_price_paise)
        line_total = unit_paise * qty
        total_paise += line_total
        lines.append(
            {
                "skuId": str(sku.id),
                "skuCode": sku.sku_code,
                "productId": str(prod.id),
                "productCode": prod.product_code,
                "name": prod.name,
                "department": prod.department,
                "variantLabel": sku.sku_name,
                "qty": qty,
                "unitPricePaise": unit_paise,
                "lineTotalPaise": line_total,
                "ripenessPref": ripeness_by_sku.get(sid),
                "returnPolicyCode": prod.return_policy_code,
            }
        )

    if not lines:
        return [], 0, "no_items"
    return lines, total_paise, None


async def create_subscription(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    address_id: UUID,
    items: list[dict[str, Any]],
    at: datetime | None = None,
) -> dict[str, Any]:
    eff = await get_effective_settings(db, redis)
    cutoff_str = str(eff.get("subscription.cutoffTime", "22:00"))
    max_qty = int(eff.get("subscription.maxQtyPerItemPerDay", 5))
    earliest = next_unlocked_date(cutoff_time_str=cutoff_str, at=at)

    addr = await db.scalar(
        select(CustomerAddress).where(
            CustomerAddress.id == address_id, CustomerAddress.customer_id == customer_id
        )
    )
    if addr is None:
        raise AppError("NOT_FOUND", "Address not found", http_status=404)
    await require_serviceable(db, addr.pincode)

    sub_code = await next_business_code(db, f"SUB-{today_ist(at).strftime('%y%m%d')}", pad=4)
    sub = Subscription(
        subscription_code=sub_code,
        customer_id=customer_id,
        address_id=address_id,
        status="active",
    )
    db.add(sub)
    await db.flush()

    for item in items:
        sku = await db.scalar(
            select(Sku).where(Sku.sku_code == item["skuCode"], Sku.active.is_(True))
        )
        if sku is None:
            raise AppError("NOT_FOUND", f"SKU {item['skuCode']} not found", http_status=404)
        prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
        if prod is None or not prod.subscribable:
            raise AppError(
                "NOT_SUBSCRIBABLE",
                "Only daily-need items marked subscribable can join Morning Basket",
                http_status=422,
            )
        raw_pattern = item.get("qtyByWeekday") or {}
        pattern = {k: min(max(0, int(raw_pattern.get(k, 0))), max_qty) for k in WEEKDAY_KEYS}
        start_d = item.get("startDate") or earliest
        if isinstance(start_d, str):
            start_d = date.fromisoformat(start_d)
        if start_d < earliest:
            start_d = earliest
        end_d = item.get("endDate")
        if isinstance(end_d, str):
            end_d = date.fromisoformat(end_d)
        db.add(
            SubscriptionItem(
                subscription_id=sub.id,
                sku_id=sku.id,
                qty_by_weekday=pattern,
                ripeness_pref=item.get("ripenessPref"),
                start_date=start_d,
                end_date=end_d,
                active=True,
            )
        )
    await db.flush()
    return await get_subscription_detail(db, customer_id=customer_id, subscription_code=sub_code)


async def list_subscriptions(db: AsyncSession, *, customer_id: UUID) -> list[dict[str, Any]]:
    subs = list(
        (
            await db.scalars(
                select(Subscription)
                .where(Subscription.customer_id == customer_id)
                .order_by(Subscription.created_at.desc())
            )
        ).all()
    )
    out: list[dict[str, Any]] = []
    for s in subs:
        out.append(
            await get_subscription_detail(
                db, customer_id=customer_id, subscription_code=s.subscription_code
            )
        )
    return out


async def get_subscription_detail(
    db: AsyncSession, *, customer_id: UUID, subscription_code: str
) -> dict[str, Any]:
    sub = await _load_owned_subscription(
        db, customer_id=customer_id, subscription_code=subscription_code
    )
    addr = await db.scalar(select(CustomerAddress).where(CustomerAddress.id == sub.address_id))
    rows = (
        await db.execute(
            select(SubscriptionItem, Sku, Product)
            .join(Sku, Sku.id == SubscriptionItem.sku_id)
            .join(Product, Product.id == Sku.product_id)
            .where(SubscriptionItem.subscription_id == sub.id)
            .order_by(SubscriptionItem.created_at.asc())
        )
    ).all()
    pauses = list(
        (
            await db.scalars(
                select(SubscriptionPause)
                .where(SubscriptionPause.subscription_id == sub.id)
                .order_by(SubscriptionPause.from_date.asc())
            )
        ).all()
    )
    return {
        "subscriptionCode": sub.subscription_code,
        "status": sub.status,
        "addressId": str(sub.address_id),
        "addressSummary": f"{addr.label} · {addr.area}, {addr.pincode}" if addr else "",
        "cancelledAt": sub.cancelled_at.isoformat() if sub.cancelled_at else None,
        "cancelReason": sub.cancel_reason,
        "items": [
            {
                "id": str(it.id),
                "skuCode": sku.sku_code,
                "productSlug": prod.slug,
                "productName": prod.name,
                "variantLabel": sku.sku_name,
                "qtyByWeekday": it.qty_by_weekday,
                "ripenessPref": it.ripeness_pref,
                "startDate": it.start_date.isoformat(),
                "endDate": it.end_date.isoformat() if it.end_date else None,
                "active": it.active,
            }
            for it, sku, prod in rows
        ],
        "pauses": [
            {
                "id": str(p.id),
                "fromDate": p.from_date.isoformat(),
                "toDate": p.to_date.isoformat(),
                "reason": p.reason,
            }
            for p in pauses
        ],
    }


async def update_subscription(
    db: AsyncSession,
    *,
    customer_id: UUID,
    subscription_code: str,
    status: str | None = None,
    address_id: UUID | None = None,
    cancel_reason: str | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    sub = await _load_owned_subscription(
        db, customer_id=customer_id, subscription_code=subscription_code, for_update=True
    )
    if address_id is not None:
        addr = await db.scalar(
            select(CustomerAddress).where(
                CustomerAddress.id == address_id, CustomerAddress.customer_id == customer_id
            )
        )
        if addr is None:
            raise AppError("NOT_FOUND", "Address not found", http_status=404)
        await require_serviceable(db, addr.pincode)
        sub.address_id = address_id
    if status in ("active", "paused"):
        sub.status = status
    elif status == "cancelled":
        sub.status = "cancelled"
        sub.cancelled_at = at or datetime.now(UTC)
        sub.cancel_reason = cancel_reason
    await db.flush()
    return await get_subscription_detail(
        db, customer_id=customer_id, subscription_code=subscription_code
    )


async def add_subscription_item(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    subscription_code: str,
    sku_code: str,
    qty_by_weekday: dict[str, int],
    ripeness_pref: str | None = None,
    start_date_val: date | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    sub = await _load_owned_subscription(
        db, customer_id=customer_id, subscription_code=subscription_code, for_update=True
    )
    eff = await get_effective_settings(db, redis)
    cutoff_str = str(eff.get("subscription.cutoffTime", "22:00"))
    max_qty = int(eff.get("subscription.maxQtyPerItemPerDay", 5))
    earliest = next_unlocked_date(cutoff_time_str=cutoff_str, at=at)

    sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code, Sku.active.is_(True)))
    if sku is None:
        raise AppError("NOT_FOUND", "SKU not found", http_status=404)
    prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
    if prod is None or not prod.subscribable:
        raise AppError(
            "NOT_SUBSCRIBABLE",
            "Only daily-need items marked subscribable can join Morning Basket",
            http_status=422,
        )

    pattern = {k: min(max(0, int(qty_by_weekday.get(k, 0))), max_qty) for k in WEEKDAY_KEYS}
    s_date = start_date_val or earliest
    if s_date < earliest:
        s_date = earliest

    it = SubscriptionItem(
        subscription_id=sub.id,
        sku_id=sku.id,
        qty_by_weekday=pattern,
        ripeness_pref=ripeness_pref,
        start_date=s_date,
        active=True,
    )
    db.add(it)
    await db.flush()
    return await get_subscription_detail(
        db, customer_id=customer_id, subscription_code=subscription_code
    )


async def update_subscription_item(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    subscription_code: str,
    item_id: UUID,
    qty_by_weekday: dict[str, int] | None = None,
    active: bool | None = None,
    ripeness_pref: str | None = None,
) -> dict[str, Any]:
    sub = await _load_owned_subscription(
        db, customer_id=customer_id, subscription_code=subscription_code
    )
    it = await db.scalar(
        select(SubscriptionItem).where(
            SubscriptionItem.id == item_id, SubscriptionItem.subscription_id == sub.id
        )
    )
    if it is None:
        raise AppError("NOT_FOUND", "Subscription item not found", http_status=404)
    eff = await get_effective_settings(db, redis)
    max_qty = int(eff.get("subscription.maxQtyPerItemPerDay", 5))
    if qty_by_weekday is not None:
        it.qty_by_weekday = {
            k: min(max(0, int(qty_by_weekday.get(k, 0))), max_qty) for k in WEEKDAY_KEYS
        }
    if active is not None:
        it.active = active
    if ripeness_pref is not None:
        it.ripeness_pref = ripeness_pref
    await db.flush()
    return await get_subscription_detail(
        db, customer_id=customer_id, subscription_code=subscription_code
    )


async def delete_subscription_item(
    db: AsyncSession,
    *,
    customer_id: UUID,
    subscription_code: str,
    item_id: UUID,
) -> dict[str, Any]:
    sub = await _load_owned_subscription(
        db, customer_id=customer_id, subscription_code=subscription_code
    )
    it = await db.scalar(
        select(SubscriptionItem).where(
            SubscriptionItem.id == item_id, SubscriptionItem.subscription_id == sub.id
        )
    )
    if it is None:
        raise AppError("NOT_FOUND", "Subscription item not found", http_status=404)
    await db.delete(it)
    await db.flush()
    return {"deleted": True}


async def upsert_day_overrides(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    target_date: date,
    overrides_in: list[dict[str, Any]],
    at: datetime | None = None,
) -> dict[str, Any]:
    eff = await get_effective_settings(db, redis)
    cutoff_str = str(eff.get("subscription.cutoffTime", "22:00"))
    max_qty = int(eff.get("subscription.maxQtyPerItemPerDay", 5))
    if is_day_locked(target_date, cutoff_time_str=cutoff_str, at=at):
        raise AppError(
            "BASKET_LOCKED",
            "Tomorrow's basket is already being packed",
            http_status=423,
        )

    subs = list(
        (
            await db.scalars(
                select(Subscription)
                .where(Subscription.customer_id == customer_id, Subscription.status == "active")
                .order_by(Subscription.created_at.asc())
                .with_for_update()
            )
        ).all()
    )
    if not subs:
        raise AppError("NOT_FOUND", "No active subscription found", http_status=404)
    sub_by_code = {s.subscription_code: s for s in subs}
    default_sub = subs[0]

    for ov in overrides_in:
        sub = sub_by_code.get(ov.get("subscriptionCode") or "", default_sub)
        action = str(ov["action"])
        sku_code = ov.get("skuCode")
        sku_id: UUID | None = None
        if sku_code:
            sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
            if sku is None:
                raise AppError("NOT_FOUND", f"SKU {sku_code} not found", http_status=404)
            sku_id = sku.id
        qty = min(max(0, int(ov.get("qty", 0))), max_qty)

        existing = await db.scalar(
            select(SubscriptionDayOverride).where(
                SubscriptionDayOverride.subscription_id == sub.id,
                SubscriptionDayOverride.date == target_date,
                SubscriptionDayOverride.sku_id == sku_id,
                SubscriptionDayOverride.action == action,
            )
        )
        if ov.get("remove"):
            if existing is not None:
                await db.delete(existing)
        elif existing is not None:
            existing.qty = qty
        else:
            db.add(
                SubscriptionDayOverride(
                    subscription_id=sub.id,
                    date=target_date,
                    sku_id=sku_id,
                    action=action,
                    qty=qty,
                    created_by="customer",
                )
            )
    await db.flush()
    return await get_tomorrow_basket(
        db, redis, customer_id=customer_id, target_date=target_date, at=at
    )


async def add_pause(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    from_date: date,
    to_date: date,
    reason: str = "vacation",
    subscription_code: str | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    if to_date < from_date:
        raise AppError("VALIDATION_ERROR", "toDate must be on or after fromDate", http_status=422)
    eff = await get_effective_settings(db, redis)
    cutoff_str = str(eff.get("subscription.cutoffTime", "22:00"))
    if is_day_locked(from_date, cutoff_time_str=cutoff_str, at=at):
        raise AppError(
            "BASKET_LOCKED",
            "Tomorrow's basket is already being packed",
            http_status=423,
        )

    stmt = select(Subscription).where(
        Subscription.customer_id == customer_id, Subscription.status == "active"
    )
    if subscription_code:
        stmt = stmt.where(Subscription.subscription_code == subscription_code)
    subs = list((await db.scalars(stmt)).all())
    if not subs:
        raise AppError("NOT_FOUND", "No active subscription found", http_status=404)

    created_ids: list[str] = []
    for sub in subs:
        p = SubscriptionPause(
            subscription_id=sub.id,
            from_date=from_date,
            to_date=to_date,
            reason=reason,
        )
        db.add(p)
        await db.flush()
        created_ids.append(str(p.id))
    return {
        "pauseIds": created_ids,
        "fromDate": from_date.isoformat(),
        "toDate": to_date.isoformat(),
    }


async def delete_pause(db: AsyncSession, *, customer_id: UUID, pause_id: UUID) -> dict[str, Any]:
    row = await db.scalar(
        select(SubscriptionPause)
        .join(Subscription, Subscription.id == SubscriptionPause.subscription_id)
        .where(SubscriptionPause.id == pause_id, Subscription.customer_id == customer_id)
    )
    if row is None:
        raise AppError("NOT_FOUND", "Pause not found", http_status=404)
    await db.delete(row)
    await db.flush()
    return {"deleted": True}


async def get_tomorrow_basket(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    target_date: date | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    eff = await get_effective_settings(db, redis)
    cutoff_str = str(eff.get("subscription.cutoffTime", "22:00"))
    d = target_date or (today_ist(at) + timedelta(days=1))
    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    is_member = bool(customer.is_member) if customer else False
    subs = list(
        (
            await db.scalars(select(Subscription).where(Subscription.customer_id == customer_id))
        ).all()
    )
    lines, total_paise, skip_reason = await _compute_day_basket(
        db, subs=subs, target_date=d, is_member=is_member, at=at
    )
    locked = is_day_locked(d, cutoff_time_str=cutoff_str, at=at)
    balance = await get_wallet_balance_paise(db, customer_id)
    return {
        "date": d.isoformat(),
        "locked": locked,
        "cutoffTime": cutoff_str,
        "slotWindow": str(eff.get("subscription.slotWindow", "05:00-07:00")),
        "skipReason": skip_reason,
        "lines": lines,
        "totalPaise": total_paise,
        "walletBalancePaise": balance,
    }


async def get_subscription_calendar(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    month_str: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    year, month = map(int, month_str.split("-"))
    first_day = date(year, month, 1)
    next_month = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    days_count = (next_month - first_day).days

    eff = await get_effective_settings(db, redis)
    cutoff_str = str(eff.get("subscription.cutoffTime", "22:00"))
    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    is_member = bool(customer.is_member) if customer else False
    subs = list(
        (
            await db.scalars(select(Subscription).where(Subscription.customer_id == customer_id))
        ).all()
    )
    sub_ids = [s.id for s in subs]

    runs = (
        list(
            (
                await db.scalars(
                    select(SubscriptionRun)
                    .where(
                        SubscriptionRun.subscription_id.in_(sub_ids),
                        SubscriptionRun.date >= first_day,
                        SubscriptionRun.date < next_month,
                    )
                    .order_by(SubscriptionRun.created_at.desc())
                )
            ).all()
        )
        if sub_ids
        else []
    )
    run_by_day: dict[date, SubscriptionRun] = {}
    for r in runs:
        run_by_day.setdefault(r.date, r)

    days_out: list[dict[str, Any]] = []
    for i in range(days_count):
        d = first_day + timedelta(days=i)
        run = run_by_day.get(d)
        lines, val, skip_reason = await _compute_day_basket(
            db, subs=subs, target_date=d, is_member=is_member, at=at
        )
        if run is not None:
            status = run.status
            charged = run.charged_paise
            value = run.basket_value_paise or val
            notes = run.notes
        elif skip_reason == "paused":
            status = "skipped_paused"
            charged = 0
            value = 0
            notes = "Paused / skipped"
        elif skip_reason:
            status = "skipped_no_items"
            charged = 0
            value = 0
            notes = None
        elif is_day_locked(d, cutoff_time_str=cutoff_str, at=at):
            status = "locked"
            charged = 0
            value = val
            notes = None
        else:
            status = "upcoming"
            charged = 0
            value = val
            notes = None

        days_out.append(
            {
                "date": d.isoformat(),
                "status": status,
                "basketValuePaise": value,
                "chargedPaise": charged,
                "lines": lines,
                "notes": notes,
            }
        )

    return {"month": month_str, "days": days_out}


async def get_subscription_statement(
    db: AsyncSession,
    *,
    customer_id: UUID,
    month_str: str,
) -> dict[str, Any]:
    year, month = map(int, month_str.split("-"))
    first_day = date(year, month, 1)
    next_month = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)

    subs = list(
        (
            await db.scalars(select(Subscription).where(Subscription.customer_id == customer_id))
        ).all()
    )
    sub_ids = [s.id for s in subs]
    runs = (
        list(
            (
                await db.scalars(
                    select(SubscriptionRun)
                    .where(
                        SubscriptionRun.subscription_id.in_(sub_ids),
                        SubscriptionRun.date >= first_day,
                        SubscriptionRun.date < next_month,
                    )
                    .order_by(SubscriptionRun.date.asc(), SubscriptionRun.created_at.desc())
                )
            ).all()
        )
        if sub_ids
        else []
    )
    by_day: dict[date, SubscriptionRun] = {}
    for r in runs:
        by_day.setdefault(r.date, r)

    rows = [
        {
            "date": d.isoformat(),
            "orderCode": r.order_code,
            "status": r.status,
            "basketValuePaise": r.basket_value_paise,
            "chargedPaise": r.charged_paise,
            "notes": r.notes,
        }
        for d, r in sorted(by_day.items())
    ]
    return {
        "month": month_str,
        "totalChargedPaise": sum(r["chargedPaise"] for r in rows),
        "days": rows,
    }


def render_statement_pdf(statement: dict[str, Any], *, customer_name: str) -> bytes:
    """Render a clean Morning Basket monthly statement PDF using ReportLab."""
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    y = 800
    c.setFont("Helvetica-Bold", 15)
    c.drawString(48, y, f"HyperMart Morning Basket Statement - {statement['month']}")
    y -= 22
    c.setFont("Helvetica", 10)
    total_charged_rs = round(statement["totalChargedPaise"] / 100)
    c.drawString(48, y, f"Customer: {customer_name} | Total charged: Rs.{total_charged_rs}")
    y -= 24
    c.setFont("Helvetica-Bold", 9)
    c.drawString(48, y, "Date")
    c.drawString(130, y, "Order")
    c.drawString(240, y, "Status")
    c.drawString(370, y, "Charged (Rs.)")
    y -= 14
    c.setFont("Helvetica", 9)
    for row in statement["days"]:
        if y < 60:
            c.showPage()
            y = 800
        c.drawString(48, y, row["date"])
        c.drawString(130, y, row["orderCode"] or "-")
        c.drawString(240, y, row["status"])
        c.drawString(370, y, f"{round(row['chargedPaise'] / 100)}")
        y -= 14
    c.save()
    return buf.getvalue()


async def run_subscription_cutoff_in_session(
    db: AsyncSession,
    redis: Redis,
    *,
    target_date: date | None = None,
    at: datetime | None = None,
) -> dict[str, int]:
    """Build tomorrow's Morning Basket orders at cutoffTime IST (idempotent)."""
    now = at or datetime.now(UTC)
    d = target_date or (today_ist(now) + timedelta(days=1))

    subs = list(
        (
            await db.scalars(
                select(Subscription)
                .where(Subscription.status == "active")
                .order_by(Subscription.created_at.asc())
                .with_for_update()
            )
        ).all()
    )
    grouped: dict[tuple[UUID, UUID], list[Subscription]] = {}
    for s in subs:
        grouped.setdefault((s.customer_id, s.address_id), []).append(s)

    counts = {"built": 0, "skipped_paused": 0, "skipped_low_balance": 0, "skipped_no_items": 0}

    for (customer_id, address_id), group_subs in grouped.items():
        primary = group_subs[0]
        existing_run = await db.scalar(
            select(SubscriptionRun).where(
                SubscriptionRun.subscription_id == primary.id,
                SubscriptionRun.date == d,
            )
        )
        if existing_run is not None:
            continue

        customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
        addr = await db.scalar(select(CustomerAddress).where(CustomerAddress.id == address_id))
        if customer is None or addr is None or customer.blocked:
            continue

        try:
            _, wh, _ = await require_serviceable(db, addr.pincode)
        except AppError:
            db.add(
                SubscriptionRun(
                    subscription_id=primary.id,
                    date=d,
                    status="skipped_paused",
                    notes="Address no longer serviceable",
                )
            )
            await enqueue_event(
                db,
                event_type="subscription.skipped",
                recipient_type="customer",
                recipient_id=notification_target_for_customer(customer),
                entity_code=primary.subscription_code,
                link="/account/subscriptions",
                data={"date": d.isoformat(), "reason": "Address unserviceable"},
                channels=("in_app", "email"),
                dedupe_key=f"sub.skip.pin:{primary.subscription_code}:{d.isoformat()}",
                at=now,
            )
            counts["skipped_paused"] += 1
            continue

        warehouse_code = wh.code if wh else "wh-cbe-01"
        lines, basket_value, skip_reason = await _compute_day_basket(
            db, subs=group_subs, target_date=d, is_member=customer.is_member, at=now
        )
        if skip_reason == "paused":
            db.add(
                SubscriptionRun(
                    subscription_id=primary.id,
                    date=d,
                    status="skipped_paused",
                    notes="Paused or day skipped",
                )
            )
            counts["skipped_paused"] += 1
            continue
        if skip_reason or not lines:
            db.add(
                SubscriptionRun(
                    subscription_id=primary.id,
                    date=d,
                    status="skipped_no_items",
                    notes="No scheduled items",
                )
            )
            counts["skipped_no_items"] += 1
            continue

        bal = await get_wallet_balance_paise(db, customer_id)
        if bal < basket_value:
            db.add(
                SubscriptionRun(
                    subscription_id=primary.id,
                    date=d,
                    status="skipped_low_balance",
                    basket_value_paise=basket_value,
                    notes=(
                        f"Wallet has Rs.{round(bal / 100)}, "
                        f"basket needs Rs.{round(basket_value / 100)}"
                    ),
                )
            )
            await enqueue_event(
                db,
                event_type="subscription.low_balance_skip",
                recipient_type="customer",
                recipient_id=notification_target_for_customer(customer),
                entity_code=primary.subscription_code,
                link="/account/subscriptions",
                data={
                    "date": d.isoformat(),
                    "walletRupees": round(bal / 100),
                    "basketRupees": round(basket_value / 100),
                    "message": (
                        f"Tomorrow's Morning Basket was skipped – your wallet has "
                        f"₹{round(bal / 100)}, basket needs ₹{round(basket_value / 100)}. "
                        "Top up to restart."
                    ),
                },
                channels=("in_app", "email"),
                dedupe_key=f"sub.lowbal:{primary.subscription_code}:{d.isoformat()}",
                at=now,
            )
            counts["skipped_low_balance"] += 1
            continue

        order_code = await next_order_code(db, target_date=d)
        reserve_lines = [(UUID(ln["skuId"]), int(ln["qty"])) for ln in lines]
        await reserve_stock(
            db,
            warehouse_code=warehouse_code,
            order_code=order_code,
            lines=reserve_lines,
            ttl_seconds=18 * 3600,
        )

        # Book morning slot capacity
        slot_row = await db.scalar(
            select(DeliverySlot).where(DeliverySlot.slot_code == MORNING_SLOT_CODE)
        )
        if slot_row is not None:
            booking = await db.scalar(
                select(SlotBooking)
                .where(
                    SlotBooking.warehouse_code == warehouse_code,
                    SlotBooking.slot_date == d,
                    SlotBooking.slot_code == MORNING_SLOT_CODE,
                )
                .with_for_update()
            )
            if booking is None:
                db.add(
                    SlotBooking(
                        warehouse_code=warehouse_code,
                        slot_date=d,
                        slot_code=MORNING_SLOT_CODE,
                        booked_count=1,
                    )
                )
            else:
                booking.booked_count += 1

        order = Order(
            order_code=order_code,
            source="subscription",
            customer_id=customer_id,
            customer_name=customer.full_name,
            customer_phone=customer.phone_e164,
            address_snapshot={
                "addressCode": addr.address_code,
                "label": addr.label,
                "recipientName": addr.recipient_name,
                "phone": addr.phone_e164,
                "line1": addr.line1,
                "line2": addr.line2,
                "landmark": addr.landmark,
                "area": addr.area,
                "city": addr.city,
                "state": addr.state,
                "pincode": addr.pincode,
            },
            city_code="cbe",
            warehouse_code=warehouse_code,
            slot_date=d,
            slot_code=MORNING_SLOT_CODE,
            status="confirmed",
            payment_method="wallet",
            payment_status="pending",
            items_total_paise=basket_value,
            discount_paise=0,
            delivery_fee_paise=0,
            cold_chain_fee_paise=0,
            heavy_fee_paise=0,
            cod_fee_paise=0,
            gst_included_paise=0,
            payable_paise=basket_value,
            final_payable_paise=basket_value,
            notes=[f"subscription:{primary.subscription_code}"],
        )
        db.add(order)
        await db.flush()

        sku_ids = [UUID(ln["skuId"]) for ln in lines]
        bin_rows = (
            await db.execute(
                select(StockLevel.sku_id, Bin.bin_code)
                .outerjoin(Bin, Bin.id == StockLevel.bin_id)
                .where(
                    StockLevel.sku_id.in_(sku_ids),
                    StockLevel.warehouse_code == warehouse_code,
                )
            )
        ).all()
        bin_by_sku = {sid: (bcode or "UNASSIGNED") for sid, bcode in bin_rows}

        for idx, ln in enumerate(lines, start=1):
            sid = UUID(ln["skuId"])
            db.add(
                OrderItem(
                    source="subscription",
                    order_id=order.id,
                    line_code=f"{order_code}-L{idx:02d}",
                    sku_id=sid,
                    department=ln["department"],
                    name=ln["name"],
                    bin_code=bin_by_sku.get(sid, "UNASSIGNED"),
                    return_policy_code=ln["returnPolicyCode"],
                    qty_ordered=int(ln["qty"]),
                    unit_price_paise=int(ln["unitPricePaise"]),
                    line_total_paise=int(ln["lineTotalPaise"]),
                )
            )
        db.add(
            OrderStatusHistory(
                source="subscription",
                order_id=order.id,
                from_status="",
                to_status="confirmed",
                actor_id="system",
                actor_role="system",
                note=f"Morning Basket cutoff {primary.subscription_code}",
                at=now,
            )
        )
        db.add(
            SubscriptionRun(
                subscription_id=primary.id,
                date=d,
                order_code=order_code,
                status="built",
                basket_value_paise=basket_value,
                charged_paise=0,
            )
        )
        counts["built"] += 1

    await db.flush()
    return counts


async def run_low_balance_alerts_in_session(
    db: AsyncSession,
    redis: Redis,
    *,
    at: datetime | None = None,
) -> int:
    now = at or datetime.now(UTC)
    d = today_ist(now) + timedelta(days=1)
    subs = list(
        (await db.scalars(select(Subscription).where(Subscription.status == "active"))).all()
    )
    by_cust: dict[UUID, list[Subscription]] = {}
    for s in subs:
        by_cust.setdefault(s.customer_id, []).append(s)

    sent = 0
    for cid, c_subs in by_cust.items():
        cust = await db.scalar(select(Customer).where(Customer.id == cid))
        if cust is None or cust.blocked:
            continue
        lines, val, skip = await _compute_day_basket(
            db, subs=c_subs, target_date=d, is_member=cust.is_member, at=now
        )
        if skip or not lines:
            continue
        bal = await get_wallet_balance_paise(db, cid)
        if bal < val:
            await enqueue_event(
                db,
                event_type="subscription.low_balance_alert",
                recipient_type="customer",
                recipient_id=notification_target_for_customer(cust),
                entity_code=c_subs[0].subscription_code,
                link="/account/subscriptions",
                data={
                    "date": d.isoformat(),
                    "walletRupees": round(bal / 100),
                    "basketRupees": round(val / 100),
                    "message": (
                        f"Your Morning Basket wallet has ₹{round(bal / 100)} "
                        f"(tomorrow's basket is ₹{round(val / 100)}). Top up before 10 PM."
                    ),
                },
                channels=("in_app", "email"),
                dedupe_key=f"sub.alert:{cid}:{d.isoformat()}",
                at=now,
            )
            sent += 1
    await db.flush()
    return sent


async def on_subscription_order_delivered(
    db: AsyncSession,
    *,
    order: Order,
    at: datetime | None = None,
) -> int:
    """Debit customer wallet only for actually delivered lines on a Morning Basket order."""
    if order.source != "subscription" and order.payment_method != "wallet":
        return 0
    now = at or datetime.now(UTC)

    # Idempotency: check if WalletLedger already has a debit for this order
    existing_debit = await db.scalar(
        select(WalletLedger).where(
            WalletLedger.customer_id == order.customer_id,
            WalletLedger.reference_code == order.order_code,
            WalletLedger.delta_paise < 0,
        )
    )
    if existing_debit is not None:
        return abs(existing_debit.delta_paise)

    items = list((await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all())
    charged_paise = 0
    ordered_total = 0
    for oi in items:
        ordered_total += oi.line_total_paise
        if oi.item_status == "short":
            deliv_qty = max(0, oi.picked_qty)
        else:
            deliv_qty = oi.picked_qty if oi.picked_qty > 0 else oi.qty_ordered
        charged_paise += oi.unit_price_paise * deliv_qty

    order.final_payable_paise = charged_paise
    order.payment_status = "successful"

    if charged_paise > 0:
        db.add(
            WalletLedger(
                source="subscription",
                customer_id=order.customer_id,
                delta_paise=-charged_paise,
                reason=f"Morning Basket delivered ({order.order_code})",
                reference_code=order.order_code,
            )
        )

    built_run = await db.scalar(
        select(SubscriptionRun).where(
            SubscriptionRun.order_code == order.order_code,
            SubscriptionRun.status == "built",
        )
    )
    if built_run is not None:
        status = (
            "delivered"
            if charged_paise >= ordered_total
            else ("partially_delivered" if charged_paise > 0 else "failed")
        )
        existing_done = await db.scalar(
            select(SubscriptionRun).where(
                SubscriptionRun.subscription_id == built_run.subscription_id,
                SubscriptionRun.date == built_run.date,
                SubscriptionRun.status == status,
            )
        )
        if existing_done is None:
            db.add(
                SubscriptionRun(
                    subscription_id=built_run.subscription_id,
                    date=built_run.date,
                    order_code=order.order_code,
                    status=status,
                    basket_value_paise=built_run.basket_value_paise,
                    charged_paise=charged_paise,
                    notes=f"Delivered at {now.isoformat()}",
                )
            )
    await db.flush()
    return charged_paise


async def on_subscription_order_failed(
    db: AsyncSession,
    redis: Redis,
    *,
    order: Order,
    reason: str,
    at: datetime | None = None,
) -> None:
    """Handle failed Morning Basket drop: no charge, release/restock, optional smart pause."""
    if order.source != "subscription" and order.payment_method != "wallet":
        return
    now = at or datetime.now(UTC)
    order.payment_status = "failed"
    await release_reservation(db, order_code=order.order_code)
    items = list((await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all())
    for oi in items:
        if oi.picked_qty > 0:
            await restock_return(
                db,
                sku_id=oi.sku_id,
                warehouse_code=order.warehouse_code,
                qty=oi.picked_qty,
                return_code=order.order_code,
                actor_id="system",
            )

    built_run = await db.scalar(
        select(SubscriptionRun).where(
            SubscriptionRun.order_code == order.order_code,
            SubscriptionRun.status == "built",
        )
    )
    if built_run is not None:
        existing_fail = await db.scalar(
            select(SubscriptionRun).where(
                SubscriptionRun.subscription_id == built_run.subscription_id,
                SubscriptionRun.date == built_run.date,
                SubscriptionRun.status == "failed",
            )
        )
        if existing_fail is None:
            db.add(
                SubscriptionRun(
                    subscription_id=built_run.subscription_id,
                    date=built_run.date,
                    order_code=order.order_code,
                    status="failed",
                    basket_value_paise=built_run.basket_value_paise,
                    charged_paise=0,
                    notes=reason,
                )
            )
        if reason == "door_locked":
            eff = await get_effective_settings(db, redis)
            if eff.get("subscription.smartPauseEnabled", True):
                cust = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
                if cust is not None:
                    tomorrow = today_ist(now) + timedelta(days=1)
                    await enqueue_event(
                        db,
                        event_type="subscription.smart_pause_prompt",
                        recipient_type="customer",
                        recipient_id=notification_target_for_customer(cust),
                        entity_code=order.order_code,
                        link=f"/account/subscriptions?smartPause={tomorrow.isoformat()}",
                        data={
                            "date": tomorrow.isoformat(),
                            "message": (
                                "We couldn't deliver today (door locked). Pause tomorrow too?"
                            ),
                        },
                        channels=("in_app",),
                        dedupe_key=f"sub.smartpause:{order.order_code}",
                        at=now,
                    )
    await db.flush()


async def get_morning_run_for_rider(db: AsyncSession, *, partner_id: str) -> list[dict[str, Any]]:
    from app.models.delivery import DeliveryAssignment

    rows = (
        await db.execute(
            select(DeliveryAssignment, Order)
            .join(Order, Order.id == DeliveryAssignment.order_id)
            .where(
                DeliveryAssignment.partner_id == partner_id,
                Order.slot_code == MORNING_SLOT_CODE,
                DeliveryAssignment.status.in_(("assigned", "accepted", "in_progress")),
            )
            .order_by(Order.created_at.asc())
        )
    ).all()
    out: list[dict[str, Any]] = []
    for asg, ord_row in rows:
        snap = ord_row.address_snapshot or {}
        out.append(
            {
                "assignmentCode": asg.assignment_code,
                "orderCode": ord_row.order_code,
                "status": asg.status,
                "area": snap.get("area") or "Coimbatore",
                "line1": snap.get("line1") or "",
                "pincode": snap.get("pincode") or "",
                "customerName": ord_row.customer_name,
                "slotDate": ord_row.slot_date.isoformat(),
                "dropPhotoRequired": True,
                "otpRequired": False,
            }
        )
    return out


async def admin_subscriptions_overview(db: AsyncSession, redis: Redis) -> dict[str, Any]:
    active_count = await db.scalar(
        select(func.count()).select_from(Subscription).where(Subscription.status == "active")
    )
    tomorrow = today_ist() + timedelta(days=1)
    runs = list(
        (await db.scalars(select(SubscriptionRun).where(SubscriptionRun.date == tomorrow))).all()
    )
    eff = await get_effective_settings(db, redis)
    cap = int(eff.get("subscription.slotCapacity", 200))
    built_runs = [r for r in runs if r.status == "built"]
    skipped_by_reason: dict[str, int] = {}
    for r in runs:
        if r.status.startswith("skipped"):
            skipped_by_reason[r.status] = skipped_by_reason.get(r.status, 0) + 1
    return {
        "activeCount": int(active_count or 0),
        "tomorrowDate": tomorrow.isoformat(),
        "tomorrowBasketsCount": len(built_runs),
        "tomorrowBasketsValuePaise": sum(r.basket_value_paise for r in built_runs),
        "skippedByReason": skipped_by_reason,
        "failuresCount": sum(1 for r in runs if r.status == "failed"),
        "slotCapacity": cap,
        "slotUsed": len(built_runs),
    }


async def admin_list_subscriptions(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(Subscription, Customer)
            .join(Customer, Customer.id == Subscription.customer_id)
            .order_by(Subscription.created_at.desc())
            .limit(100)
        )
    ).all()
    return [
        {
            "subscriptionCode": s.subscription_code,
            "customerCode": c.customer_code,
            "customerName": c.full_name,
            "status": s.status,
            "createdAt": s.created_at.isoformat(),
        }
        for s, c in rows
    ]
