from __future__ import annotations

import hashlib
import io
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.exchange import (
    ExchangeDeduction,
    ExchangeHandoverReceipt,
    ExchangeQuote,
    ExchangeRateCard,
)
from app.models.identity import Customer
from app.models.orders import Order
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.realtime import publish_realtime_event

EXCHANGE_QUOTE_TTL_HOURS = 48


def luhn_valid_imei(imei: str) -> bool:
    digits = [int(ch) for ch in imei.strip() if ch.isdigit()]
    if len(digits) != 15 or len(imei.strip()) != 15:
        return False
    total = 0
    for idx, d in enumerate(digits):
        if idx % 2 == 1:
            doubled = d * 2
            total += doubled - 9 if doubled > 9 else doubled
        else:
            total += d
    return total % 10 == 0


async def list_rate_cards_and_deductions(db: AsyncSession) -> dict[str, Any]:
    cards = list(
        (
            await db.scalars(
                select(ExchangeRateCard)
                .where(ExchangeRateCard.active.is_(True))
                .order_by(ExchangeRateCard.brand, ExchangeRateCard.model)
            )
        ).all()
    )
    deds = list(
        (
            await db.scalars(
                select(ExchangeDeduction).where(ExchangeDeduction.active.is_(True))
            )
        ).all()
    )
    return {
        "rateCards": [
            {
                "id": str(c.id),
                "brand": c.brand,
                "model": c.model,
                "storage": c.storage,
                "baseValuePaise": c.base_value_paise,
                "minValuePaise": c.min_value_paise,
            }
            for c in cards
        ],
        "deductions": [
            {
                "code": d.code,
                "questionKey": d.question_key,
                "optionKey": d.option_key,
                "label": d.label,
                "deductionPct": d.deduction_pct,
                "deductionPaise": d.deduction_paise,
                "rejectTradeIn": d.reject_trade_in,
            }
            for d in deds
        ],
    }


