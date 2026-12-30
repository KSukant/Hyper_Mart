from __future__ import annotations

import hashlib
import json
import logging
from datetime import UTC, date, datetime, timedelta, timezone
from typing import Any, Literal
from uuid import UUID

from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code, next_order_code
from app.integrations.razorpay import RazorpayGateway, verify_checkout_signature
from app.models.catalogue import Offer, Product, Sku
from app.models.checkout_v2 import CheckoutEvent, CheckoutSession
from app.models.identity import Customer, CustomerAddress
from app.models.inventory import StockLevel, StockReservation
from app.models.orders import Order, OrderItem, OrderStatusHistory
from app.models.payments import Payment, WebhookEvent
from app.models.shopping import Cart, CartItem
from app.models.wallet import WalletLedger
from app.schemas.common import StrictRequestModel
from app.services.compat_service import (
    assert_compat_ack,
    cart_acked_skus,
    checkout_compat,
    order_item_stamp,
    primary_device,
    set_session_acks,
)
from app.services.inventory_service import release_reservation, reserve_stock
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.payment_service import (
    apply_webhook_event,
    mark_payment_successful,
    start_online_payment,
    verify_browser_payment,
)
from app.services.pricing_engine import apply_discount_pct, quote_cart
from app.services.realtime_bus import publish_realtime_event
from app.services.refund_service import create_refund
from app.services.returns_policy_service import (
    assert_checkout_ack,
    checkout_return_rules,
    set_checkout_ack,
    stamp_for,
)
from app.services.serviceability import (
    check_pincode_serviceability,
    require_serviceable,
    reserve_slot_capacity,
)
from app.services.substitution_service import normalize_pref

logger = logging.getLogger("hypermart.checkout_v2")
_IST = timezone(timedelta(hours=5, minutes=30))

HOLD_TTL_SECONDS = 900  # 15 minutes
HOLD_EXTEND_SECONDS = 600  # 10 minutes once


class SessionItemIn(StrictRequestModel):
    skuCode: str = Field(..., min_length=1, max_length=64)
    qty: int = Field(default=1, ge=1, le=50)
    weightGrams: int | None = Field(default=None, ge=250, le=50000)
    grade: str = Field(default="A", min_length=1, max_length=4)
    ripeness: str | None = Field(default=None, max_length=32)
    substitution: str | None = Field(default=None, max_length=32)
    variantLabel: str | None = Field(default=None, max_length=120)


class CreateCheckoutSessionIn(StrictRequestModel):
    source: Literal["buy_now", "cart"] = "cart"
    items: list[SessionItemIn] = Field(default_factory=list, max_length=50)
    addressId: UUID | None = None
    slotDate: date | None = None
    slotCode: str | None = Field(default=None, max_length=32)
    paymentMethod: Literal["upi", "card", "netbanking", "wallet", "cod", "bank_transfer"] | None = (
        None
    )
    paymentSubmethod: str | None = Field(default=None, max_length=32)


class PatchCheckoutSessionIn(StrictRequestModel):
    items: list[SessionItemIn] | None = None
    addressId: UUID | None = None
    slotDate: date | None = None
    slotCode: str | None = Field(default=None, max_length=32)
    paymentMethod: Literal["upi", "card", "netbanking", "wallet", "cod", "bank_transfer"] | None = (
        None
    )
    paymentSubmethod: str | None = Field(default=None, max_length=32)
    offerCode: str | None = Field(default=None, max_length=32)
    useCredits: bool | None = None
    creditsAppliedPaise: int | None = Field(default=None, ge=0)
    exchangeQuoteCode: str | None = None
    giftWrap: bool | None = None
    giftName: str | None = Field(default=None, max_length=120)
    giftMessage: str | None = Field(default=None, max_length=300)
    giftHidePrice: bool | None = None
    installationSlot: str | None = Field(default=None, max_length=64)
    substitutionPref: (
        Literal["substitute_similar", "call_me", "cancel_item", "remove_refund", "best_match"]
        | None
    ) = None
    substitutionPrefs: dict[str, Literal["remove_refund", "best_match", "call_me"]] | None = None
    returnRulesAck: bool | None = None
    compatAck: dict[str, bool] | None = None
    notes: str | None = Field(default=None, max_length=500)
    extendHold: bool = False
    rehold: bool = False


class PaySessionIn(StrictRequestModel):
    expectedQuoteVersion: int = Field(..., ge=1)
    paymentMethod: Literal["upi", "card", "netbanking", "wallet", "cod", "bank_transfer"] | None = (
        None
    )
    paymentSubmethod: str | None = Field(default=None, max_length=32)
    codOtp: str | None = Field(default=None, max_length=12)


class VerifySessionPaymentIn(StrictRequestModel):
    gatewayOrderId: str = Field(..., min_length=4, max_length=120)
    gatewayPaymentId: str = Field(..., min_length=4, max_length=120)
    signature: str = Field(..., min_length=8, max_length=256)


async def record_checkout_event(
    db: AsyncSession,
    *,
    session_id: UUID,
    event: str,
    meta: dict[str, Any] | None = None,
    at: datetime | None = None,
) -> None:
    db.add(
        CheckoutEvent(
            session_id=session_id,
            event=event,
            meta_json=meta or {},
            at=at or datetime.now(UTC),
        )
    )


async def _wallet_balance_paise(db: AsyncSession, customer_id: UUID) -> int:
    bal = await db.scalar(
        select(func.coalesce(func.sum(WalletLedger.delta_paise), 0)).where(
            WalletLedger.customer_id == customer_id
        )
    )
    return max(0, int(bal or 0))


async def _resolve_items_snapshot(
    db: AsyncSession,
    *,
    source: str,
    customer_id: UUID,
    items_in: list[SessionItemIn],
) -> list[dict[str, Any]]:
    raw_lines: list[dict[str, Any]] = []
    if source == "buy_now":
        if not items_in:
            raise AppError(
                "VALIDATION_ERROR", "Buy Now requires at least one item", http_status=422
            )
        for item in items_in:
            raw_lines.append(
                {
                    "skuCode": item.skuCode,
                    "qty": item.qty,
                    "weightGrams": item.weightGrams,
                    "grade": item.grade,
                    "ripeness": item.ripeness,
                    "substitution": item.substitution,
                    "variantLabel": item.variantLabel,
                }
            )
    else:
        cart = await db.scalar(select(Cart).where(Cart.customer_id == customer_id))
        cart_items = (
            list(
                (await db.execute(select(CartItem).where(CartItem.cart_id == cart.id)))
                .scalars()
                .all()
            )
            if cart is not None
            else []
        )
        if cart_items:
            sku_map = {
                s.id: s
                for s in (
                    await db.scalars(
                        select(Sku).where(Sku.id.in_([ci.sku_id for ci in cart_items]))
                    )
                ).all()
            }
            for ci in cart_items:
                sku = sku_map.get(ci.sku_id)
                if sku is not None:
                    raw_lines.append(
                        {
                            "skuCode": sku.sku_code,
                            "qty": ci.qty,
                            "weightGrams": ci.weight_grams,
                            "grade": ci.grade or "A",
                            "ripeness": ci.ripeness,
                            "substitution": ci.substitution
                            or (cart.substitution_default if cart else None),
                            "options": ci.options_json or {},
                            "variantLabel": sku.sku_name,
                        }
                    )
        elif items_in:
            for item in items_in:
                raw_lines.append(
                    {
                        "skuCode": item.skuCode,
                        "qty": item.qty,
                        "weightGrams": item.weightGrams,
                        "grade": item.grade,
                        "ripeness": item.ripeness,
                        "substitution": item.substitution,
                        "variantLabel": item.variantLabel,
                    }
                )
        else:
            raise AppError("EMPTY_CART", "Your cart is empty", http_status=422)

    sku_codes = [line["skuCode"] for line in raw_lines]
    skus = list((await db.scalars(select(Sku).where(Sku.sku_code.in_(sku_codes)))).all())
    by_code = {s.sku_code: s for s in skus}
    prod_ids = [s.product_id for s in skus]
    prods = {
        p.id: p for p in (await db.scalars(select(Product).where(Product.id.in_(prod_ids)))).all()
    }

    snapshot: list[dict[str, Any]] = []
    for line in raw_lines:
        sku = by_code.get(line["skuCode"])
        if sku is None or not sku.active:
            raise AppError("NOT_FOUND", f"SKU {line['skuCode']} not found", http_status=404)
        prod = prods.get(sku.product_id)
        if prod is None or prod.status != "active":
            raise AppError(
                "NOT_FOUND", f"Product for {line['skuCode']} not available", http_status=404
            )
        snapshot.append(
            {
                "skuId": str(sku.id),
                "skuCode": sku.sku_code,
                "productId": str(prod.id),
                "productCode": prod.product_code,
                "slug": prod.slug,
                "name": prod.name,
                "department": prod.department,
                "soldByWeight": bool(sku.sold_by_weight),
                "qty": int(line["qty"]),
                "weightGrams": int(line["weightGrams"]) if line["weightGrams"] else None,
                "grade": line.get("grade") or "A",
                "ripeness": line.get("ripeness"),
                "substitutionPref": line.get("substitution"),
                "options": line.get("options") or {},
                "variantLabel": line.get("variantLabel") or sku.sku_name,
                "handling": list(prod.handling or []),
                "attrs": dict(prod.attrs_json or {}),
            }
        )
    return snapshot


