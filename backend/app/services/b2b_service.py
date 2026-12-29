"""Round 3A Part 3: Business (B2B) accounts, GSTIN mod-36 validation, and quote-only bulk orders."""

from __future__ import annotations

import json
import re
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID, uuid4

from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.time import IST
from app.models.b2b import B2bQuote, B2bQuoteEvent, BusinessAccount
from app.models.catalogue import Price, Product, Sku
from app.models.checkout_v2 import CheckoutSession
from app.models.governance import AuditLog
from app.models.identity import Customer, CustomerAddress
from app.models.inventory import StockLevel
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.pricing_engine import get_effective_settings

_GSTIN_RE = re.compile(r"^(\d{2})([A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])$")
_MOD36_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"


def _fmt_rs(paise: int) -> str:
    return f"{paise // 100:,}" if paise % 100 == 0 else f"{paise / 100:,.2f}"


def validate_gstin(raw: str) -> tuple[str, str]:
    """Validate 15-char Indian GSTIN regex, state code (01-38), and mod-36 checksum."""
    gstin = re.sub(r"\s+", "", raw or "").upper()
    m = _GSTIN_RE.match(gstin)
    if not m:
        raise AppError("INVALID_GSTIN", "GSTIN format is invalid", http_status=422)
    state_code = m.group(1)
    if not (1 <= int(state_code) <= 38):
        raise AppError("INVALID_GSTIN", "GSTIN state code is invalid", http_status=422)

    total = 0
    for idx, ch in enumerate(gstin[:14]):
        val = _MOD36_CHARS.index(ch)
        factor = 1 if idx % 2 == 0 else 2
        prod = val * factor
        total += (prod // 36) + (prod % 36)
    check_idx = (36 - (total % 36)) % 36
    if gstin[14] != _MOD36_CHARS[check_idx]:
        raise AppError("INVALID_GSTIN", "GSTIN checksum failed", http_status=422)
    return gstin, state_code


def mask_gstin_pan(gstin: str) -> str:
    if len(gstin) != 15:
        return gstin
    return gstin[:2] + "••••••••••" + gstin[12:]


def _serialize_account(ba: BusinessAccount, *, mask_pan: bool = False) -> dict[str, Any]:
    return {
        "id": str(ba.id),
        "accountCode": ba.account_code,
        "gstin": mask_gstin_pan(ba.gstin) if mask_pan else ba.gstin,
        "legalName": ba.legal_name,
        "tradeName": ba.trade_name,
        "billingAddress": ba.billing_address,
        "stateCode": ba.state_code,
        "contactName": ba.contact_name,
        "contactPhone": ba.contact_phone,
        "docKey": ba.doc_key,
        "status": ba.status,
        "reviewedBy": ba.reviewed_by,
        "reviewedAt": ba.reviewed_at.isoformat() if ba.reviewed_at else None,
        "rejectReason": ba.reject_reason,
        "createdAt": ba.created_at.isoformat(),
    }


def _serialize_quote(q: B2bQuote, events: list[B2bQuoteEvent] | None = None) -> dict[str, Any]:
    priced_total = 0
    normal_total = 0
    for ln in q.priced_lines or []:
        qty = int(ln.get("qty", 0))
        priced_total += int(ln.get("unitPricePaise", 0)) * qty
        normal_total += int(ln.get("normalUnitPricePaise", 0)) * qty
    return {
        "id": str(q.id),
        "quoteCode": q.quote_code,
        "businessAccountId": str(q.business_account_id),
        "status": q.status,
        "requestedLines": q.requested_lines,
        "preferredDate": q.preferred_date.isoformat() if q.preferred_date else None,
        "deliveryAddressId": str(q.delivery_address_id) if q.delivery_address_id else None,
        "customerNote": q.customer_note,
        "pricedLines": q.priced_lines,
        "deliveryFeePaise": q.delivery_fee_paise,
        "pricedTotalPaise": priced_total + q.delivery_fee_paise if q.priced_lines else None,
        "totalSavingPaise": max(0, normal_total - priced_total) if q.priced_lines else 0,
        "staffNote": q.staff_note,
        "pricedBy": q.priced_by,
        "pricedAt": q.priced_at.isoformat() if q.priced_at else None,
        "validUntil": q.valid_until.isoformat() if q.valid_until else None,
        "acceptedAt": q.accepted_at.isoformat() if q.accepted_at else None,
        "orderId": str(q.order_id) if q.order_id else None,
        "createdAt": q.created_at.isoformat(),
        "events": [
            {
                "event": ev.event,
                "actorType": ev.actor_type,
                "actorId": ev.actor_id,
                "note": ev.note,
                "at": ev.created_at.isoformat(),
            }
            for ev in (events or [])
        ],
    }


async def apply_business_account(
    db: AsyncSession,
    redis: Redis,
    *,
    customer: Customer,
    gstin: str,
    legal_name: str,
    trade_name: str | None,
    billing_address: dict[str, Any],
    contact_name: str,
    contact_phone: str,
    doc_key: str | None,
    now: datetime,
) -> dict[str, Any]:
    norm_gstin, state_code = validate_gstin(gstin)
    existing = await db.scalar(
        select(BusinessAccount).where(BusinessAccount.customer_id == customer.id)
    )
    if existing is not None:
        if existing.status in ("pending", "approved"):
            raise AppError(
                "ALREADY_EXISTS",
                f"Business account already {existing.status}",
                http_status=409,
            )
        # Re-apply when rejected
        existing.gstin = norm_gstin
        existing.state_code = state_code
        existing.legal_name = legal_name.strip()
        existing.trade_name = trade_name.strip() if trade_name else None
        existing.billing_address = billing_address
        existing.contact_name = contact_name.strip()
        existing.contact_phone = contact_phone.strip()
        existing.doc_key = doc_key
        existing.status = "pending"
        existing.reject_reason = None
        ba = existing
    else:
        dup_gstin = await db.scalar(
            select(BusinessAccount).where(
                BusinessAccount.gstin == norm_gstin, BusinessAccount.status == "approved"
            )
        )
        if dup_gstin is not None:
            raise AppError(
                "GSTIN_IN_USE",
                "An approved business account already uses this GSTIN",
                http_status=409,
            )
        acode = await next_business_code(db, "BA", pad=5)
        ba = BusinessAccount(
            account_code=acode,
            customer_id=customer.id,
            gstin=norm_gstin,
            legal_name=legal_name.strip(),
            trade_name=trade_name.strip() if trade_name else None,
            billing_address=billing_address,
            state_code=state_code,
            contact_name=contact_name.strip(),
            contact_phone=contact_phone.strip(),
            doc_key=doc_key,
            status="pending",
        )
        db.add(ba)

    cfg = await get_effective_settings(db, redis)
    sla_h = int((cfg.get("b2b") or {}).get("approvalSlaHours", 24))
    await enqueue_event(
        db,
        event_type="b2b_application_received",
        recipient_type="customer",
        recipient_id=notification_target_for_customer(customer),
        entity_code=ba.account_code,
        link="/account/business",
        data={"hours": sla_h},
        channels=("in_app", "email"),
        dedupe_key=f"b2b.app:{ba.account_code}:{now.date().isoformat()}",
        at=now,
    )
    await db.flush()
    return _serialize_account(ba)


async def decide_business_account(
    db: AsyncSession,
    *,
    account_id: UUID,
    action: str,
    reason: str | None,
    staff_id: str,
    now: datetime,
) -> dict[str, Any]:
    ba = await db.scalar(
        select(BusinessAccount).where(BusinessAccount.id == account_id).with_for_update()
    )
    if ba is None:
        raise AppError("NOT_FOUND", "Business account not found", http_status=404)
    customer = await db.scalar(select(Customer).where(Customer.id == ba.customer_id))
    assert customer is not None

    if action == "approve":
        ba.status = "approved"
        ba.reject_reason = None
        ba.reviewed_by = staff_id
        ba.reviewed_at = now
        await enqueue_event(
            db,
            event_type="b2b_application_approved",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(customer),
            entity_code=ba.account_code,
            link="/account/business",
            data={},
            channels=("in_app", "email"),
            dedupe_key=f"b2b.approved:{ba.account_code}",
            at=now,
        )
    elif action == "reject":
        if not reason or not reason.strip():
            raise AppError("REASON_REQUIRED", "Rejection reason is required", http_status=422)
        ba.status = "rejected"
        ba.reject_reason = reason.strip()
        ba.reviewed_by = staff_id
        ba.reviewed_at = now
        await enqueue_event(
            db,
            event_type="b2b_application_rejected",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(customer),
            entity_code=ba.account_code,
            link="/account/business",
            data={"reason": ba.reject_reason},
            channels=("in_app", "email"),
            dedupe_key=f"b2b.rejected:{ba.account_code}:{now.timestamp()}",
            at=now,
        )
    elif action == "suspend":
        ba.status = "suspended"
        ba.reject_reason = reason.strip() if reason else "Suspended"
        ba.reviewed_by = staff_id
        ba.reviewed_at = now
        # Cancel open quotes
        open_qs = (
            await db.scalars(
                select(B2bQuote).where(
                    B2bQuote.business_account_id == ba.id,
                    B2bQuote.status.in_(("requested", "priced")),
                )
            )
        ).all()
        for q in open_qs:
            q.status = "cancelled"
            db.add(
                B2bQuoteEvent(
                    quote_id=q.id,
                    event="cancelled",
                    actor_type="staff",
                    actor_id=staff_id,
                    note="Business account suspended",
                )
            )
    else:
        raise AppError("INVALID_ACTION", "Invalid action", http_status=422)

    db.add(
        AuditLog(
            audit_code=f"AUD-{uuid4().hex[:10].upper()}",
            source="real",
            actor_id=staff_id,
            actor_role="staff",
            action=f"b2b.account_{action}",
            entity="business_account",
            entity_code=ba.account_code,
            after_state=json.dumps({"status": ba.status, "reason": ba.reject_reason}),
            reason=ba.reject_reason,
        )
    )
    await db.flush()
    return _serialize_account(ba, mask_pan=True)


async def request_quote(
    db: AsyncSession,
    *,
    customer: Customer,
    lines: list[dict[str, Any]],
    preferred_date: date | None,
    delivery_address_id: UUID | None,
    customer_note: str | None,
    source_quote_id: UUID | None = None,
    now: datetime,
) -> dict[str, Any]:
    ba = await db.scalar(select(BusinessAccount).where(BusinessAccount.customer_id == customer.id))
    if ba is None or ba.status != "approved":
        raise AppError(
            "B2B_NOT_APPROVED",
            "An approved business account is required to request quotes",
            http_status=403,
        )
    if not lines:
        raise AppError(
            "EMPTY_QUOTE", "Add at least one product to request a quote", http_status=422
        )

    enriched: list[dict[str, Any]] = []
    for ln in lines:
        sku = None
        if ln.get("skuId"):
            sku = await db.scalar(select(Sku).where(Sku.id == UUID(str(ln["skuId"]))))
        elif ln.get("skuCode"):
            sku = await db.scalar(select(Sku).where(Sku.sku_code == str(ln["skuCode"])))
        if sku is None:
            raise AppError("NOT_FOUND", "SKU not found", http_status=404)
        prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
        price_row = await db.scalar(select(Price).where(Price.sku_id == sku.id))
        avail = (
            await db.scalar(
                select(func.coalesce(func.sum(StockLevel.on_hand - StockLevel.reserved), 0)).where(
                    StockLevel.sku_id == sku.id
                )
            )
            or 0
        )
        enriched.append(
            {
                "skuId": str(sku.id),
                "skuCode": sku.sku_code,
                "name": prod.name if prod else sku.sku_code,
                "qty": int(ln["qty"]),
                "note": ln.get("note"),
                "normalUnitPricePaise": int(price_row.price_paise) if price_row else 0,
                "stockAvailable": max(0, int(avail)),
            }
        )

    today_str = now.astimezone(IST).strftime("%y%m%d")
    qcode = await next_business_code(db, f"QT-{today_str}", pad=4)
    quote = B2bQuote(
        quote_code=qcode,
        business_account_id=ba.id,
        status="requested",
        requested_lines=enriched,
        preferred_date=preferred_date,
        delivery_address_id=delivery_address_id,
        customer_note=customer_note,
        source_quote_id=source_quote_id,
    )
    db.add(quote)
    await db.flush()
    db.add(
        B2bQuoteEvent(
            quote_id=quote.id,
            event="requested",
            actor_type="customer",
            actor_id=customer.customer_code,
            note=customer_note,
        )
    )
    await db.flush()
    return _serialize_quote(quote)


async def price_and_send_quote(
    db: AsyncSession,
    redis: Redis,
    *,
    quote_code: str,
    priced_lines: list[dict[str, Any]],
    delivery_fee_paise: int,
    staff_note: str | None,
    send_now: bool,
    staff_id: str,
    now: datetime,
) -> dict[str, Any]:
    quote = await db.scalar(
        select(B2bQuote).where(B2bQuote.quote_code == quote_code).with_for_update()
    )
    if quote is None:
        raise AppError("NOT_FOUND", "Quote not found", http_status=404)
    if quote.status not in ("requested", "priced"):
        raise AppError("INVALID_STATE", f"Quote is {quote.status}", http_status=409)

    req_by_sku = {ln["skuId"]: ln for ln in quote.requested_lines}
    normalized_lines: list[dict[str, Any]] = []
    for pl in priced_lines:
        sid = str(pl["skuId"])
        req = req_by_sku.get(sid, {})
        normal_p = int(req.get("normalUnitPricePaise") or pl.get("normalUnitPricePaise") or 0)
        unit_p = int(pl["unitPricePaise"])
        if normal_p > 0 and unit_p > normal_p:
            raise AppError(
                "INVALID_PRICE",
                "Quoted unit price cannot exceed normal price",
                http_status=422,
            )
        normalized_lines.append(
            {
                "skuId": sid,
                "skuCode": req.get("skuCode", pl.get("skuCode", "")),
                "name": req.get("name", pl.get("name", "")),
                "qty": int(pl.get("qty") or req.get("qty") or 1),
                "unitPricePaise": unit_p,
                "normalUnitPricePaise": normal_p,
            }
        )

    cfg = await get_effective_settings(db, redis)
    valid_days = int((cfg.get("b2b") or {}).get("quoteValidDays", 3))
    valid_day_ist = now.astimezone(IST).date() + timedelta(days=valid_days)
    valid_until = datetime.combine(valid_day_ist, time(23, 59, 59), tzinfo=IST).astimezone(UTC)

    quote.priced_lines = normalized_lines
    quote.delivery_fee_paise = max(0, delivery_fee_paise)
    quote.staff_note = staff_note
    quote.priced_by = staff_id
    quote.priced_at = now
    quote.valid_until = valid_until

    if send_now:
        quote.status = "priced"
        db.add(
            B2bQuoteEvent(
                quote_id=quote.id,
                event="priced",
                actor_type="staff",
                actor_id=staff_id,
                note=staff_note,
            )
        )
        ba = await db.scalar(
            select(BusinessAccount).where(BusinessAccount.id == quote.business_account_id)
        )
        if ba is not None:
            cust = await db.scalar(select(Customer).where(Customer.id == ba.customer_id))
            if cust is not None:
                total_p = (
                    sum(ln["unitPricePaise"] * ln["qty"] for ln in normalized_lines)
                    + quote.delivery_fee_paise
                )
                await enqueue_event(
                    db,
                    event_type="b2b_quote_priced",
                    recipient_type="customer",
                    recipient_id=notification_target_for_customer(cust),
                    entity_code=quote.quote_code,
                    link="/account/business",
                    data={
                        "code": quote.quote_code,
                        "total": _fmt_rs(total_p),
                        "validUntil": valid_until.astimezone(IST).strftime("%d %b %I:%M %p IST"),
                    },
                    channels=("in_app", "email"),
                    dedupe_key=f"b2b.priced:{quote.quote_code}",
                    at=now,
                )

    db.add(
        AuditLog(
            audit_code=f"AUD-{uuid4().hex[:10].upper()}",
            source="real",
            actor_id=staff_id,
            actor_role="staff",
            action="b2b.quote_priced" if not send_now else "b2b.quote_sent",
            entity="b2b_quote",
            entity_code=quote.quote_code,
            after_state=json.dumps(
                {"deliveryFeePaise": quote.delivery_fee_paise, "status": quote.status}
            ),
        )
    )
    await db.flush()
    return _serialize_quote(quote)


async def accept_quote(
    db: AsyncSession,
    *,
    customer: Customer,
    quote_code: str,
    now: datetime,
) -> dict[str, Any]:
    ba = await db.scalar(select(BusinessAccount).where(BusinessAccount.customer_id == customer.id))
    if ba is None:
        raise AppError("NOT_FOUND", "Quote not found", http_status=404)
    if ba.status != "approved":
        raise AppError("B2B_NOT_APPROVED", "Business account is not approved", http_status=403)
    quote = await db.scalar(
        select(B2bQuote)
        .where(B2bQuote.quote_code == quote_code, B2bQuote.business_account_id == ba.id)
        .with_for_update()
    )
    if quote is None:
        raise AppError("NOT_FOUND", "Quote not found", http_status=404)
    if quote.status != "priced":
        raise AppError(
            "INVALID_STATE", f"Quote cannot be accepted ({quote.status})", http_status=409
        )
    if quote.valid_until and quote.valid_until <= now:
        quote.status = "expired"
        raise AppError("QUOTE_EXPIRED", "This quote has expired", http_status=409)

    items_snap: list[dict[str, Any]] = []
    q_lines_out: list[dict[str, Any]] = []
    items_total = 0
    mrp_total = 0

    for pl in quote.priced_lines or []:
        sku = await db.scalar(select(Sku).where(Sku.id == UUID(str(pl["skuId"]))))
        if sku is None:
            raise AppError(
                "OUT_OF_STOCK", "Item unavailable — ask staff to re-price", http_status=409
            )
        avail = (
            await db.scalar(
                select(func.coalesce(func.sum(StockLevel.on_hand - StockLevel.reserved), 0)).where(
                    StockLevel.sku_id == sku.id
                )
            )
            or 0
        )
        qty = int(pl["qty"])
        if int(avail) < qty:
            raise AppError(
                "OUT_OF_STOCK",
                f"{pl.get('name', sku.sku_code)} is out of stock — ask staff to re-price",
                http_status=409,
            )
        prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
        unit_p = int(pl["unitPricePaise"])
        norm_p = int(pl.get("normalUnitPricePaise") or unit_p)
        line_tot = unit_p * qty
        items_total += line_tot
        mrp_total += norm_p * qty
        items_snap.append(
            {
                "skuId": str(sku.id),
                "skuCode": sku.sku_code,
                "productId": str(sku.product_id),
                "productCode": prod.product_code if prod else "",
                "slug": prod.slug if prod else "",
                "name": prod.name if prod else sku.sku_code,
                "department": prod.department if prod else "food",
                "soldByWeight": False,
                "qty": qty,
                "handling": (prod.handling if prod else []) or [],
                "quotedUnitPricePaise": unit_p,
            }
        )
        q_lines_out.append(
            {
                "skuCode": sku.sku_code,
                "productCode": prod.product_code if prod else "",
                "name": prod.name if prod else sku.sku_code,
                "qty": qty,
                "unitMrpPaise": norm_p,
                "unitPricePaise": unit_p,
                "unitFinalPricePaise": unit_p,
                "lineMrpPaise": norm_p * qty,
                "lineTotalPaise": line_tot,
                "discountPaise": max(0, (norm_p - unit_p) * qty),
            }
        )

    addr_id = quote.delivery_address_id
    if addr_id is None:
        addr = await db.scalar(
            select(CustomerAddress)
            .where(CustomerAddress.customer_id == customer.id)
            .order_by(CustomerAddress.is_default.desc())
        )
        addr_id = addr.id if addr else None

    del_fee = int(quote.delivery_fee_paise)
    total_paise = items_total + del_fee
    quote_json = {
        "cityCode": "cbe",
        "warehouseCode": "wh-cbe-01",
        "lines": q_lines_out,
        "summary": {
            "itemsTotalPaise": items_total,
            "mrpTotalPaise": mrp_total,
            "discountPaise": max(0, mrp_total - items_total),
            "memberSavingPaise": 0,
            "deliveryFeePaise": del_fee,
            "coldChainFeePaise": 0,
            "heavyFeePaise": 0,
            "codFeePaise": 0,
            "giftWrapFeePaise": 0,
            "installationFeePaise": 0,
            "taxInclusivePaise": 0,
            "offerDiscountPaise": 0,
            "creditsAppliedPaise": 0,
            "walletAvailablePaise": 0,
            "totalPaise": total_paise,
            "freeDeliveryThresholdPaise": 0,
            "freeDeliveryGapPaise": 0,
            "belowMinimumPaise": 0,
        },
        "codEligible": False,
        "codBlockedReason": "Cash on Delivery is not available for business quote orders",
        "bankTransferAllowed": True,
        "bankTransferReason": None,
        "changes": [],
    }

    scode = await next_business_code(db, "CS", pad=6)
    sess = CheckoutSession(
        session_code=scode,
        customer_id=customer.id,
        source="quote",
        quote_id=quote.id,
        status="open",
        items_json=items_snap,
        address_id=addr_id,
        slot_date=quote.preferred_date or (now.astimezone(IST).date() + timedelta(days=1)),
        slot_code="s-07",
        payment_method="bank_transfer",
        quote_json=quote_json,
        quote_version=1,
    )
    db.add(sess)
    quote.status = "accepted"
    quote.accepted_at = now
    db.add(
        B2bQuoteEvent(
            quote_id=quote.id,
            event="accepted",
            actor_type="customer",
            actor_id=customer.customer_code,
            note=f"Checkout session {scode} created",
        )
    )
    await db.flush()
    return {"sessionCode": sess.session_code, "quoteCode": quote.quote_code}


async def expire_b2b_quotes_in_session(
    db: AsyncSession, *, now: datetime | None = None
) -> dict[str, int]:
    now = now or datetime.now(UTC)
    rows = (
        await db.scalars(
            select(B2bQuote)
            .where(B2bQuote.status == "priced", B2bQuote.valid_until <= now)
            .with_for_update(skip_locked=True)
        )
    ).all()
    expired = 0
    for q in rows:
        q.status = "expired"
        db.add(
            B2bQuoteEvent(
                quote_id=q.id,
                event="expired",
                actor_type="system",
                actor_id="system",
                note="Quote validity ended",
            )
        )
        ba = await db.scalar(
            select(BusinessAccount).where(BusinessAccount.id == q.business_account_id)
        )
        if ba is not None:
            cust = await db.scalar(select(Customer).where(Customer.id == ba.customer_id))
            if cust is not None:
                await enqueue_event(
                    db,
                    event_type="b2b_quote_expired",
                    recipient_type="customer",
                    recipient_id=notification_target_for_customer(cust),
                    entity_code=q.quote_code,
                    link="/account/business",
                    data={"code": q.quote_code},
                    channels=("in_app", "email"),
                    dedupe_key=f"b2b.expired:{q.quote_code}",
                    at=now,
                )
        expired += 1
    await db.flush()
    return {"expired": expired}
