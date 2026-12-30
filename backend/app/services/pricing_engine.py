from __future__ import annotations

import json
import math
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models.catalogue import Offer, Price, Product, Sku, TaxRate
from app.models.governance import Setting
from app.models.locations import City, Pincode, Warehouse

_SETTINGS_CACHE_KEY = "hm:settings:all"
_SETTINGS_CACHE_TTL = 300

DEFAULT_SETTINGS: dict[str, Any] = {
    # Shop WhatsApp number (digits with country code, e.g. 919876543210) used by "Rent" enquiries.
    "shop": {"whatsappNumber": ""},
    "deliveryRules": {
        "freeDeliveryThresholdPaise": 49900,
        "memberFreeDeliveryThresholdPaise": 19900,
        "smallOrderMinimumPaise": 9900,
        "baseFeeByBandPaise": {"A": 3000, "B": 4000, "C": 6000},
        "coldChainFeePaise": 1500,
        "heavyItemFeePaise": 9900,
        "giftWrapFeePaise": 3000,
        "gstOnDeliveryFee": False,
        "gstOnOtherFeesPct": 18,
    },
    "codRules": {
        "enabled": True,
        "feePaise": 2500,
        "maxOrderValuePaise": None,  # DECISIONS.md §I: NULL = no limit by default
        "prepaidOnlyAbovePerItemPaise": 1500000,
        "confirmationAbovePaise": 200000,
        "blockedProductCodes": [
            "p-fash-002",
            "p-elec-002",
            "p-elec-003",
            "p-elec-007",
            "p-elec-008",
        ],
    },
    "inventoryRules": {
        "nearExpiryThresholdDays": 7,
        "lowStockFallback": 10,
    },
    "orderEdit": {
        "windowMinutes": 5,
        "addItemsPrepaidMinutes": 90,
        "addItemsCodMinutes": 5,
        "extraPaymentMinutes": 10,
    },
    "bankTransfer": {
        "enabled": True,
        "minOrderPaise": 1000000,
        "holdHours": 24,
        "accountName": "",
        "accountNumber": "",
        "ifsc": "",
        "bankName": "",
        "branch": "",
        "closeMatchDays": 2,
        "managerApprovalAbovePaise": 5000000,
        "shortfallLinkHours": 24,
        "csvProfiles": {
            "default": {
                "date": ["Txn Date", "Transaction Date", "Date", "Value Date"],
                "valueDate": ["Value Date", "Val Date"],
                "narration": ["Narration", "Description", "Particulars", "Remarks"],
                "credit": ["Credit", "Deposit Amt.", "Deposit", "CR"],
                "debit": ["Debit", "Withdrawal Amt.", "Withdrawal", "DR"],
                "amount": ["Amount", "Txn Amount"],
                "drCr": ["Dr/Cr", "Type", "CR/DR"],
                "utr": ["UTR", "Ref No.", "Chq./Ref.No.", "Reference"],
                "payerName": ["Payer Name", "Counterparty", "Name"],
            }
        },
    },
    "offers": {
        "defaultPerCustomerLimit": 2,
        "forecastUpliftPct": 300,
    },
    "capacity": {
        "packOrdersPerDay": 300,
    },
    "reorder": {
        "lookbackDays": 7,
        "leadTimeDays": 3,
        "safetyDays": 2,
        "alertWhenDaysLeftBelow": 3,
    },
    "b2b": {
        "enabled": True,
        "approvalSlaHours": 24,
        "quoteValidDays": 3,
        "quoteResponseSlaHours": 8,
        "minQuoteValuePaise": 0,
    },
    "compat": {
        "categories": [
            "phone_cover",
            "screen_guard",
            "charger",
            "cable",
            "earphones",
            "laptop_sleeve",
            "smartwatch_strap",
        ],
        "maxDevicesPerCustomer": 5,
    },
    "substitution": {
        "replyMinutes": 10,
        "priceBandPct": 15,
        "candidates": 3,
        "defaultPref": "remove_refund",
    },
    "returns": {
        "photoRequiredAbovePaise": 200000,
        "qcSlaHours": 48,
        "pickupCodeTtlHours": 72,
        "maxPhotos": 5,
    },
    "pricingRules": {
        "priceApprovalEnabled": False,
        "priceChangeApprovalThresholdPct": 30,
    },
    # Flat key read by the refund release step: approver and releaser must be different people.
    "finance.require_different_approver": False,
    "cancellationRules": {
        # Order stages in which the customer may still cancel (a subset of these three).
        "customerCancelStatuses": ["placed", "confirmed", "on_hold"],
    },
    "notificationRules": {
        # Non-urgent customer SMS/email wait while IST hour is in [start, end) (wraps midnight).
        "quietHoursStartHour": 22,
        "quietHoursEndHour": 7,
    },
    "returnWindowsDays": {
        "food": 1,
        "fashion": 7,
        "beauty": 7,
        "electronics": 7,
    },
    "subscription.cutoffTime": "22:00",
    "subscription.lowBalanceAlertTime": "18:00",
    "subscription.slotWindow": "05:00-07:00",
    "subscription.slotCapacity": 200,
    "subscription.minTopUp": 20000,
    "subscription.maxQtyPerItemPerDay": 5,
    "subscription.smartPauseEnabled": True,
    "exchange.quoteValidDays": 7,
    "cod.highValueAdvanceEnabled": False,
}