async def evaluate_best_offers(
    db: AsyncSession,
    *,
    quote_lines: list[dict[str, Any]],
    city_code: str,
    is_member: bool,
    selected_code: str | None,
    manual_choice: bool,
    at: datetime | None = None,
) -> tuple[str | None, int, int, dict[str, Any] | None, list[dict[str, Any]]]:
    """Evaluate all active Offer rows from the offers table, auto-picking max saving."""
    now = at or datetime.now(UTC)
    offers = list(
        (
            await db.scalars(
                select(Offer)
                .where(
                    Offer.active.is_(True),
                    Offer.starts_at <= now,
                    Offer.ends_at > now,
                )
                .order_by(Offer.offer_code)
            )
        ).all()
    )

    lines_by_prod: dict[str, list[dict[str, Any]]] = {}
    for ln in quote_lines:
        lines_by_prod.setdefault(str(ln["productCode"]), []).append(ln)

    evaluated: list[dict[str, Any]] = []
    for off in offers:
        if off.city_codes and city_code not in off.city_codes:
            continue
        code = off.offer_code
        matching = lines_by_prod.get(off.product_code, [])
        stock_ok = off.stock_limit is None or off.claimed_count < off.stock_limit

        saving_paise = 0
        if matching and stock_ok:
            for ln in matching:
                base_unit = int(ln["unitPricePaise"])
                disc_unit = apply_discount_pct(base_unit, off.discount_pct)
                if is_member and off.member_extra_pct > 0:
                    disc_unit = apply_discount_pct(disc_unit, off.member_extra_pct)
                unit_save = max(0, base_unit - disc_unit)
                if ln.get("soldByWeight") and ln.get("weightGrams"):
                    saving_paise += round(unit_save * (int(ln["weightGrams"]) / 1000.0))
                else:
                    saving_paise += unit_save * int(ln["qty"])

        eligible = bool(matching) and stock_ok and saving_paise > 0
        reason: str | None = None
        if not stock_ok:
            reason = "Offer limit reached"
        elif not matching:
            reason = f"Applies to product {off.product_code}"
        elif saving_paise <= 0:
            reason = "No additional discount on this item"

        evaluated.append(
            {
                "code": code,
                "title": off.label,
                "description": f"{off.discount_pct}% off"
                + (f" (+{off.member_extra_pct}% member)" if off.member_extra_pct > 0 else ""),
                "eligible": eligible,
                "savingPaise": saving_paise if eligible else 0,
                "potentialSavingPaise": saving_paise,
                "reason": reason,
            }
        )

    eligible_sorted = sorted(
        [o for o in evaluated if o["eligible"] and o["savingPaise"] > 0],
        key=lambda o: (-int(o["savingPaise"]), o["code"]),
    )
    best_offer = eligible_sorted[0] if eligible_sorted else None
    best_saving = int(best_offer["savingPaise"]) if best_offer else 0

    applied_code: str | None = None
    applied_saving = 0
    if manual_choice:
        if selected_code:
            match = next(
                (
                    o
                    for o in evaluated
                    if o["code"].lower() == selected_code.lower() and o["eligible"]
                ),
                None,
            )
            if match is not None:
                applied_code = str(match["code"])
                applied_saving = int(match["savingPaise"])
    else:
        if best_offer is not None:
            applied_code = str(best_offer["code"])
            applied_saving = best_saving

    return applied_code, applied_saving, best_saving, best_offer, evaluated


def _diff_quotes(prev_quote: dict[str, Any] | None, new_quote: dict[str, Any]) -> list[str]:
    if not prev_quote or "summary" not in prev_quote:
        return []
    ps = prev_quote["summary"]
    ns = new_quote["summary"]
    changes: list[str] = []

    if ps.get("deliveryFeePaise", 0) > 0 and ns.get("deliveryFeePaise", 0) == 0:
        changes.append("Delivery fee removed – you crossed the free-delivery threshold")
    elif ps.get("deliveryFeePaise", 0) == 0 and ns.get("deliveryFeePaise", 0) > 0:
        changes.append(f"Delivery fee ₹{ns['deliveryFeePaise'] // 100} applied")

    if ps.get("codFeePaise", 0) != ns.get("codFeePaise", 0):
        if ns.get("codFeePaise", 0) > 0:
            changes.append(f"COD fee ₹{ns['codFeePaise'] // 100} added")
        else:
            changes.append(f"COD fee ₹{ps['codFeePaise'] // 100} removed for online payment")

    if ps.get("offerDiscountPaise", 0) != ns.get("offerDiscountPaise", 0):
        if ns.get("offerDiscountPaise", 0) > 0:
            code_txt = new_quote.get("appliedOfferCode")
            changes.append(f"Offer {code_txt} applied (–₹{ns['offerDiscountPaise'] // 100})")
        else:
            changes.append("Promo offer removed")

    if ps.get("creditsAppliedPaise", 0) != ns.get("creditsAppliedPaise", 0):
        if ns.get("creditsAppliedPaise", 0) > 0:
            changes.append(f"Wallet credits –₹{ns['creditsAppliedPaise'] // 100} applied")
        else:
            changes.append("Wallet credits removed")

    prev_lines = {ln["skuCode"]: ln for ln in prev_quote.get("lines", [])}
    for ln in new_quote.get("lines", []):
        old = prev_lines.get(ln["skuCode"])
        if old and old.get("unitFinalPricePaise") != ln.get("unitFinalPricePaise"):
            old_rs = old["unitFinalPricePaise"] // 100
            new_rs = ln["unitFinalPricePaise"] // 100
            changes.append(f"{ln['name']} price updated ₹{old_rs} → ₹{new_rs}")

    if not changes and ps.get("totalPaise") != ns.get("totalPaise"):
        old_tot = ps.get("totalPaise", 0) // 100
        new_tot = ns.get("totalPaise", 0) // 100
        changes.append(f"Total updated from ₹{old_tot} to ₹{new_tot}")
    return changes


async def _build_session_quote(
    db: AsyncSession,
    redis: Redis,
    *,
    customer: Customer,
    items_snapshot: list[dict[str, Any]],
    address: CustomerAddress | None,
    payment_method: str | None,
    gift_wrap: bool,
    installation_slot: str | None,
    selected_offer_code: str | None,
    manual_offer_choice: bool,
    requested_credits_paise: int,
    exchange_credit_paise: int = 0,
    prev_quote: dict[str, Any] | None = None,
    at: datetime | None = None,
) -> tuple[dict[str, Any], str | None, int, list[str]]:
    if prev_quote and any(it.get("quotedUnitPricePaise") is not None for it in items_snapshot):
        locked = dict(prev_quote)
        locked["codEligible"] = False
        locked["codBlockedReason"] = "Cash on Delivery is not available for business quote orders"
        locked["bankTransferAllowed"] = True
        locked["bankTransferReason"] = None
        locked["changes"] = []
        return locked, None, 0, []

    q_lines = [
        {
            "skuCode": item["skuCode"],
            "qty": int(item["qty"]),
            "weightGrams": item.get("weightGrams"),
            "grade": item.get("grade") or "A",
        }
        for item in items_snapshot
    ]
    raw_quote = await quote_cart(
        db,
        redis,
        lines=q_lines,
        pincode=address.pincode if address else None,
        city_code="cbe",
        is_member=customer.is_member,
        cod=(payment_method == "cod"),
        gift_wrap=gift_wrap,
        installation=bool(installation_slot),
        customer_id=customer.id,
        distance_km=getattr(address, "distance_km", None) if address else None,
        at=at,
    )
    summary = dict(raw_quote["summary"])

    (
        applied_code,
        offer_discount,
        best_saving,
        best_offer,
        other_offers,
    ) = await evaluate_best_offers(
        db,
        quote_lines=raw_quote["lines"],
        city_code=str(raw_quote.get("cityCode", "cbe")),
        is_member=customer.is_member,
        selected_code=selected_offer_code,
        manual_choice=manual_offer_choice,
        at=at,
    )

    wallet_avail = await _wallet_balance_paise(db, customer.id)
    # quote_cart already applied the winning Offer discount into lineTotalPaise/totalPaise;
    # only adjust if the customer manually switched to a different offer saving.
    offer_delta = (best_saving - offer_discount) if manual_offer_choice else 0
    pre_credit_payable = max(0, int(summary["totalPaise"]) + offer_delta)
    exch_applied = min(max(0, exchange_credit_paise), pre_credit_payable)
    after_exch = max(0, pre_credit_payable - exch_applied)
    credits_applied = min(max(0, requested_credits_paise), wallet_avail, after_exch)
    final_total = max(0, after_exch - credits_applied)

    summary["offerDiscountPaise"] = offer_discount
    summary["exchangeCreditPaise"] = exch_applied
    summary["creditsAppliedPaise"] = credits_applied
    summary["walletAvailablePaise"] = wallet_avail
    summary["totalPaise"] = final_total

    cod_eligible = True
    cod_blocked_reason: str | None = None
    if address is not None:
        from app.models.locations import Pincode

        pin_row = await db.scalar(select(Pincode).where(Pincode.pincode == address.pincode))
        if pin_row is not None:
            cod_eligible = bool(pin_row.cod_eligible)
            cod_blocked_reason = pin_row.cod_blocked_reason

    from app.services.bank_transfer_service import check_bank_transfer_eligibility
    from app.services.shipment_service import plan_shipments_for_items

    bt_allowed, bt_reason = await check_bank_transfer_eligibility(
        db, redis, customer_id=customer.id, payable_paise=final_total
    )
    shipment_plan = await plan_shipments_for_items(db, items_snapshot=items_snapshot)
    full_quote: dict[str, Any] = {
        **raw_quote,
        "summary": summary,
        "appliedOfferCode": applied_code,
        "bestOffer": best_offer,
        "otherOffers": other_offers,
        "codEligible": cod_eligible,
        "codBlockedReason": cod_blocked_reason,
        "bankTransferAllowed": bt_allowed,
        "bankTransferReason": bt_reason,
        "shipmentPlan": shipment_plan,
    }
    changes = _diff_quotes(prev_quote, full_quote)
    for q_ln in raw_quote.get("lines", []):
        if q_ln.get("dealSplitNote"):
            changes.append(str(q_ln["dealSplitNote"]))
    full_quote["changes"] = changes
    return full_quote, applied_code, credits_applied, changes