async def create_exchange_quote(
    db: AsyncSession,
    *,
    customer_id: UUID,
    brand: str,
    model: str,
    storage: str,
    imei: str,
    answers: dict[str, str],
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    clean_imei = imei.strip()
    if not luhn_valid_imei(clean_imei):
        raise AppError("INVALID_IMEI", "Enter a valid 15-digit IMEI number.", http_status=422)

    card = await db.scalar(
        select(ExchangeRateCard).where(
            ExchangeRateCard.brand == brand,
            ExchangeRateCard.model == model,
            ExchangeRateCard.storage == storage,
            ExchangeRateCard.active.is_(True),
        )
    )
    if card is None:
        raise AppError("NOT_FOUND", "Phone model not found in exchange rate cards.", 404)

    ded_rows = list(
        (
            await db.scalars(
                select(ExchangeDeduction).where(ExchangeDeduction.active.is_(True))
            )
        ).all()
    )
    ded_map = {(d.question_key, d.option_key): d for d in ded_rows}

    total_ded = 0
    breakdown: list[dict[str, Any]] = []
    for q_key, opt_key in answers.items():
        d = ded_map.get((q_key, opt_key))
        if d is None:
            continue
        if d.reject_trade_in:
            raise AppError(
                "EXCHANGE_INELIGIBLE",
                f"Device is not eligible for exchange: {d.label}",
                http_status=422,
            )
        amt = int((card.base_value_paise * d.deduction_pct) // 100) + int(d.deduction_paise)
        total_ded += amt
        breakdown.append({"question": q_key, "label": d.label, "deductionPaise": amt})

    quoted = max(int(card.min_value_paise), int(card.base_value_paise) - total_ded)
    quote_code = await next_business_code(db, "EXQ", pad=5)
    imei_hash = hashlib.sha256(clean_imei.encode("utf-8")).hexdigest()
    expires_at = now + timedelta(hours=EXCHANGE_QUOTE_TTL_HOURS)

    row = ExchangeQuote(
        quote_code=quote_code,
        customer_id=customer_id,
        brand=card.brand,
        model=card.model,
        storage=card.storage,
        imei_last4=clean_imei[-4:],
        imei_hash=imei_hash,
        answers_json=answers,
        quoted_paise=quoted,
        status="quoted",
        expires_at=expires_at,
    )
    db.add(row)
    await db.flush()
    return {
        "quoteCode": row.quote_code,
        "brand": row.brand,
        "model": row.model,
        "storage": row.storage,
        "imeiLast4": row.imei_last4,
        "baseValuePaise": card.base_value_paise,
        "quotedPaise": row.quoted_paise,
        "breakdown": breakdown,
        "status": row.status,
        "expiresAt": row.expires_at.isoformat(),
    }


async def rider_inspect_exchange(
    db: AsyncSession,
    redis: Redis,
    *,
    order_code: str,
    actor_id: str,
    condition_match: bool,
    revised_paise: int | None,
    reason: str | None,
    imei_last4: str | None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    q = await db.scalar(
        select(ExchangeQuote)
        .where(ExchangeQuote.order_code == order_code)
        .with_for_update()
    )
    if q is None:
        raise AppError("NOT_FOUND", "No exchange quote linked to this order", http_status=404)
    if imei_last4 and imei_last4.strip() != q.imei_last4:
        raise AppError(
            "IMEI_MISMATCH",
            f"IMEI last-4 mismatch (expected {q.imei_last4})",
            http_status=422,
        )

    if condition_match:
        q.status = "inspected_match"
        q.revised_paise = q.quoted_paise
    else:
        if revised_paise is None or revised_paise < 0:
            raise AppError("VALIDATION_ERROR", "Revised exchange value is required", 422)
        q.status = "revised_pending"
        q.revised_paise = revised_paise
        q.revision_reason = reason or "Doorstep condition differed from quote"
        cust = await db.scalar(select(Customer).where(Customer.id == q.customer_id))
        if cust is not None:
            await enqueue_event(
                db,
                event_type="exchange.revised",
                recipient_type="customer",
                recipient_id=notification_target_for_customer(cust),
                entity_code=q.quote_code,
                link=f"/orders/{order_code}",
                data={
                    "quoteCode": q.quote_code,
                    "quotedPaise": q.quoted_paise,
                    "revisedPaise": revised_paise,
                    "reason": q.revision_reason,
                },
                channels=("in_app",),
                dedupe_key=f"exchange.revised:{q.quote_code}",
                at=now,
            )
            await publish_realtime_event(
                redis,
                event="exchange.revised",
                customer_code=cust.customer_code,
                order_code=order_code,
                extra={"quoteCode": q.quote_code, "revisedPaise": revised_paise},
            )
    await db.flush()
    return {
        "quoteCode": q.quote_code,
        "status": q.status,
        "quotedPaise": q.quoted_paise,
        "revisedPaise": q.revised_paise,
    }


async def customer_decide_revised_exchange(
    db: AsyncSession,
    *,
    customer_id: UUID,
    quote_code: str,
    accept: bool,
) -> dict[str, Any]:
    q = await db.scalar(
        select(ExchangeQuote)
        .where(ExchangeQuote.quote_code == quote_code, ExchangeQuote.customer_id == customer_id)
        .with_for_update()
    )
    if q is None:
        raise AppError("NOT_FOUND", "Exchange quote not found", http_status=404)
    if q.status != "revised_pending":
        raise AppError("INVALID_STATE", f"Quote is in status {q.status}", http_status=409)

    diff = max(0, q.quoted_paise - int(q.revised_paise or 0))
    if accept:
        q.status = "customer_accepted"
    else:
        q.status = "customer_rejected"
        diff = q.quoted_paise

    if q.order_code and diff > 0:
        order = await db.scalar(
            select(Order).where(Order.order_code == q.order_code).with_for_update()
        )
        if order is not None:
            order.final_payable_paise = int(order.final_payable_paise) + diff

    await db.flush()
    return {
        "quoteCode": q.quote_code,
        "status": q.status,
        "differenceAddedPaise": diff,
    }


async def complete_exchange_handover(
    db: AsyncSession,
    *,
    order_code: str,
    actor_id: str,
    reset_checklist: dict[str, bool],
    photo_keys: list[str],
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    if not (
        reset_checklist.get("factoryReset")
        and reset_checklist.get("findMyOff")
        and reset_checklist.get("simRemoved")
    ):
        raise AppError(
            "RESET_CHECKLIST_INCOMPLETE",
            "Confirm factory reset, Find My/Google lock off, and SIM removed before handover.",
            http_status=422,
        )
    q = await db.scalar(
        select(ExchangeQuote).where(ExchangeQuote.order_code == order_code).with_for_update()
    )
    if q is None:
        raise AppError("NOT_FOUND", "No exchange quote for this order", http_status=404)

    receipt_code = await next_business_code(db, "EXR", pad=5)
    rec = ExchangeHandoverReceipt(
        receipt_code=receipt_code,
        quote_id=q.id,
        order_code=order_code,
        partner_id=actor_id,
        reset_checklist_json=reset_checklist,
        photo_keys=photo_keys,
        imei_verified=True,
        signed_at=now,
    )
    db.add(rec)
    q.status = "handed_over"
    await db.flush()
    return {
        "receiptCode": rec.receipt_code,
        "quoteCode": q.quote_code,
        "status": q.status,
    }


def render_exchange_receipt_pdf(
    *, receipt: ExchangeHandoverReceipt, quote: ExchangeQuote, customer_name: str
) -> bytes:
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    y = 800
    c.setFont("Helvetica-Bold", 15)
    c.drawString(48, y, f"HyperMart Phone Exchange Handover Receipt - {receipt.receipt_code}")
    y -= 24
    c.setFont("Helvetica", 10)
    val_rs = round((quote.revised_paise or quote.quoted_paise) / 100)
    for line in [
        f"Customer: {customer_name}",
        f"Order Code: {receipt.order_code}",
        f"Quote Code: {quote.quote_code}",
        f"Device: {quote.brand} {quote.model} ({quote.storage})",
        f"IMEI (Last 4): ****{quote.imei_last4}",
        f"Final Exchange Credit: Rs.{val_rs}",
        "Factory Reset & Activation Lock Cleared: YES",
        f"Collected By Partner: {receipt.partner_id}",
        f"Signed At: {receipt.signed_at.isoformat()}",
    ]:
        c.drawString(48, y, line)
        y -= 18
    c.showPage()
    c.save()
    return buf.getvalue()


async def get_exchange_receipt_pdf_bytes(
    db: AsyncSession, *, customer_id: UUID, receipt_code: str, customer_name: str
) -> bytes:
    rec = await db.scalar(
        select(ExchangeHandoverReceipt).where(
            ExchangeHandoverReceipt.receipt_code == receipt_code
        )
    )
    if rec is None:
        raise AppError("NOT_FOUND", "Receipt not found", http_status=404)
    q = await db.scalar(
        select(ExchangeQuote).where(
            ExchangeQuote.id == rec.quote_id, ExchangeQuote.customer_id == customer_id
        )
    )
    if q is None:
        raise AppError("NOT_FOUND", "Receipt not found", http_status=404)
    return render_exchange_receipt_pdf(receipt=rec, quote=q, customer_name=customer_name)


async def expire_exchange_quotes_in_session(
    db: AsyncSession, *, at: datetime | None = None
) -> int:
    now = at or datetime.now(UTC)
    rows = list(
        (
            await db.scalars(
                select(ExchangeQuote).where(
                    ExchangeQuote.status == "quoted",
                    ExchangeQuote.expires_at <= now,
                )
            )
        ).all()
    )
    for r in rows:
        r.status = "expired"
    await db.flush()
    return len(rows)


async def admin_list_exchange_log(db: AsyncSession) -> list[dict[str, Any]]:
    rows = list(
        (
            await db.scalars(
                select(ExchangeQuote).order_by(ExchangeQuote.created_at.desc()).limit(100)
            )
        ).all()
    )
    return [
        {
            "quoteCode": r.quote_code,
            "brand": r.brand,
            "model": r.model,
            "storage": r.storage,
            "imeiLast4": r.imei_last4,
            "quotedPaise": r.quoted_paise,
            "revisedPaise": r.revised_paise,
            "status": r.status,
            "orderCode": r.order_code,
            "createdAt": r.created_at.isoformat(),
        }
        for r in rows
    ]


async def admin_upsert_rate_card(db: AsyncSession, *, data: dict[str, Any]) -> dict[str, Any]:
    existing = await db.scalar(
        select(ExchangeRateCard).where(
            ExchangeRateCard.brand == data["brand"],
            ExchangeRateCard.model == data["model"],
            ExchangeRateCard.storage == data["storage"],
        )
    )
    if existing is None:
        existing = ExchangeRateCard(
            brand=data["brand"],
            model=data["model"],
            storage=data["storage"],
            base_value_paise=int(data["baseValuePaise"]),
            min_value_paise=int(data.get("minValuePaise", 100_000)),
        )
        db.add(existing)
    else:
        existing.base_value_paise = int(data["baseValuePaise"])
        existing.min_value_paise = int(data.get("minValuePaise", existing.min_value_paise))
    await db.flush()
    return {
        "brand": existing.brand,
        "model": existing.model,
        "storage": existing.storage,
        "baseValuePaise": existing.base_value_paise,
    }