MIN_WEIGHT_GRAMS = 250
WEIGHT_STEP_GRAMS = 250


def max_weight_grams_for_product(product: Product) -> int:
    attrs = product.attrs_json or {}
    if attrs.get("maxWeightGrams") is not None:
        return int(attrs["maxWeightGrams"])
    return max(5000, int(product.max_qty_per_order) * 1000)


def validate_weight_grams(weight_grams: int, product: Product) -> int:
    max_g = max_weight_grams_for_product(product)
    if weight_grams < MIN_WEIGHT_GRAMS or weight_grams > max_g:
        raise AppError(
            code="VALIDATION_ERROR",
            message=f"Weight must be between {MIN_WEIGHT_GRAMS} g and {max_g} g for {product.name}",
            http_status=422,
        )
    if weight_grams % WEIGHT_STEP_GRAMS != 0:
        raise AppError(
            code="VALIDATION_ERROR",
            message=f"Weight must be in {WEIGHT_STEP_GRAMS} g steps for {product.name}",
            http_status=422,
        )
    return weight_grams


def round_half_up(value: Decimal) -> int:
    """Deterministic half-up rounding to nearest integer paise."""
    return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def pct_of(amount_paise: int, pct: int | float | Decimal) -> int:
    """Compute round_half_up(amount_paise * pct / 100)."""
    return round_half_up(Decimal(amount_paise) * Decimal(str(pct)) / Decimal(100))


def apply_discount_pct(amount_paise: int, discount_pct: int) -> int:
    """Compute percentage-discounted selling price rounded to whole rupees (half-up) in paise."""
    rupees = Decimal(amount_paise) / Decimal(100)
    discounted_rupees = round_half_up(rupees * Decimal(100 - discount_pct) / Decimal(100))
    return discounted_rupees * 100


@dataclass(slots=True)
class SkuPriceResult:
    mrp_paise: int
    price_paise: int
    final_price_paise: int
    member_price_paise: int | None
    discount_pct: int
    saving_paise: int
    per_kg: bool
    winning_offer: Offer | None