def _check_express_eligibility(
    *,
    items_snapshot: list[dict[str, Any]],
    address: CustomerAddress | None,
    serviceable: bool,
    fastest_slot: dict[str, Any] | None,
    last_payment_method: str | None,
    cod_allowed: bool,
) -> tuple[bool, str | None]:
    if address is None or not serviceable:
        return False, "Add a serviceable delivery address"
    if fastest_slot is None:
        return False, "Pick a delivery slot"
    if not last_payment_method:
        return False, "Choose a payment method"
    if last_payment_method == "cod" and not cod_allowed:
        return False, "Choose an online payment method"
    for item in items_snapshot:
        if item.get("soldByWeight") and not item.get("weightGrams"):
            return False, f"Choose weight for {item.get('name', 'item')}"
        handling = item.get("handling") or []
        access = (address.access_json or {}) if address else {}
        if (
            ("heavy" in handling or "two_person" in handling)
            and access.get("floor") is None
            and access.get("floorNumber") is None
        ):
            return False, "Add floor/lift details for heavy items"
    return True, None


async def get_smart_defaults(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    items_snapshot: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    if customer is None:
        raise AppError("UNAUTHENTICATED", "Customer not found", http_status=401)

    addresses = list(
        (
            await db.scalars(
                select(CustomerAddress)
                .where(CustomerAddress.customer_id == customer_id)
                .order_by(CustomerAddress.is_default.desc(), CustomerAddress.created_at.desc())
            )
        ).all()
    )
    last_order = await db.scalar(
        select(Order)
        .where(Order.customer_id == customer_id, Order.status != "cancelled")
        .order_by(Order.created_at.desc())
        .limit(1)
    )

    default_addr = addresses[0] if addresses else None
    if last_order is not None and isinstance(last_order.address_snapshot, dict):
        snap_code = last_order.address_snapshot.get("addressCode")
        match_addr = next((a for a in addresses if a.address_code == snap_code), None)
        if match_addr is not None:
            default_addr = match_addr

    svc_data: dict[str, Any] | None = None
    fastest_slot: dict[str, Any] | None = None
    preferred_slot: dict[str, Any] | None = None
    cod_allowed = True
    if default_addr is not None:
        from app.models.shopping import Cart

        cart_row = await db.scalar(select(Cart).where(Cart.customer_id == customer_id))
        all_handling: list[str] = []
        for it in items_snapshot or []:
            all_handling.extend(it.get("handling") or [])
        svc_data = await check_pincode_serviceability(
            db,
            redis,
            pincode=default_addr.pincode,
            handling=all_handling,
            days=3,
        )
        cod_allowed = bool(svc_data.get("codAvailable", True))
        if svc_data.get("serviceable"):
            pref_code = cart_row.preferred_slot_code if cart_row else None
            pref_date = (
                cart_row.preferred_slot_date.isoformat()
                if cart_row and cart_row.preferred_slot_date
                else None
            )
            for day_obj in svc_data.get("slotsByDay", []):
                for sl in day_obj.get("slots", []):
                    if sl.get("available"):
                        cand = {
                            "date": day_obj["date"],
                            "slotCode": sl["slotCode"],
                            "label": sl["label"],
                            "from": sl["from"],
                            "to": sl["to"],
                        }
                        if fastest_slot is None:
                            fastest_slot = cand
                        if (
                            pref_code
                            and pref_date
                            and day_obj["date"] == pref_date
                            and sl["slotCode"] == pref_code
                        ):
                            preferred_slot = cand
                if fastest_slot is not None and (not pref_code or preferred_slot is not None):
                    break
            if preferred_slot is not None:
                fastest_slot = preferred_slot

    last_method: str | None = None
    if last_order is not None and last_order.payment_method:
        last_method = last_order.payment_method

    wallet_paise = await _wallet_balance_paise(db, customer_id)
    express_ok, block_reason = _check_express_eligibility(
        items_snapshot=items_snapshot or [],
        address=default_addr,
        serviceable=bool(svc_data and svc_data.get("serviceable")),
        fastest_slot=fastest_slot,
        last_payment_method=last_method,
        cod_allowed=cod_allowed,
    )

    return {
        "defaultAddress": (
            {
                "id": str(default_addr.id),
                "addressCode": default_addr.address_code,
                "label": default_addr.label,
                "recipientName": default_addr.recipient_name,
                "phone": default_addr.phone_e164,
                "line1": default_addr.line1,
                "area": default_addr.area,
                "city": default_addr.city,
                "pincode": default_addr.pincode,
                "floorNumber": (default_addr.access_json or {}).get("floor")
                or (default_addr.access_json or {}).get("floorNumber"),
                "hasLift": (default_addr.access_json or {}).get("lift")
                if "lift" in (default_addr.access_json or {})
                else (default_addr.access_json or {}).get("hasLift"),
                "serviceable": bool(svc_data and svc_data.get("serviceable")),
                "codAvailable": cod_allowed,
            }
            if default_addr
            else None
        ),
        "fastestSlot": fastest_slot,
        "preferredSlot": preferred_slot,
        "lastSlotCode": last_order.slot_code if last_order else None,
        "lastPaymentMethod": last_method,
        "availableCreditsPaise": wallet_paise,
        "expressEligible": express_ok,
        "expressBlockReason": block_reason,
    }


async def _with_returns(
    db: AsyncSession, sess: CheckoutSession, data: dict[str, Any]
) -> dict[str, Any]:
    data.update(await checkout_return_rules(db, sess))
    data.update(await checkout_compat(db, sess))
    return data


def _serialize_session(
    sess: CheckoutSession,
    *,
    address: CustomerAddress | None = None,
    stock_issues: list[dict[str, Any]] | None = None,
    changes: list[str] | None = None,
) -> dict[str, Any]:
    return {
        "sessionCode": sess.session_code,
        "source": sess.source,
        "status": sess.status,
        "orderCode": sess.order_code,
        "items": sess.items_json,
        "addressId": str(sess.address_id) if sess.address_id else None,
        "address": (
            {
                "id": str(address.id),
                "label": address.label,
                "recipientName": address.recipient_name,
                "phone": address.phone_e164,
                "line1": address.line1,
                "area": address.area,
                "city": address.city,
                "pincode": address.pincode,
                "floorNumber": (address.access_json or {}).get("floor")
                or (address.access_json or {}).get("floorNumber"),
                "hasLift": (address.access_json or {}).get("lift")
                if "lift" in (address.access_json or {})
                else (address.access_json or {}).get("hasLift"),
                "gateNote": (address.access_json or {}).get("gate")
                or (address.access_json or {}).get("gateNote"),
            }
            if address
            else None
        ),
        "slotDate": sess.slot_date.isoformat() if sess.slot_date else None,
        "slotCode": sess.slot_code,
        "paymentMethod": sess.payment_method,
        "paymentSubmethod": sess.payment_submethod,
        "appliedOfferCode": sess.applied_offer_code,
        "manualOfferChoice": sess.manual_offer_choice,
        "creditsAppliedPaise": sess.credits_applied_paise,
        "giftWrap": sess.gift_wrap,
        "giftName": sess.gift_name,
        "giftMessage": sess.gift_message,
        "giftHidePrice": sess.gift_hide_price,
        "installationSlot": sess.installation_slot,
        "substitutionPref": sess.substitution_pref,
        "substitutionPrefs": {
            str(it.get("skuCode")): it.get("substitutionPref")
            for it in sess.items_json
            if it.get("substitutionPref")
        },
        "notes": sess.notes,
        "quote": sess.quote_json,
        "quoteVersion": sess.quote_version,
        "changes": changes if changes is not None else sess.quote_json.get("changes", []),
        "holdExpiresAt": sess.hold_expires_at.isoformat() if sess.hold_expires_at else None,
        "holdExtended": sess.hold_extended,
        "stockIssues": stock_issues or [],
    }


async def _reserve_session_stock(
    db: AsyncSession,
    *,
    session_code: str,
    warehouse_code: str,
    items_snapshot: list[dict[str, Any]],
    ttl_seconds: int = HOLD_TTL_SECONDS,
) -> tuple[datetime | None, list[dict[str, Any]]]:
    lines: list[tuple[UUID, int]] = []
    for item in items_snapshot:
        qty = (
            int(item["weightGrams"])
            if item.get("soldByWeight") and item.get("weightGrams")
            else int(item["qty"])
        )
        lines.append((UUID(item["skuId"]), qty))

    try:
        async with db.begin_nested():
            await reserve_stock(
                db,
                order_code=session_code,
                warehouse_code=warehouse_code,
                lines=lines,
                ttl_seconds=ttl_seconds,
                actor_id="checkout_v2",
            )
        return datetime.now(UTC) + timedelta(seconds=ttl_seconds), []
    except AppError as exc:
        if exc.code != "OUT_OF_STOCK":
            raise
        issues: list[dict[str, Any]] = []
        for item in items_snapshot:
            st = await db.scalar(
                select(StockLevel).where(
                    StockLevel.sku_id == UUID(item["skuId"]),
                    StockLevel.warehouse_code == warehouse_code,
                )
            )
            avail = int(st.on_hand - st.reserved - st.picked - st.packed - st.damaged) if st else 0
            req = (
                int(item["weightGrams"])
                if item.get("soldByWeight") and item.get("weightGrams")
                else int(item["qty"])
            )
            if avail < req:
                issues.append(
                    {
                        "skuCode": item["skuCode"],
                        "name": item["name"],
                        "requested": req,
                        "available": max(0, avail),
                        "soldOut": avail <= 0,
                    }
                )
        return None, issues


async def create_checkout_session(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    payload: CreateCheckoutSessionIn,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    if customer is None or customer.blocked:
        raise AppError("UNAUTHENTICATED", "Customer account unavailable", http_status=401)

    items_snapshot = await _resolve_items_snapshot(
        db,
        source=payload.source,
        customer_id=customer_id,
        items_in=payload.items,
    )

    defaults = await get_smart_defaults(
        db, redis, customer_id=customer_id, items_snapshot=items_snapshot
    )
    address: CustomerAddress | None = None
    if payload.addressId:
        address = await db.scalar(
            select(CustomerAddress).where(
                CustomerAddress.id == payload.addressId,
                CustomerAddress.customer_id == customer_id,
            )
        )
        if address is None:
            raise AppError("NOT_FOUND", "Delivery address not found", http_status=404)
    elif defaults["defaultAddress"] is not None:
        address = await db.scalar(
            select(CustomerAddress).where(
                CustomerAddress.id == UUID(defaults["defaultAddress"]["id"])
            )
        )

    slot_date = payload.slotDate
    slot_code = payload.slotCode
    if (not slot_date or not slot_code) and defaults["fastestSlot"] is not None:
        slot_date = date.fromisoformat(defaults["fastestSlot"]["date"])
        slot_code = defaults["fastestSlot"]["slotCode"]

    payment_method = payload.paymentMethod or defaults["lastPaymentMethod"]
    quote_json, applied_offer, credits_applied, _ = await _build_session_quote(
        db,
        redis,
        customer=customer,
        items_snapshot=items_snapshot,
        address=address,
        payment_method=payment_method,
        gift_wrap=False,
        installation_slot=None,
        selected_offer_code=None,
        manual_offer_choice=False,
        requested_credits_paise=0,
        at=now,
    )

    session_code = await next_business_code(db, "CS", pad=6)
    hold_expires_at, stock_issues = await _reserve_session_stock(
        db,
        session_code=session_code,
        warehouse_code=str(quote_json.get("warehouseCode", "wh-cbe-01")),
        items_snapshot=items_snapshot,
    )

    sess = CheckoutSession(
        session_code=session_code,
        customer_id=customer_id,
        source=payload.source,
        items_json=items_snapshot,
        address_id=address.id if address else None,
        slot_date=slot_date,
        slot_code=slot_code,
        payment_method=payment_method,
        payment_submethod=payload.paymentSubmethod,
        applied_offer_code=applied_offer,
        manual_offer_choice=False,
        credits_applied_paise=credits_applied,
        quote_json=quote_json,
        quote_version=1,
        status="open",
        hold_expires_at=hold_expires_at,
        compat_ack_skus=await cart_acked_skus(db, customer_id) if payload.source == "cart" else [],
    )
    db.add(sess)
    await db.flush()
    await record_checkout_event(
        db,
        session_id=sess.id,
        event="session_created",
        meta={"source": payload.source, "itemCount": len(items_snapshot)},
        at=now,
    )
    return await _with_returns(
        db, sess, _serialize_session(sess, address=address, stock_issues=stock_issues)
    )


async def _load_owned_session(
    db: AsyncSession, *, customer_id: UUID, session_code: str, for_update: bool = False
) -> CheckoutSession:
    stmt = select(CheckoutSession).where(
        CheckoutSession.session_code == session_code,
        CheckoutSession.customer_id == customer_id,
    )
    if for_update:
        stmt = stmt.with_for_update()
    sess = await db.scalar(stmt)
    if sess is None:
        raise AppError("NOT_FOUND", "Checkout session not found", http_status=404)
    return sess


async def get_checkout_session(
    db: AsyncSession,
    *,
    customer_id: UUID,
    session_code: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    sess = await _load_owned_session(db, customer_id=customer_id, session_code=session_code)
    if sess.status == "open" and sess.hold_expires_at is not None and sess.hold_expires_at <= now:
        await release_reservation(db, order_code=sess.session_code, actor_id="system")
        sess.status = "expired"
        sess.hold_expires_at = None
        await db.flush()

    address = (
        await db.scalar(select(CustomerAddress).where(CustomerAddress.id == sess.address_id))
        if sess.address_id
        else None
    )
    return await _with_returns(db, sess, _serialize_session(sess, address=address))


async def patch_checkout_session(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    session_code: str,
    payload: PatchCheckoutSessionIn,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    sess = await _load_owned_session(
        db, customer_id=customer_id, session_code=session_code, for_update=True
    )
    if sess.status in ("paid", "converted"):
        raise AppError("CONFLICT", "Checkout session already completed", http_status=409)

    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    if customer is None:
        raise AppError("UNAUTHENTICATED", "Customer not found", http_status=401)

    stock_issues: list[dict[str, Any]] = []
    if payload.rehold and sess.status == "expired":
        hold_exp, stock_issues = await _reserve_session_stock(
            db,
            session_code=sess.session_code,
            warehouse_code=str(sess.quote_json.get("warehouseCode", "wh-cbe-01")),
            items_snapshot=sess.items_json,
        )
        if hold_exp is not None:
            sess.status = "open"
            sess.hold_expires_at = hold_exp
            await record_checkout_event(db, session_id=sess.id, event="resumed", at=now)

    if payload.extendHold:
        if sess.hold_extended:
            raise AppError("CONFLICT", "Hold can only be extended once", http_status=409)
        if sess.hold_expires_at is None or sess.hold_expires_at <= now:
            raise AppError("CONFLICT", "Hold has already expired; tap re-hold", http_status=409)
        new_exp = now + timedelta(seconds=HOLD_EXTEND_SECONDS)
        await db.execute(
            update(StockReservation)
            .where(
                StockReservation.order_code == sess.session_code,
                StockReservation.released_at.is_(None),
            )
            .values(expires_at=new_exp)
        )
        sess.hold_expires_at = new_exp
        sess.hold_extended = True

    if payload.items is not None:
        new_items = await _resolve_items_snapshot(
            db, source="buy_now", customer_id=customer_id, items_in=payload.items
        )
        await release_reservation(db, order_code=sess.session_code, actor_id="checkout_v2")
        sess.items_json = new_items
        hold_exp, stock_issues = await _reserve_session_stock(
            db,
            session_code=sess.session_code,
            warehouse_code=str(sess.quote_json.get("warehouseCode", "wh-cbe-01")),
            items_snapshot=new_items,
        )
        sess.hold_expires_at = hold_exp

    if payload.addressId is not None:
        addr = await db.scalar(
            select(CustomerAddress).where(
                CustomerAddress.id == payload.addressId,
                CustomerAddress.customer_id == customer_id,
            )
        )
        if addr is None:
            raise AppError("NOT_FOUND", "Delivery address not found", http_status=404)
        sess.address_id = addr.id
        await record_checkout_event(db, session_id=sess.id, event="address_set", at=now)

    if payload.slotDate is not None:
        sess.slot_date = payload.slotDate
    if payload.slotCode is not None:
        sess.slot_code = payload.slotCode
    if payload.slotDate is not None or payload.slotCode is not None:
        await record_checkout_event(db, session_id=sess.id, event="slot_set", at=now)

    if payload.paymentMethod is not None:
        sess.payment_method = payload.paymentMethod
        await record_checkout_event(
            db,
            session_id=sess.id,
            event="payment_method_set",
            meta={"method": payload.paymentMethod},
            at=now,
        )
    if payload.paymentSubmethod is not None:
        sess.payment_submethod = payload.paymentSubmethod

    if payload.offerCode is not None:
        cleaned_offer = payload.offerCode.strip().upper()
        sess.applied_offer_code = cleaned_offer or None
        sess.manual_offer_choice = bool(cleaned_offer)

    req_credits = sess.credits_applied_paise
    if payload.useCredits is not None:
        req_credits = await _wallet_balance_paise(db, customer_id) if payload.useCredits else 0
    if payload.creditsAppliedPaise is not None:
        req_credits = payload.creditsAppliedPaise

    if payload.exchangeQuoteCode is not None:
        q_code = payload.exchangeQuoteCode.strip()
        if not q_code:
            sess.exchange_quote_code = None
            sess.exchange_credit_paise = 0
        else:
            from app.models.exchange import ExchangeQuote

            exq = await db.scalar(
                select(ExchangeQuote).where(
                    ExchangeQuote.quote_code == q_code,
                    ExchangeQuote.customer_id == customer_id,
                )
            )
            if exq is None or exq.status in ("expired", "cancelled") or exq.expires_at <= now:
                raise AppError("EXCHANGE_INVALID", "Exchange quote is invalid or expired.", 422)
            sess.exchange_quote_code = exq.quote_code
            sess.exchange_credit_paise = int(exq.quoted_paise)

    if payload.giftWrap is not None:
        sess.gift_wrap = payload.giftWrap
    if payload.giftName is not None:
        sess.gift_name = payload.giftName
    if payload.giftMessage is not None:
        sess.gift_message = payload.giftMessage
    if payload.giftHidePrice is not None:
        sess.gift_hide_price = payload.giftHidePrice
    if payload.installationSlot is not None:
        sess.installation_slot = payload.installationSlot
    if payload.substitutionPref is not None:
        sess.substitution_pref = payload.substitutionPref
    if payload.substitutionPrefs is not None:
        per_line = payload.substitutionPrefs
        sess.items_json = [
            {
                **it,
                "substitutionPref": per_line.get(
                    str(it.get("skuCode")), it.get("substitutionPref")
                ),
            }
            for it in sess.items_json
        ]
    if payload.returnRulesAck is not None:
        if payload.returnRulesAck:
            await set_checkout_ack(db, sess)
        else:
            sess.return_rules_ack_lines = []
    if payload.compatAck:
        for code, val in payload.compatAck.items():
            await set_session_acks(db, sess, [code], bool(val))
    if payload.notes is not None:
        sess.notes = payload.notes

    address = (
        await db.scalar(select(CustomerAddress).where(CustomerAddress.id == sess.address_id))
        if sess.address_id
        else None
    )
    prev_quote = dict(sess.quote_json or {})
    new_quote, applied_offer, credits_applied, changes = await _build_session_quote(
        db,
        redis,
        customer=customer,
        items_snapshot=sess.items_json,
        address=address,
        payment_method=sess.payment_method,
        gift_wrap=sess.gift_wrap,
        installation_slot=sess.installation_slot,
        selected_offer_code=sess.applied_offer_code,
        manual_offer_choice=sess.manual_offer_choice,
        requested_credits_paise=req_credits,
        exchange_credit_paise=sess.exchange_credit_paise,
        prev_quote=prev_quote,
        at=now,
    )
    sess.applied_offer_code = applied_offer
    sess.credits_applied_paise = credits_applied
    if new_quote.get("summary") != prev_quote.get("summary") or new_quote.get(
        "lines"
    ) != prev_quote.get("lines"):
        sess.quote_version += 1
    sess.quote_json = new_quote
    await db.flush()
    return await _with_returns(
        db,
        sess,
        _serialize_session(sess, address=address, stock_issues=stock_issues, changes=changes),
    )


async def pay_checkout_session(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    session_code: str,
    idempotency_key: str,
    payload: PaySessionIn,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    cfg = settings or get_settings()
    sess = await _load_owned_session(
        db, customer_id=customer_id, session_code=session_code, for_update=True
    )

    if sess.status in ("paid", "converted"):
        return {
            "sessionCode": sess.session_code,
            "status": sess.status,
            "orderCode": sess.order_code,
            "payment": None,
        }
    if sess.status == "expired" or (
        sess.hold_expires_at is not None and sess.hold_expires_at <= now
    ):
        raise AppError(
            "SESSION_EXPIRED",
            "Your items were released. Tap to hold them again.",
            http_status=409,
        )

    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    if customer is None or customer.blocked:
        raise AppError("UNAUTHENTICATED", "Customer unavailable", http_status=401)
    if not customer.profile_completed:
        raise AppError(
            "PROFILE_INCOMPLETE",
            "Please complete your account profile before paying.",
            http_status=400,
        )
    if sess.address_id is None:
        raise AppError("ADDRESS_REQUIRED", "Choose a delivery address", http_status=422)
    if sess.slot_date is None or not sess.slot_code:
        raise AppError("SLOT_REQUIRED", "Choose a delivery slot", http_status=422)
    method = payload.paymentMethod or sess.payment_method
    if not method:
        raise AppError("PAYMENT_METHOD_REQUIRED", "Choose a payment method", http_status=422)

    address = await db.scalar(select(CustomerAddress).where(CustomerAddress.id == sess.address_id))
    if address is None:
        raise AppError("NOT_FOUND", "Delivery address not found", http_status=404)

    # Re-verify quote_version before paying
    fresh_quote, applied_offer, credits_applied, changes = await _build_session_quote(
        db,
        redis,
        customer=customer,
        items_snapshot=sess.items_json,
        address=address,
        payment_method=method,
        gift_wrap=sess.gift_wrap,
        installation_slot=sess.installation_slot,
        selected_offer_code=sess.applied_offer_code,
        manual_offer_choice=sess.manual_offer_choice,
        requested_credits_paise=sess.credits_applied_paise,
        exchange_credit_paise=sess.exchange_credit_paise,
        prev_quote=sess.quote_json,
        at=now,
    )
    if payload.expectedQuoteVersion != sess.quote_version or fresh_quote["summary"][
        "totalPaise"
    ] != sess.quote_json.get("summary", {}).get("totalPaise"):
        sess.quote_json = fresh_quote
        sess.quote_version += 1
        sess.applied_offer_code = applied_offer
        sess.credits_applied_paise = credits_applied
        await db.flush()
        raise AppError(
            "QUOTE_CHANGED",
            "Price or fees updated before payment. Please confirm the new total.",
            http_status=409,
            details={
                "quoteVersion": sess.quote_version,
                "quote": fresh_quote,
                "changes": changes,
            },
        )

    ack_info = await assert_checkout_ack(db, sess)
    compat_info = await assert_compat_ack(db, sess)
    fit_device = await primary_device(db, customer.id)

    sess.payment_method = method
    if payload.paymentSubmethod is not None:
        sess.payment_submethod = payload.paymentSubmethod

    pin, wh, _ = await require_serviceable(db, address.pincode)
    if method == "cod" and not pin.cod_eligible:
        raise AppError(
            "COD_NOT_AVAILABLE",
            pin.cod_blocked_reason or "Cash on Delivery is not available for this pincode",
            http_status=422,
        )
    warehouse_code = wh.code if wh else "wh-cbe-01"
    summary = fresh_quote["summary"]
    payable_paise = int(summary["totalPaise"])

    if method == "bank_transfer":
        from app.services.bank_transfer_service import check_bank_transfer_eligibility

        bt_ok, bt_reason = await check_bank_transfer_eligibility(
            db, redis, customer_id=customer_id, payable_paise=payable_paise
        )
        if not bt_ok:
            raise AppError(
                "BANK_TRANSFER_NOT_ALLOWED",
                str(bt_reason or "Bank transfer is unavailable"),
                http_status=422,
            )

    cod_gate: dict[str, Any] | None = None
    if method == "cod":
        from app.services.cod_protection_service import evaluate_cod_gate

        cod_gate = await evaluate_cod_gate(
            db, customer_id=customer_id, payable_paise=payable_paise, redis=redis
        )
        if not cod_gate["allowed"]:
            raise AppError(
                "COD_NOT_ALLOWED",
                str(cod_gate["reason"] or "Cash on Delivery is unavailable"),
                http_status=422,
            )

    await record_checkout_event(
        db,
        session_id=sess.id,
        event="pay_clicked",
        meta={"method": method, "payablePaise": payable_paise},
        at=now,
    )

    order: Order | None = None
    if sess.order_code:
        order = await db.scalar(
            select(Order).where(Order.order_code == sess.order_code).with_for_update()
        )
        if order is not None:
            if order.payment_status == "successful":
                sess.status = "paid"
                return {
                    "sessionCode": sess.session_code,
                    "status": "paid",
                    "orderCode": order.order_code,
                    "payment": None,
                }
            # Reuse the same order on retry!
            order.payment_method = method
            order.payable_paise = payable_paise
            order.cod_fee_paise = int(summary["codFeePaise"])
            order.final_payable_paise = payable_paise

    if order is None:
        all_handling: list[str] = []
        for it in sess.items_json:
            all_handling.extend(it.get("handling") or [])
        await reserve_slot_capacity(
            db,
            warehouse_code=warehouse_code,
            slot_date=sess.slot_date,
            slot_code=sess.slot_code,
            pin=pin,
            wh=wh,
            handling=all_handling,
            at=now,
        )

        order_code = await next_order_code(db)
        res_expires = sess.hold_expires_at or (now + timedelta(seconds=HOLD_TTL_SECONDS))
        # Transfer stock reservations from session_code to order_code without releasing
        await db.execute(
            update(StockReservation)
            .where(
                StockReservation.order_code == sess.session_code,
                StockReservation.released_at.is_(None),
            )
            .values(order_code=order_code, expires_at=res_expires)
        )

        order = Order(
            order_code=order_code,
            source="real",
            customer_id=customer_id,
            customer_name=customer.full_name,
            customer_phone=customer.phone_e164,
            address_snapshot={
                "addressCode": address.address_code,
                "label": address.label,
                "recipientName": address.recipient_name,
                "phone": address.phone_e164,
                "line1": address.line1,
                "line2": address.line2,
                "landmark": address.landmark,
                "area": address.area,
                "city": address.city,
                "state": address.state,
                "pincode": address.pincode,
                "access": address.access_json or {},
            },
            city_code=str(fresh_quote.get("cityCode", "cbe")),
            warehouse_code=warehouse_code,
            slot_date=sess.slot_date,
            slot_code=sess.slot_code,
            status=(
                "confirmed"
                if (method == "cod" and not (cod_gate and cod_gate["require20PctAdvance"]))
                else "placed"
            ),
            payment_method=method,
            payment_status=(
                "pending"
                if (method == "cod" and not (cod_gate and cod_gate["require20PctAdvance"]))
                else "initiated"
            ),
            items_total_paise=int(summary["itemsTotalPaise"]),
            discount_paise=int(summary["discountPaise"]),
            delivery_fee_paise=int(summary["deliveryFeePaise"]),
            cold_chain_fee_paise=int(summary["coldChainFeePaise"]),
            heavy_fee_paise=int(summary["heavyFeePaise"]),
            cod_fee_paise=int(summary["codFeePaise"]),
            gst_included_paise=int(summary["taxInclusivePaise"]),
            payable_paise=payable_paise,
            final_payable_paise=(
                int(cod_gate["codDuePaise"])
                if (method == "cod" and cod_gate and cod_gate["require20PctAdvance"])
                else payable_paise
            ),
            advance_paid_paise=(
                int(cod_gate["advancePaise"])
                if (method == "cod" and cod_gate and cod_gate["require20PctAdvance"])
                else 0
            ),
            cod_due_paise=(int(cod_gate["codDuePaise"]) if (method == "cod" and cod_gate) else 0),
            gift_json=(
                {"giftWrap": True, "name": sess.gift_name, "message": sess.gift_message}
                if sess.gift_wrap
                else None
            ),
            installation_slot=sess.installation_slot,
            substitution_pref=sess.substitution_pref,
            return_rules_ack_at=now if ack_info["ackLines"] else None,
            return_rules_ack_lines=(
                [r["lineId"] for r in ack_info["ackLines"]] if ack_info["ackLines"] else None
            ),
            notes=[sess.notes] if sess.notes else [],
            reservation_expires_at=None if method == "cod" else res_expires,
        )
        db.add(order)
        await db.flush()

        item_by_sku = {it["skuCode"]: it for it in sess.items_json}
        sku_ids = [UUID(item_by_sku[line["skuCode"]]["skuId"]) for line in fresh_quote["lines"]]
        prod_map = {
            p.product_code: p
            for p in (
                await db.scalars(
                    select(Product).where(
                        Product.product_code.in_(
                            [
                                item_by_sku[line["skuCode"]]["productCode"]
                                for line in fresh_quote["lines"]
                            ]
                        )
                    )
                )
            ).all()
        }
        from app.models.inventory import Bin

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

        for idx, line in enumerate(fresh_quote["lines"], start=1):
            snap = item_by_sku[line["skuCode"]]
            sid = UUID(snap["skuId"])
            prod_row = prod_map.get(snap["productCode"])
            db.add(
                OrderItem(
                    source="real",
                    order_id=order.id,
                    line_code=f"{order_code}-L{idx:02d}",
                    sku_id=sid,
                    department=snap["department"],
                    name=snap["name"],
                    bin_code=bin_by_sku.get(sid, "UNASSIGNED"),
                    return_policy_code=prod_row.return_policy_code if prod_row else "rp-food-01",
                    **await stamp_for(
                        db, prod_row.return_policy_code if prod_row else "rp-food-01"
                    ),
                    **order_item_stamp(
                        compat_info, line["skuCode"], fit_device.id if fit_device else None
                    ),
                    substitution_pref=normalize_pref(
                        snap.get("substitutionPref") or sess.substitution_pref, "remove_refund"
                    ),
                    qty_ordered=1 if snap["soldByWeight"] else int(line["qty"]),
                    unit_price_paise=int(line["unitFinalPricePaise"]),
                    line_total_paise=int(line["lineTotalPaise"]),
                    sold_by_weight=bool(snap["soldByWeight"]),
                    estimated_weight_grams=line.get("weightGrams"),
                    grade=snap.get("grade") or "A",
                    ripeness=snap.get("ripeness"),
                    options_json=snap.get("options") or {},
                    price_per_kg_paise=int(line["unitFinalPricePaise"])
                    if snap["soldByWeight"]
                    else None,
                )
            )

        await db.flush()
        from app.services.beauty_real_service import allocate_beauty_batches_for_order
        from app.services.expiry_service import allocate_fefo_batches

        await allocate_beauty_batches_for_order(
            db, order_id=order.id, warehouse_code=order.warehouse_code
        )
        all_ois = list(
            (await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all()
        )
        for oi in all_ois:
            if oi.department != "beauty":
                await allocate_fefo_batches(
                    db,
                    order_item=oi,
                    warehouse_code=order.warehouse_code,
                    qty=oi.qty_ordered,
                )

        db.add(
            OrderStatusHistory(
                source="real",
                order_id=order.id,
                from_status="",
                to_status=order.status,
                actor_id=customer.customer_code,
                actor_role="customer",
                note=f"checkout_v2:{sess.session_code}",
                at=now,
            )
        )

        if credits_applied > 0:
            db.add(
                WalletLedger(
                    source="real",
                    customer_id=customer_id,
                    delta_paise=-credits_applied,
                    reason=f"Applied to order {order_code}",
                    reference_code=order_code,
                )
            )

        if sess.source == "cart":
            cart = await db.scalar(select(Cart).where(Cart.customer_id == customer_id))
            if cart is not None:
                from sqlalchemy import delete

                await db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))

        sess.order_code = order.order_code
        if sess.exchange_quote_code:
            from app.models.exchange import ExchangeQuote

            exq = await db.scalar(
                select(ExchangeQuote).where(ExchangeQuote.quote_code == sess.exchange_quote_code)
            )
            if exq is not None:
                exq.order_code = order.order_code
                exq.checkout_session_code = sess.session_code
                exq.status = "applied"
        from app.services.shipment_service import create_shipments_for_order

        await create_shipments_for_order(db, order=order, items_snapshot=sess.items_json)

        if sess.quote_id is not None:
            from app.models.b2b import B2bQuote, B2bQuoteEvent, BusinessAccount

            q_row = await db.scalar(select(B2bQuote).where(B2bQuote.id == sess.quote_id))
            if q_row is not None:
                ba_row = await db.scalar(
                    select(BusinessAccount).where(BusinessAccount.id == q_row.business_account_id)
                )
                order.quote_id = q_row.id
                order.invoice_type = "b2b"
                if ba_row is not None:
                    order.buyer_gstin = ba_row.gstin
                    order.buyer_legal_name = ba_row.legal_name
                    order.buyer_billing_address = ba_row.billing_address
                q_row.status = "converted"
                q_row.order_id = order.id
                db.add(
                    B2bQuoteEvent(
                        quote_id=q_row.id,
                        event="converted",
                        actor_type="customer",
                        actor_id=customer.customer_code,
                        note=f"Order {order.order_code} placed",
                    )
                )

        from app.services.offers_promise_service import claim_offer_units

        for q_ln in fresh_quote.get("lines", []):
            wo_id = q_ln.get("winningOfferId")
            d_qty = int(q_ln.get("dealQty") or 0)
            if wo_id and d_qty > 0:
                sku_row = await db.scalar(select(Sku).where(Sku.sku_code == q_ln["skuCode"]))
                if sku_row is not None:
                    await claim_offer_units(
                        db,
                        redis,
                        offer_id=UUID(str(wo_id)),
                        order_id=order.id,
                        customer_id=customer_id,
                        sku_id=sku_row.id,
                        qty=d_qty,
                    )

    if method == "bank_transfer":
        from app.services.bank_transfer_service import create_expectation_for_order

        await create_expectation_for_order(db, redis, order=order, customer=customer, at=now)
        sess.status = "converted"
        await record_checkout_event(db, session_id=sess.id, event="paid", at=now)
        await publish_realtime_event(
            redis,
            event="checkout.status",
            customer_code=customer.customer_code,
            order_code=order.order_code,
            extra={
                "sessionCode": sess.session_code,
                "status": "awaiting_bank_transfer",
            },
        )
        await db.flush()
        return {
            "sessionCode": sess.session_code,
            "status": "converted",
            "orderCode": order.order_code,
            "payment": None,
        }

    if method == "cod" and not (cod_gate and cod_gate["require20PctAdvance"]):
        order.status = "confirmed"
        order.payment_status = "pending"
        order.reservation_expires_at = None
        sess.status = "converted"
        if cod_gate and cod_gate.get("requireConfirm"):
            from app.services.cod_protection_service import issue_cod_confirm_token

            await issue_cod_confirm_token(db, order=order, at=now)
        await enqueue_event(
            db,
            event_type="order.confirmed",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(customer),
            entity_code=order.order_code,
            link=f"/orders/{order.order_code}/confirmed",
            data={"orderCode": order.order_code, "amountPaise": payable_paise},
            channels=("in_app", "email"),
            dedupe_key=f"order.confirmed:{order.order_code}",
            at=now,
        )
        await record_checkout_event(db, session_id=sess.id, event="paid", at=now)
        await publish_realtime_event(
            redis,
            event="checkout.status",
            customer_code=customer.customer_code,
            order_code=order.order_code,
            extra={
                "sessionCode": sess.session_code,
                "status": "paid",
            },
        )
        await db.flush()
        return {
            "sessionCode": sess.session_code,
            "status": "converted",
            "orderCode": order.order_code,
            "payment": None,
        }

    # Online payment (reuse existing non-successful Payment row if retrying)
    payment = await db.scalar(
        select(Payment)
        .where(Payment.order_id == order.id)
        .order_by(Payment.created_at.desc())
        .with_for_update()
    )
    charge_paise = (
        int(cod_gate["advancePaise"])
        if (method == "cod" and cod_gate and cod_gate["require20PctAdvance"])
        else payable_paise
    )
    gw_method = "upi" if method == "cod" else method
    if payment is None or payment.status == "refunded":
        payment_code = await next_business_code(db, "PAY", pad=6)
        payment = Payment(
            payment_code=payment_code,
            source="real",
            order_id=order.id,
            method=gw_method,
            amount_paise=charge_paise,
            status="initiated",
            reference=order.order_code,
        )
        db.add(payment)
        await db.flush()
    else:
        payment.method = gw_method
        payment.amount_paise = charge_paise

    popup = await start_online_payment(
        db,
        order=order,
        payment=payment,
        customer=customer,
        settings=cfg,
        gateway=gateway,
        at=now,
    )
    sess.status = "payment_pending"
    await db.flush()
    return {
        "sessionCode": sess.session_code,
        "status": "payment_pending",
        "orderCode": order.order_code,
        "payment": popup,
    }


async def verify_checkout_session_payment(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    session_code: str,
    payload: VerifySessionPaymentIn,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    cfg = settings or get_settings()
    sess = await _load_owned_session(
        db, customer_id=customer_id, session_code=session_code, for_update=True
    )
    try:
        result = await verify_browser_payment(
            db,
            customer_id=customer_id,
            gateway_order_id=payload.gatewayOrderId,
            gateway_payment_id=payload.gatewayPaymentId,
            signature=payload.signature,
            settings=cfg,
            at=now,
        )
    except AppError:
        # Server-side fallback: check Razorpay API directly if webhook/signature failed or slow
        gw = gateway or RazorpayGateway(cfg)
        if cfg.PAYMENT_MODE != "mock":
            gw_payments = await gw.fetch_order_payments(payload.gatewayOrderId)
            captured = next((p for p in gw_payments if p.get("status") == "captured"), None)
            if captured is not None and verify_checkout_signature(
                payload.gatewayOrderId,
                payload.gatewayPaymentId,
                payload.signature,
                cfg.razorpay_key_secret,
            ):
                order_row = await db.scalar(
                    select(Order).where(Order.order_code == sess.order_code)
                )
                pay_row = (
                    await db.scalar(
                        select(Payment)
                        .where(Payment.gateway_order_id == payload.gatewayOrderId)
                        .order_by(Payment.created_at.desc())
                    )
                    if order_row is not None
                    else None
                )
                if order_row is not None and pay_row is not None:
                    result = await mark_payment_successful(
                        db,
                        order_id=order_row.id,
                        payment_id=pay_row.id,
                        gateway_payment_id=payload.gatewayPaymentId,
                        actor_id=str(customer_id),
                        actor_role="customer",
                        gateway_method=str(captured.get("method") or "") or None,
                        gateway=gw,
                        at=now,
                    )
                else:
                    result = {"orderCode": sess.order_code, "paymentStatus": "successful"}
            else:
                sess.status = "failed"
                await record_checkout_event(db, session_id=sess.id, event="payment_failed", at=now)
                raise
        else:
            sess.status = "failed"
            await record_checkout_event(db, session_id=sess.id, event="payment_failed", at=now)
            raise

    sess.status = "paid"
    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    if customer is not None:
        await publish_realtime_event(
            redis,
            event="checkout.status",
            customer_code=customer.customer_code,
            order_code=sess.order_code,
            extra={
                "sessionCode": sess.session_code,
                "status": "paid",
            },
        )
    await record_checkout_event(db, session_id=sess.id, event="paid", at=now)
    await db.flush()
    return {
        "sessionCode": sess.session_code,
        "status": "paid",
        "orderCode": sess.order_code,
        **result,
    }


async def get_checkout_session_status(
    db: AsyncSession,
    *,
    customer_id: UUID,
    session_code: str,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    cfg = settings or get_settings()
    sess = await _load_owned_session(db, customer_id=customer_id, session_code=session_code)
    payment_status: str | None = None
    if sess.order_code:
        order = await db.scalar(select(Order).where(Order.order_code == sess.order_code))
        if order is not None:
            payment_status = order.payment_status
            if order.payment_status == "successful" and sess.status == "payment_pending":
                sess.status = "paid"
            elif (
                sess.status == "payment_pending"
                and cfg.PAYMENT_MODE != "mock"
                and order.payment_status in ("initiated", "pending")
            ):
                pay = await db.scalar(
                    select(Payment)
                    .where(Payment.order_id == order.id)
                    .order_by(Payment.created_at.desc())
                )
                if pay and pay.gateway_order_id:
                    gw = gateway or RazorpayGateway(cfg)
                    try:
                        items = await gw.fetch_order_payments(pay.gateway_order_id)
                        captured = next((p for p in items if p.get("status") == "captured"), None)
                        if captured is not None:
                            ev_id = f"poll:{captured['id']}"
                            ev = await db.scalar(
                                select(WebhookEvent).where(WebhookEvent.event_id == ev_id)
                            )
                            if ev is None:
                                payload_obj = {"payload": {"payment": {"entity": captured}}}
                                payload_hash = hashlib.sha256(
                                    json.dumps(payload_obj, sort_keys=True).encode("utf-8")
                                ).hexdigest()
                                ev = WebhookEvent(
                                    event_id=ev_id,
                                    event_type="payment.captured",
                                    payload_hash=payload_hash,
                                    payload_json=payload_obj,
                                    processed_at=now,
                                )
                                db.add(ev)
                                await db.flush()
                            await apply_webhook_event(db, event=ev, at=now)
                            sess.status = "paid"
                            payment_status = "successful"
                    except Exception:
                        logger.warning("Status fallback poll failed for %s", sess.session_code)

    return {
        "sessionCode": sess.session_code,
        "status": sess.status,
        "orderCode": sess.order_code,
        "paymentStatus": payment_status,
        "holdExpiresAt": sess.hold_expires_at.isoformat() if sess.hold_expires_at else None,
    }


async def reconcile_pending_checkout_payments_in_session(
    db: AsyncSession,
    *,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> int:
    """Reconcile payment_pending/expired checkout sessions older than 3 min against Razorpay."""
    now = at or datetime.now(UTC)
    cfg = settings or get_settings()
    cutoff = now - timedelta(minutes=3)
    gw = gateway or RazorpayGateway(cfg)

    sessions = list(
        (
            await db.scalars(
                select(CheckoutSession).where(
                    CheckoutSession.status.in_(("payment_pending", "failed", "expired")),
                    CheckoutSession.order_code.is_not(None),
                    CheckoutSession.updated_at <= cutoff,
                )
            )
        ).all()
    )
    reconciled = 0
    for sess in sessions:
        order = await db.scalar(select(Order).where(Order.order_code == sess.order_code))
        if order is None or order.payment_status == "successful":
            continue
        pay = await db.scalar(
            select(Payment).where(Payment.order_id == order.id).order_by(Payment.created_at.desc())
        )
        if pay is None or not pay.gateway_order_id:
            continue
        gw_payments = await gw.fetch_order_payments(pay.gateway_order_id)
        captured = next((p for p in gw_payments if p.get("status") == "captured"), None)
        if captured is None:
            continue

        # If order was cancelled/expired on our side, try re-holding stock or auto-refund
        if order.status == "cancelled":
            customer = await db.scalar(select(Customer).where(Customer.id == sess.customer_id))
            target = (
                notification_target_for_customer(customer) if customer else str(sess.customer_id)
            )
            try:
                async with db.begin_nested():
                    lines = [
                        (
                            UUID(it["skuId"]),
                            int(it["weightGrams"])
                            if it.get("soldByWeight") and it.get("weightGrams")
                            else int(it["qty"]),
                        )
                        for it in sess.items_json
                    ]
                    await reserve_stock(
                        db,
                        order_code=order.order_code,
                        warehouse_code=order.warehouse_code,
                        lines=lines,
                        actor_id="reconcile",
                    )
                order.status = "confirmed"
                order.payment_status = "successful"
                pay.status = "successful"
                pay.gateway_payment_id = str(captured.get("id", ""))
                sess.status = "paid"
                reconciled += 1
            except AppError:
                await create_refund(
                    db,
                    order=order,
                    payment=pay,
                    amount_paise=order.payable_paise,
                    reason="Captured payment after stock/hold expiry",
                    refund_source="late_payment",
                    initiated_by="system",
                    auto_release=True,
                )
                await enqueue_event(
                    db,
                    event_type="payment.auto_refunded",
                    recipient_type="customer",
                    recipient_id=target,
                    entity_code=order.order_code,
                    link=f"/orders/{order.order_code}",
                    data={"orderCode": order.order_code},
                    channels=("in_app", "email"),
                    dedupe_key=f"payment.auto_refunded:{order.order_code}",
                    at=now,
                )
                reconciled += 1
        else:
            ev_id = f"reconcile:{captured.get('id', sess.session_code)}"
            ev = await db.scalar(select(WebhookEvent).where(WebhookEvent.event_id == ev_id))
            if ev is None:
                payload_obj = {"payload": {"payment": {"entity": captured}}}
                payload_hash = hashlib.sha256(
                    json.dumps(payload_obj, sort_keys=True).encode("utf-8")
                ).hexdigest()
                ev = WebhookEvent(
                    event_id=ev_id,
                    event_type="payment.captured",
                    payload_hash=payload_hash,
                    payload_json=payload_obj,
                    processed_at=now,
                )
                db.add(ev)
                await db.flush()
            await apply_webhook_event(db, event=ev, at=now)
            sess.status = "paid"
            reconciled += 1

    return reconciled


async def send_abandoned_checkout_reminders_in_session(
    db: AsyncSession, *, at: datetime | None = None
) -> int:
    """Send 1 reminder for open sessions with an address idle >= 45 min."""
    now = at or datetime.now(UTC)
    cutoff = now - timedelta(minutes=45)
    sessions = list(
        (
            await db.scalars(
                select(CheckoutSession).where(
                    CheckoutSession.status == "open",
                    CheckoutSession.address_id.is_not(None),
                    CheckoutSession.abandoned_reminder_sent_at.is_(None),
                    CheckoutSession.updated_at <= cutoff,
                )
            )
        ).all()
    )
    sent = 0
    for sess in sessions:
        customer = await db.scalar(select(Customer).where(Customer.id == sess.customer_id))
        if customer is None:
            continue
        await enqueue_event(
            db,
            event_type="checkout.abandoned_reminder",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(customer),
            entity_code=sess.session_code,
            link=f"/checkout/{sess.session_code}",
            data={"sessionCode": sess.session_code},
            channels=("in_app", "email"),
            dedupe_key=f"checkout.abandoned:{sess.session_code}",
            at=now,
        )
        sess.abandoned_reminder_sent_at = now
        await record_checkout_event(db, session_id=sess.id, event="abandoned_reminder_sent", at=now)
        sent += 1
    return sent


async def get_latest_open_session(
    db: AsyncSession, *, customer_id: UUID, at: datetime | None = None
) -> dict[str, Any] | None:
    now = at or datetime.now(UTC)
    since = now - timedelta(hours=24)
    sess = await db.scalar(
        select(CheckoutSession)
        .where(
            CheckoutSession.customer_id == customer_id,
            CheckoutSession.status.in_(("open", "expired")),
            CheckoutSession.created_at >= since,
        )
        .order_by(CheckoutSession.updated_at.desc())
        .limit(1)
    )
    if sess is None:
        return None
    return {
        "sessionCode": sess.session_code,
        "status": sess.status,
        "itemCount": len(sess.items_json),
        "totalPaise": int(sess.quote_json.get("summary", {}).get("totalPaise", 0)),
        "updatedAt": sess.updated_at.isoformat(),
    }


async def get_checkout_funnel_report(
    db: AsyncSession,
    *,
    from_date: date | None = None,
    to_date: date | None = None,
) -> dict[str, Any]:
    stmt = select(CheckoutEvent.event, func.count(func.distinct(CheckoutEvent.session_id)))
    if from_date is not None:
        start_dt = datetime(from_date.year, from_date.month, from_date.day, tzinfo=_IST).astimezone(
            UTC
        )
        stmt = stmt.where(CheckoutEvent.at >= start_dt)
    if to_date is not None:
        end_dt = (
            datetime(to_date.year, to_date.month, to_date.day, tzinfo=_IST) + timedelta(days=1)
        ).astimezone(UTC)
        stmt = stmt.where(CheckoutEvent.at < end_dt)
    rows = (await db.execute(stmt.group_by(CheckoutEvent.event))).all()
    counts = {str(ev): int(cnt) for ev, cnt in rows}

    ordered_steps = [
        "session_created",
        "identity_done",
        "address_set",
        "slot_set",
        "payment_method_set",
        "pay_clicked",
        "paid",
        "confirmed_viewed",
    ]
    top = max(1, counts.get("session_created", 0))
    steps = []
    for step in ordered_steps:
        cnt = counts.get(step, 0)
        steps.append(
            {
                "event": step,
                "count": cnt,
                "conversionPct": round((cnt / top) * 100, 1)
                if counts.get("session_created", 0)
                else 0.0,
            }
        )

    # Median time to pay in seconds
    created_rows = (
        await db.execute(
            select(CheckoutEvent.session_id, CheckoutEvent.at).where(
                CheckoutEvent.event == "session_created"
            )
        )
    ).all()
    paid_rows = (
        await db.execute(
            select(CheckoutEvent.session_id, CheckoutEvent.at).where(CheckoutEvent.event == "paid")
        )
    ).all()
    created_map = {sid: at_dt for sid, at_dt in created_rows}
    durations = sorted(
        [
            max(0, int((p_at - created_map[sid]).total_seconds()))
            for sid, p_at in paid_rows
            if sid in created_map
        ]
    )
    median_sec = durations[len(durations) // 2] if durations else 0

    return {
        "steps": steps,
        "abandonedRemindersSent": counts.get("abandoned_reminder_sent", 0),
        "resumedCount": counts.get("resumed", 0),
        "medianTimeToPaySeconds": median_sec,
    }


async def generate_order_ics(db: AsyncSession, *, customer_id: UUID, order_code: str) -> str:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    start_ist = datetime(
        order.slot_date.year, order.slot_date.month, order.slot_date.day, 9, 0, tzinfo=_IST
    )
    end_ist = start_ist + timedelta(hours=2)
    dt_start = start_ist.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
    dt_end = end_ist.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
    dt_stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")

    return "\r\n".join(
        [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//HyperMart//Delivery Slot//EN",
            "BEGIN:VEVENT",
            f"UID:{order.order_code}@hypermart.local",
            f"DTSTAMP:{dt_stamp}",
            f"DTSTART:{dt_start}",
            f"DTEND:{dt_end}",
            f"SUMMARY:HyperMart Delivery ({order.order_code})",
            f"DESCRIPTION:Delivery slot {order.slot_code} · Total Rs.{order.payable_paise // 100}",
            "END:VEVENT",
            "END:VCALENDAR",
            "",
        ]
    )