def compute_sku_price(
    product: Product,
    sku: Sku,
    price_row: Price,
    offers: list[Offer],
    *,
    city_code: str,
    is_member: bool,
    at: datetime,
    grade: str | None = None,
) -> SkuPriceResult:
    """Compute unit regular, member, and winning-offer price in paise."""
    attrs = product.attrs_json or {}
    per_kg = product.department == "food" and bool(attrs.get("soldByWeight") or sku.sold_by_weight)

    base_paise = int(price_row.price_paise)
    if per_kg:
        chosen_grade = (grade or "A").upper()
        grades = attrs.get("grades") or []
        grade_a_entry = next((g for g in grades if g.get("grade") == "A"), None)
        if grade_a_entry and grade_a_entry.get("pricePerKg") is not None:
            grade_a_base_paise = round_half_up(Decimal(str(grade_a_entry["pricePerKg"])) * 100)
        elif attrs.get("pricePerKg") is not None:
            grade_a_base_paise = round_half_up(Decimal(str(attrs["pricePerKg"])) * 100)
        else:
            grade_a_base_paise = int(price_row.price_paise)

        matched = next((g for g in grades if g.get("grade") == chosen_grade), None)
        if matched and matched.get("pricePerKg") is not None:
            base_paise = round_half_up(Decimal(str(matched["pricePerKg"])) * 100)
        elif chosen_grade == "B":
            base_paise = apply_discount_pct(grade_a_base_paise, 10)
        elif chosen_grade == "C":
            base_paise = apply_discount_pct(grade_a_base_paise, 25)
        else:
            base_paise = grade_a_base_paise

        min_grade_floor_paise = apply_discount_pct(grade_a_base_paise, 35)
        base_paise = max(base_paise, min_grade_floor_paise)

    product_member_paise: int | None = None
    if price_row.member_price_paise is not None:
        if per_kg and price_row.price_paise > 0:
            product_member_paise = (
                round_half_up(
                    (Decimal(base_paise) / Decimal(100))
                    * Decimal(price_row.member_price_paise)
                    / Decimal(price_row.price_paise)
                )
                * 100
            )
        else:
            product_member_paise = int(price_row.member_price_paise)

    active_offers = [
        o
        for o in offers
        if o.active
        and getattr(o, "status", None) in (None, "active")
        and o.product_code == product.product_code
        and (not o.city_codes or city_code in o.city_codes)
        and o.starts_at <= at < o.ends_at
    ]

    best_offer: Offer | None = None
    best_offer_price = base_paise
    best_member = product_member_paise

    for o in active_offers:
        offer_price = apply_discount_pct(base_paise, o.discount_pct)
        via_offer = (
            apply_discount_pct(offer_price, o.member_extra_pct) if o.member_extra_pct > 0 else None
        )
        member_candidates = [x for x in (product_member_paise, via_offer) if x is not None]
        m_val = min(member_candidates) if member_candidates else None

        score = (
            min(offer_price, m_val if m_val is not None else offer_price)
            if is_member
            else offer_price
        )
        best_score = (
            min(best_offer_price, best_member if best_member is not None else best_offer_price)
            if is_member
            else best_offer_price
        )
        if score < best_score or (best_offer is None and score <= best_score):
            best_offer = o
            best_offer_price = offer_price
            best_member = m_val

    member_price = (
        best_member if (best_member is not None and best_member < best_offer_price) else None
    )
    final_price = member_price if (is_member and member_price is not None) else best_offer_price
    mrp_paise = max(int(price_row.mrp_paise), base_paise) if per_kg else int(price_row.mrp_paise)
    discount_pct = (
        round_half_up(Decimal(mrp_paise - final_price) * 100 / Decimal(mrp_paise))
        if mrp_paise > final_price and mrp_paise > 0
        else 0
    )

    return SkuPriceResult(
        mrp_paise=mrp_paise,
        price_paise=base_paise,
        final_price_paise=final_price,
        member_price_paise=member_price,
        discount_pct=discount_pct,
        saving_paise=max(0, mrp_paise - final_price),
        per_kg=per_kg,
        winning_offer=best_offer,
    )


async def get_effective_settings(
    db: AsyncSession,
    redis: Redis | None = None,
) -> dict[str, Any]:
    """Load merged runtime settings from Redis cache or PostgreSQL."""
    if redis is not None:
        cached = await redis.get(_SETTINGS_CACHE_KEY)
        if cached:
            try:
                return dict(json.loads(cached))
            except Exception:
                pass

    merged: dict[str, Any] = json.loads(json.dumps(DEFAULT_SETTINGS))
    rows = (await db.scalars(select(Setting))).all()
    for row in rows:
        if (
            row.key in merged
            and isinstance(merged[row.key], dict)
            and isinstance(row.value_json, dict)
        ):
            merged[row.key].update(row.value_json)
        elif row.value_json is not None:
            merged[row.key] = row.value_json

    if redis is not None:
        await redis.set(_SETTINGS_CACHE_KEY, json.dumps(merged), ex=_SETTINGS_CACHE_TTL)
    return merged


async def invalidate_settings_cache(redis: Redis | None) -> None:
    if redis is not None:
        await redis.delete(_SETTINGS_CACHE_KEY)


async def quote_cart(
    db: AsyncSession,
    redis: Redis | None,
    *,
    lines: list[dict[str, Any]],
    pincode: str | None = None,
    city_code: str | None = None,
    is_member: bool = False,
    cod: bool = False,
    gift_wrap: bool = False,
    installation: bool = False,
    customer_id: UUID | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    """Compute authoritative server-side cart quote with GST and fees in integer paise."""
    now = at or datetime.now(UTC)
    settings_map = await get_effective_settings(db, redis)
    del_rules = settings_map["deliveryRules"]
    cod_rules = settings_map["codRules"]

    resolved_city = city_code or "cbe"
    distance_band = "A"
    warehouse_code = "wh-cbe-01"
    dest_state_code = "TN"

    if pincode:
        pin_row = await db.scalar(select(Pincode).where(Pincode.pincode == pincode.strip()))
        if pin_row is None or not pin_row.serviceable:
            raise AppError(
                code="PINCODE_NOT_SERVICEABLE",
                message=f"Pincode {pincode} is not currently serviceable",
                http_status=422,
            )
        resolved_city = pin_row.city_code or resolved_city
        distance_band = pin_row.distance_band
        warehouse_code = pin_row.warehouse_code or warehouse_code

    city_row = await db.scalar(select(City).where(City.code == resolved_city))
    if city_row is not None:
        dest_state_code = city_row.state_code
    wh_row = await db.scalar(select(Warehouse).where(Warehouse.code == warehouse_code))
    wh_city = await db.scalar(select(City).where(City.code == wh_row.city_code)) if wh_row else None
    origin_state_code = wh_city.state_code if wh_city else "TN"
    intra_state = origin_state_code == dest_state_code

    sku_codes = [str(ln["skuCode"]) for ln in lines]
    skus = (
        (
            await db.scalars(select(Sku).where(Sku.sku_code.in_(sku_codes), Sku.active.is_(True)))
        ).all()
        if sku_codes
        else []
    )
    sku_by_code = {s.sku_code: s for s in skus}

    product_ids = list({s.product_id for s in skus})
    products = (
        (await db.scalars(select(Product).where(Product.id.in_(product_ids)))).all()
        if product_ids
        else []
    )
    prod_by_id = {p.id: p for p in products}

    prices = (
        (
            await db.scalars(
                select(Price).where(
                    Price.sku_id.in_(list({s.id for s in skus})),
                    Price.city_code == resolved_city,
                    Price.effective_from <= now,
                    (Price.effective_to.is_(None) | (Price.effective_to > now)),
                )
            )
        ).all()
        if skus
        else []
    )
    price_by_sku = {p.sku_id: p for p in prices}

    hsn_codes = list({p.hsn_code for p in products})
    tax_rows = (
        (await db.scalars(select(TaxRate).where(TaxRate.hsn_code.in_(hsn_codes)))).all()
        if hsn_codes
        else []
    )
    tax_by_hsn = {t.hsn_code: t for t in tax_rows}

    prod_codes = [p.product_code for p in products]
    offer_rows = (
        (
            await db.scalars(
                select(Offer).where(
                    Offer.product_code.in_(prod_codes),
                    Offer.active.is_(True),
                    Offer.starts_at <= now,
                    Offer.ends_at > now,
                )
            )
        ).all()
        if prod_codes
        else []
    )

    quoted_lines: list[dict[str, Any]] = []
    items_total = 0
    mrp_total = 0
    non_member_total = 0
    tax_inclusive_total = 0
    cgst_total = 0
    sgst_total = 0
    igst_total = 0
    cold = False
    heavy_units = 0
    two_person_count = 0
    installation_fee = 0

    for ln in lines:
        s_code = str(ln["skuCode"])
        qty = Decimal(str(ln["qty"]))
        if qty <= 0:
            raise AppError(
                code="VALIDATION_ERROR", message="Quantity must be positive", http_status=422
            )
        sku = sku_by_code.get(s_code)
        if sku is None:
            raise AppError(code="NOT_FOUND", message=f"SKU '{s_code}' not found", http_status=404)
        product = prod_by_id.get(sku.product_id)
        if product is None or not product.active or product.status != "active":
            raise AppError(
                code="NOT_FOUND", message=f"Product for SKU '{s_code}' unavailable", http_status=404
            )
        price_row = price_by_sku.get(sku.id)
        if price_row is None:
            raise AppError(
                code="PRICE_NOT_FOUND",
                message=f"No active price for SKU '{s_code}' in city '{resolved_city}'",
                http_status=422,
            )

        grade = ln.get("grade")
        pr = compute_sku_price(
            product,
            sku,
            price_row,
            list(offer_rows),
            city_code=resolved_city,
            is_member=is_member,
            at=now,
            grade=grade,
        )
        nm = compute_sku_price(
            product,
            sku,
            price_row,
            list(offer_rows),
            city_code=resolved_city,
            is_member=False,
            at=now,
            grade=grade,
        )

        weight_grams: int | None = None
        if sku.sold_by_weight:
            raw_wg = ln.get("weightGrams")
            weight_grams = int(raw_wg) if raw_wg is not None else round_half_up(qty * Decimal(1000))
            validate_weight_grams(weight_grams, product)
            effective_units = Decimal(weight_grams) / Decimal(1000)
        else:
            effective_units = qty

        deal_qty: int | None = None
        normal_qty: int | None = None
        deal_split_note: str | None = None
        if pr.winning_offer is not None and not sku.sold_by_weight:
            from app.services.offers_promise_service import evaluate_offer_for_customer

            normal_unit = (
                pr.member_price_paise
                if (is_member and pr.member_price_paise is not None)
                else pr.price_paise
            )
            split = await evaluate_offer_for_customer(
                db,
                redis,  # type: ignore[arg-type]
                offer=pr.winning_offer,
                customer_id=customer_id,
                requested_qty=int(qty),
                normal_unit_paise=normal_unit,
                deal_unit_paise=pr.final_price_paise,
            )
            line_total_paise = int(split["lineTotalPaise"])
            deal_qty = int(split["dealQty"])
            normal_qty = int(split["normalQty"])
            deal_split_note = split["splitNote"]
        else:
            line_total_paise = round_half_up(Decimal(pr.final_price_paise) * effective_units)
        line_nm_paise = round_half_up(Decimal(nm.final_price_paise) * effective_units)
        line_mrp_paise = round_half_up(Decimal(pr.mrp_paise) * effective_units)

        items_total += line_total_paise
        non_member_total += line_nm_paise
        mrp_total += line_mrp_paise

        tax_rate = tax_by_hsn.get(product.hsn_code)
        gst_pct = int(tax_rate.gst_rate_pct) if tax_rate else int(product.gst_rate_pct)
        line_tax_paise = 0
        line_cgst = 0
        line_sgst = 0
        line_igst = 0
        if gst_pct > 0 and line_total_paise > 0:
            line_tax_paise = round_half_up(
                Decimal(line_total_paise) * Decimal(gst_pct) / Decimal(100 + gst_pct)
            )
            if intra_state:
                line_cgst = line_tax_paise // 2
                line_sgst = line_tax_paise - line_cgst
            else:
                line_igst = line_tax_paise

        taxable_value_paise = line_total_paise - line_tax_paise
        tax_inclusive_total += line_tax_paise
        cgst_total += line_cgst
        sgst_total += line_sgst
        igst_total += line_igst

        handling = product.handling or []
        if "chilled" in handling or "frozen" in handling:
            cold = True
        if "two_person" in handling:
            two_person_count += 1
        elif "heavy" in handling:
            heavy_units += math.ceil(float(qty))

        # Round 3B: HyperMart no longer charges an installation fee on new quotes;
        # brand-authorised installation is included free and tracked via installation_requests.

        quoted_lines.append(
            {
                "skuCode": sku.sku_code,
                "productCode": product.product_code,
                "name": product.name,
                "qty": 1 if sku.sold_by_weight else (float(qty) if qty != int(qty) else int(qty)),
                "soldByWeight": sku.sold_by_weight,
                "weightGrams": weight_grams,
                "unitMrpPaise": pr.mrp_paise,
                "unitPricePaise": pr.price_paise,
                "unitMemberPricePaise": pr.member_price_paise,
                "unitFinalPricePaise": pr.final_price_paise,
                "appliedOfferCode": pr.winning_offer.offer_code if pr.winning_offer else None,
                "appliedOfferLabel": pr.winning_offer.label if pr.winning_offer else None,
                "winningOfferId": str(pr.winning_offer.id) if pr.winning_offer else None,
                "dealQty": deal_qty,
                "normalQty": normal_qty,
                "dealSplitNote": deal_split_note,
                "lineMrpPaise": line_mrp_paise,
                "lineTotalPaise": line_total_paise,
                "discountPaise": max(0, line_mrp_paise - line_total_paise),
                "gstRatePct": gst_pct,
                "taxableValuePaise": taxable_value_paise,
                "taxAmountPaise": line_tax_paise,
                "cgstPaise": line_cgst,
                "sgstPaise": line_sgst,
                "igstPaise": line_igst,
            }
        )

    threshold = (
        int(del_rules["memberFreeDeliveryThresholdPaise"])
        if is_member
        else int(del_rules["freeDeliveryThresholdPaise"])
    )
    base_band_fees = del_rules["baseFeeByBandPaise"]
    delivery_fee = (
        0
        if not quoted_lines or items_total >= threshold
        else int(base_band_fees.get(distance_band, base_band_fees.get("A", 2900)))
    )
    cold_chain_fee = int(del_rules["coldChainFeePaise"]) if cold else 0
    heavy_fee = heavy_units * int(del_rules["heavyItemFeePaise"])
    cod_fee = int(cod_rules["feePaise"]) if cod else 0
    gift_wrap_fee = 0 if not gift_wrap else (0 if is_member else int(del_rules["giftWrapFeePaise"]))

    sample_credit_paise = 0
    sample_credit_notes: list[str] = []
    if customer_id is not None and quoted_lines:
        from app.services.beauty_real_service import apply_sample_credits_to_quote

        sample_credit_paise, sample_credit_notes = await apply_sample_credits_to_quote(
            db, customer_id=customer_id, quoted_lines=quoted_lines, today=now.date()
        )

    total_paise = max(
        0,
        items_total
        - sample_credit_paise
        + delivery_fee
        + cold_chain_fee
        + heavy_fee
        + cod_fee
        + gift_wrap_fee
        + installation_fee,
    )

    return {
        "cityCode": resolved_city,
        "warehouseCode": warehouse_code,
        "intraState": intra_state,
        "lines": quoted_lines,
        "summary": {
            "itemsTotalPaise": items_total,
            "mrpTotalPaise": mrp_total,
            "discountPaise": max(0, mrp_total - items_total),
            "memberSavingPaise": max(0, non_member_total - items_total),
            "deliveryFeePaise": delivery_fee,
            "coldChainFeePaise": cold_chain_fee,
            "heavyFeePaise": heavy_fee,
            "twoPersonFeePaise": 0,
            "twoPersonWaived": two_person_count > 0,
            "codFeePaise": cod_fee,
            "giftWrapFeePaise": gift_wrap_fee,
            "installationFeePaise": installation_fee,
            "sampleCreditPaise": sample_credit_paise,
            "sampleCreditNotes": sample_credit_notes,
            "taxInclusivePaise": tax_inclusive_total,
            "cgstPaise": cgst_total,
            "sgstPaise": sgst_total,
            "igstPaise": igst_total,
            "totalPaise": total_paise,
            "freeDeliveryThresholdPaise": threshold,
            "freeDeliveryGapPaise": max(0, threshold - items_total),
            "belowMinimumPaise": max(0, int(del_rules["smallOrderMinimumPaise"]) - items_total),
        },
    }
