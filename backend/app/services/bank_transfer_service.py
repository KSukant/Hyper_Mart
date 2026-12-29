"""Round 3A Part 1: Bank transfer eligibility, CSV statement import, matching engine, and jobs."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import re
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID, uuid4

from redis.asyncio import Redis
from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.time import IST
from app.models.bank_transfer import (
    BankStatementImport,
    BankStatementLine,
    BankTransferExpectation,
    PaymentMatch,
)
from app.models.governance import AuditLog
from app.models.identity import Customer
from app.models.inventory import StockReservation
from app.models.orders import Order, OrderStatusHistory
from app.models.payments import Payment
from app.models.phone_orders import PaymentLink
from app.models.refunds import Refund
from app.models.wallet import WalletLedger
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.pricing_engine import get_effective_settings

_ORDER_CODE_RE = re.compile(r"\b(HM-\d{6}-\d{4})\b", re.IGNORECASE)
_UTR_PATTERNS = (
    re.compile(r"NEFT[-/ ]?([A-Z0-9]{10,22})", re.IGNORECASE),
    re.compile(r"IMPS[-/ ]?(\d{12})", re.IGNORECASE),
    re.compile(r"RTGS[-/ ]?([A-Z0-9]{16,22})", re.IGNORECASE),
    re.compile(r"UPI/(\d{12})", re.IGNORECASE),
)
_VALID_UTR_RE = re.compile(r"^[A-Z0-9]{12,22}$")


def _fmt_rs(paise: int) -> str:
    return f"{paise // 100:,}" if paise % 100 == 0 else f"{paise / 100:,.2f}"


def _mask_acct(acct: str) -> str:
    s = (acct or "").strip()
    if len(s) <= 4:
        return "••••"
    return "•" * (len(s) - 4) + s[-4:]


async def get_bank_transfer_settings(db: AsyncSession, redis: Redis) -> dict[str, Any]:
    all_cfg = await get_effective_settings(db, redis)
    bt = dict(all_cfg.get("bankTransfer") or {})
    return {
        "enabled": bool(bt.get("enabled", True)),
        "minOrderPaise": int(bt.get("minOrderPaise", 1000000)),
        "holdHours": int(bt.get("holdHours", 24)),
        "accountName": str(bt.get("accountName", "")),
        "accountNumber": str(bt.get("accountNumber", "")),
        "ifsc": str(bt.get("ifsc", "")),
        "bankName": str(bt.get("bankName", "")),
        "branch": str(bt.get("branch", "")),
        "closeMatchDays": int(bt.get("closeMatchDays", 2)),
        "managerApprovalAbovePaise": int(bt.get("managerApprovalAbovePaise", 5000000)),
        "shortfallLinkHours": int(bt.get("shortfallLinkHours", 24)),
        "csvProfiles": bt.get("csvProfiles") or {},
    }


async def is_approved_business_customer(db: AsyncSession, customer_id: UUID) -> bool:
    reg = await db.scalar(text("SELECT to_regclass('public.business_accounts')"))
    if reg is None:
        return False
    row = await db.scalar(
        text(
            "SELECT 1 FROM business_accounts "
            "WHERE customer_id = :cid AND status = 'approved' LIMIT 1"
        ),
        {"cid": customer_id},
    )
    return row is not None


async def check_bank_transfer_eligibility(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    payable_paise: int,
) -> tuple[bool, str | None]:
    cfg = await get_bank_transfer_settings(db, redis)
    if not cfg["enabled"]:
        return False, "Bank transfer is currently unavailable"
    if payable_paise >= cfg["minOrderPaise"]:
        return True, None
    if await is_approved_business_customer(db, customer_id):
        return True, None
    min_rs = _fmt_rs(cfg["minOrderPaise"])
    return False, f"Available for orders above ₹{min_rs} or business accounts"


async def create_expectation_for_order(
    db: AsyncSession,
    redis: Redis,
    *,
    order: Order,
    customer: Customer,
    at: datetime,
) -> BankTransferExpectation:
    cfg = await get_bank_transfer_settings(db, redis)
    hold_until = at + timedelta(hours=cfg["holdHours"])
    order.status = "awaiting_bank_transfer"
    order.payment_method = "bank_transfer"
    order.payment_status = "initiated"
    order.reservation_expires_at = hold_until

    await db.execute(
        update(StockReservation)
        .where(
            StockReservation.order_code == order.order_code,
            StockReservation.released_at.is_(None),
        )
        .values(expires_at=hold_until)
    )

    exp = BankTransferExpectation(
        order_id=order.id,
        reference=order.order_code,
        expected_paise=order.final_payable_paise,
        received_paise=0,
        status="awaiting",
        hold_expires_at=hold_until,
    )
    db.add(exp)
    db.add(
        OrderStatusHistory(
            source="real" if order.source == "phone" else order.source,
            order_id=order.id,
            from_status="placed",
            to_status="awaiting_bank_transfer",
            actor_role="customer",
            actor_id=customer.customer_code,
            note=f"Awaiting bank transfer (ref {order.order_code})",
            at=at,
        )
    )
    await enqueue_event(
        db,
        event_type="bank_transfer_details",
        recipient_type="customer",
        recipient_id=notification_target_for_customer(customer),
        entity_code=order.order_code,
        link=f"/orders/{order.order_code}",
        data={
            "orderCode": order.order_code,
            "code": order.order_code,
            "amount": _fmt_rs(order.final_payable_paise),
            "holdUntil": hold_until.astimezone(IST).strftime("%d %b %I:%M %p IST"),
        },
        channels=("in_app", "email"),
        dedupe_key=f"bt.details:{order.order_code}",
        at=at,
    )
    await db.flush()
    return exp


async def get_customer_bank_transfer(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    order_code: str,
) -> dict[str, Any]:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    exp = await db.scalar(
        select(BankTransferExpectation).where(BankTransferExpectation.order_id == order.id)
    )
    if exp is None:
        raise AppError("NOT_FOUND", "No bank transfer expectation for this order", http_status=404)

    cfg = await get_bank_transfer_settings(db, redis)
    shortfall_pay_path: str | None = None
    if exp.shortfall_link_code:
        pl = await db.scalar(
            select(PaymentLink).where(PaymentLink.link_code == exp.shortfall_link_code)
        )
        if pl is not None and pl.status == "active":
            shortfall_pay_path = f"/pay/{pl.link_code}"

    due_paise = max(0, exp.expected_paise - exp.received_paise)
    overpaid_paise = max(0, exp.received_paise - exp.expected_paise)

    return {
        "orderCode": order.order_code,
        "orderStatus": order.status,
        "reference": exp.reference,
        "expectedPaise": exp.expected_paise,
        "receivedPaise": exp.received_paise,
        "duePaise": due_paise,
        "overpaidPaise": overpaid_paise,
        "status": exp.status,
        "customerUtr": exp.customer_utr,
        "customerUtrAt": exp.customer_utr_at.isoformat() if exp.customer_utr_at else None,
        "holdExpiresAt": exp.hold_expires_at.isoformat(),
        "shortfallLinkCode": exp.shortfall_link_code,
        "shortfallPayPath": shortfall_pay_path,
        "bankDetails": {
            "accountName": cfg["accountName"],
            "accountNumber": cfg["accountNumber"],
            "ifsc": cfg["ifsc"],
            "bankName": cfg["bankName"],
            "branch": cfg["branch"],
        },
    }


async def submit_customer_utr(
    db: AsyncSession,
    *,
    customer_id: UUID,
    order_code: str,
    utr: str,
    now: datetime,
) -> dict[str, Any]:
    norm_utr = re.sub(r"\s+", "", utr or "").upper()
    if not _VALID_UTR_RE.match(norm_utr):
        raise AppError(
            "INVALID_UTR",
            "UTR must be 12 to 22 alphanumeric characters",
            http_status=422,
        )
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    exp = await db.scalar(
        select(BankTransferExpectation)
        .where(BankTransferExpectation.order_id == order.id)
        .with_for_update()
    )
    if exp is None:
        raise AppError("NOT_FOUND", "No bank transfer expectation for this order", http_status=404)
    if exp.status in ("cancelled", "expired"):
        raise AppError("ORDER_CLOSED", "This bank transfer hold has closed", http_status=409)

    exp.customer_utr = norm_utr
    exp.customer_utr_at = now
    await db.flush()
    return {
        "orderCode": order.order_code,
        "customerUtr": exp.customer_utr,
        "customerUtrAt": exp.customer_utr_at.isoformat(),
        "status": exp.status,
    }


def _parse_amount_paise(raw_val: str | None) -> int:
    if not raw_val:
        return 0
    cleaned = re.sub(r"[₹,\s]", "", raw_val.strip())
    if not cleaned or cleaned in ("-", "--"):
        return 0
    try:
        dec = Decimal(cleaned)
    except InvalidOperation:
        return 0
    if dec <= 0:
        return 0
    return int((dec * 100).quantize(Decimal("1")))


def _parse_date(raw_val: str | None) -> date | None:
    if not raw_val:
        return None
    s = raw_val.strip()
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d", "%d/%m/%y", "%d-%m-%y", "%d %b %Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def _pick_col(row: dict[str, Any], candidates: list[str]) -> str | None:
    lower_map = {str(k).strip().lower(): v for k, v in row.items() if k is not None}
    for cand in candidates:
        val = lower_map.get(cand.strip().lower())
        if val is not None and str(val).strip() != "":
            return str(val).strip()
    return None


def _extract_utr(explicit_utr: str | None, narration: str) -> str | None:
    if explicit_utr:
        norm = re.sub(r"\s+", "", explicit_utr).upper()
        if _VALID_UTR_RE.match(norm):
            return norm
    for pat in _UTR_PATTERNS:
        m = pat.search(narration)
        if m:
            cand = re.sub(r"\s+", "", m.group(1)).upper()
            if len(cand) >= 10:
                return cand
    return None


async def _apply_match_to_expectation(
    db: AsyncSession,
    redis: Redis,
    *,
    line: BankStatementLine,
    exp: BankTransferExpectation,
    method: str,
    actor_id: str,
    reason: str | None,
    approved_by: str | None,
    now: datetime,
) -> dict[str, Any]:
    locked_exp = await db.scalar(
        select(BankTransferExpectation)
        .where(BankTransferExpectation.id == exp.id)
        .with_for_update()
    )
    assert locked_exp is not None
    exp = locked_exp
    order = await db.scalar(select(Order).where(Order.id == exp.order_id).with_for_update())
    assert order is not None
    customer = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
    assert customer is not None

    cfg = await get_bank_transfer_settings(db, redis)
    pay_ref = line.utr or f"BSL-{line.dedupe_hash[:16]}"
    existing_pay = await db.scalar(
        select(Payment).where(Payment.order_id == order.id, Payment.reference == pay_ref)
    )
    if existing_pay is None:
        pcode = await next_business_code(db, "PAY", pad=6)
        db.add(
            Payment(
                payment_code=pcode,
                source="real" if order.source == "phone" else order.source,
                order_id=order.id,
                method="bank_transfer",
                amount_paise=line.amount_paise,
                status="successful",
                gateway_order_id="bank_statement",
                gateway_payment_id=pay_ref,
                reference=pay_ref,
            )
        )

    db.add(
        PaymentMatch(
            line_id=line.id,
            expectation_id=exp.id,
            method=method,
            amount_paise=line.amount_paise,
            actor=actor_id,
            reason=reason,
            approved_by=approved_by,
            status="applied",
            created_at=now,
        )
    )

    line.matched_expectation_id = exp.id
    line.status = "auto_matched" if method in ("auto_code", "auto_utr") else "manually_matched"

    # Late or duplicate money on already paid/cancelled/expired order -> wallet credit
    if exp.status in ("paid", "overpaid", "cancelled", "expired"):
        db.add(
            WalletLedger(
                source="real" if order.source == "phone" else order.source,
                customer_id=order.customer_id,
                delta_paise=line.amount_paise,
                reason=f"Bank transfer received after order {order.order_code} closed ({pay_ref})",
                reference_code=order.order_code,
            )
        )
        db.add(
            AuditLog(
                audit_code=f"AUD-{uuid4().hex[:10].upper()}",
                source="real",
                actor_id=actor_id,
                actor_role="staff" if actor_id != "system" else "system",
                action="bank_transfer.late_wallet_credit",
                entity="order",
                entity_code=order.order_code,
                after_state=json.dumps(
                    {
                        "amountPaise": line.amount_paise,
                        "utr": line.utr,
                        "expStatus": exp.status,
                    }
                ),
            )
        )
        await enqueue_event(
            db,
            event_type="bank_transfer_overpaid",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(customer),
            entity_code=order.order_code,
            link="/account",
            data={"code": order.order_code, "extra": _fmt_rs(line.amount_paise)},
            channels=("in_app", "email"),
            dedupe_key=f"bt.late:{line.id}",
            at=now,
        )
        await db.flush()
        return {"expectationStatus": exp.status, "walletCreditedPaise": line.amount_paise}

    exp.received_paise += line.amount_paise

    if exp.received_paise == exp.expected_paise:
        exp.status = "paid"
        order.payment_status = "successful"
        order.status = "confirmed"
        order.reservation_expires_at = None
        db.add(
            OrderStatusHistory(
                source="real" if order.source == "phone" else order.source,
                order_id=order.id,
                from_status="awaiting_bank_transfer",
                to_status="confirmed",
                actor_role="staff" if actor_id != "system" else "system",
                actor_id=actor_id,
                note=f"Bank transfer matched ({pay_ref})",
                at=now,
            )
        )
        await enqueue_event(
            db,
            event_type="bank_transfer_received",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(customer),
            entity_code=order.order_code,
            link=f"/orders/{order.order_code}",
            data={"code": order.order_code, "amount": _fmt_rs(exp.received_paise)},
            channels=("in_app", "email"),
            dedupe_key=f"bt.received:{order.order_code}",
            at=now,
        )
    elif exp.received_paise < exp.expected_paise:
        exp.status = "partially_paid"
        due = exp.expected_paise - exp.received_paise
        link_expires = now + timedelta(hours=cfg["shortfallLinkHours"])
        exp.hold_expires_at = link_expires
        order.reservation_expires_at = link_expires
        await db.execute(
            update(StockReservation)
            .where(
                StockReservation.order_code == order.order_code,
                StockReservation.released_at.is_(None),
            )
            .values(expires_at=link_expires)
        )
        # Create shortfall payment link
        import secrets

        raw_tok = secrets.token_urlsafe(24)
        tok_hash = hashlib.sha256(raw_tok.encode("utf-8")).hexdigest()
        lcode = await next_business_code(db, "PL", pad=6)
        db.add(
            PaymentLink(
                link_code=lcode,
                order_id=order.id,
                token_hash=tok_hash,
                amount_paise=due,
                purpose="full",
                expires_at=link_expires,
                status="active",
                created_by_staff_id=None,
                sent_via=["in_app", "email"],
            )
        )
        exp.shortfall_link_code = lcode
        await enqueue_event(
            db,
            event_type="bank_transfer_shortfall",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(customer),
            entity_code=order.order_code,
            link=f"/orders/{order.order_code}",
            data={
                "code": order.order_code,
                "received": _fmt_rs(exp.received_paise),
                "due": _fmt_rs(due),
                "until": link_expires.astimezone(IST).strftime("%d %b %I:%M %p IST"),
            },
            channels=("in_app", "email"),
            dedupe_key=f"bt.shortfall:{order.order_code}:{exp.received_paise}",
            at=now,
        )
    else:
        exp.status = "overpaid"
        extra = exp.received_paise - exp.expected_paise
        order.payment_status = "successful"
        order.status = "confirmed"
        order.reservation_expires_at = None
        db.add(
            WalletLedger(
                source="real" if order.source == "phone" else order.source,
                customer_id=order.customer_id,
                delta_paise=extra,
                reason=f"Bank transfer overpayment for {order.order_code}",
                reference_code=order.order_code,
            )
        )
        db.add(
            OrderStatusHistory(
                source="real" if order.source == "phone" else order.source,
                order_id=order.id,
                from_status="awaiting_bank_transfer",
                to_status="confirmed",
                actor_role="staff" if actor_id != "system" else "system",
                actor_id=actor_id,
                note=f"Bank transfer matched with ₹{_fmt_rs(extra)} wallet credit ({pay_ref})",
                at=now,
            )
        )
        await enqueue_event(
            db,
            event_type="bank_transfer_overpaid",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(customer),
            entity_code=order.order_code,
            link=f"/orders/{order.order_code}",
            data={"code": order.order_code, "extra": _fmt_rs(extra)},
            channels=("in_app", "email"),
            dedupe_key=f"bt.overpaid:{order.order_code}",
            at=now,
        )

    await db.flush()
    return {"expectationStatus": exp.status, "receivedPaise": exp.received_paise}


async def import_bank_statement_csv(
    db: AsyncSession,
    redis: Redis,
    *,
    file_bytes: bytes,
    filename: str,
    profile_name: str,
    actor_id: str,
    now: datetime,
) -> dict[str, Any]:
    sha = hashlib.sha256(file_bytes).hexdigest()
    dup = await db.scalar(select(BankStatementImport).where(BankStatementImport.file_sha256 == sha))
    if dup is not None:
        raise AppError(
            "DUPLICATE_STATEMENT_FILE",
            f"This bank statement file was already imported as {dup.import_code}",
            http_status=409,
        )

    cfg = await get_bank_transfer_settings(db, redis)
    profiles = cfg["csvProfiles"]
    profile_map = (
        profiles.get(profile_name)
        or profiles.get("default")
        or {
            "date": ["Txn Date", "Transaction Date", "Date"],
            "valueDate": ["Value Date", "Val Date"],
            "narration": ["Narration", "Description", "Particulars", "Remarks"],
            "credit": ["Credit", "Deposit Amt.", "Deposit", "CR"],
            "debit": ["Debit", "Withdrawal Amt.", "Withdrawal", "DR"],
            "amount": ["Amount", "Txn Amount"],
            "drCr": ["Dr/Cr", "Type", "CR/DR"],
            "utr": ["UTR", "Ref No.", "Chq./Ref.No.", "Reference"],
            "payerName": ["Payer Name", "Counterparty", "Name"],
        }
    )

    text_body = file_bytes.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text_body))
    if not reader.fieldnames:
        raise AppError("INVALID_CSV", "CSV file has no header row", http_status=422)

    imp_code = await next_business_code(db, "BSI", pad=6)
    imp = BankStatementImport(
        import_code=imp_code,
        file_key=f"private/bank-statements/{imp_code}-{filename}",
        file_sha256=sha,
        profile=profile_name,
        uploaded_by=actor_id,
    )
    db.add(imp)
    await db.flush()

    row_count = 0
    credit_count = 0
    skipped_dups = 0
    auto_matched = 0
    suggested = 0
    unmatched = 0

    open_exps = (
        await db.scalars(
            select(BankTransferExpectation).where(
                BankTransferExpectation.status.in_(("awaiting", "partially_paid"))
            )
        )
    ).all()
    exp_by_ref = {e.reference.upper(): e for e in open_exps}

    for raw_row in reader:
        row_count += 1
        txn_d = _parse_date(_pick_col(raw_row, profile_map.get("date", [])))
        if txn_d is None:
            continue
        val_d = _parse_date(_pick_col(raw_row, profile_map.get("valueDate", [])))
        narration = _pick_col(raw_row, profile_map.get("narration", [])) or ""
        credit_paise = _parse_amount_paise(_pick_col(raw_row, profile_map.get("credit", [])))
        if credit_paise <= 0:
            amt_paise = _parse_amount_paise(_pick_col(raw_row, profile_map.get("amount", [])))
            dr_cr = (_pick_col(raw_row, profile_map.get("drCr", [])) or "").upper()
            if amt_paise > 0 and dr_cr in ("CR", "C", "CREDIT", ""):
                debit_paise = _parse_amount_paise(_pick_col(raw_row, profile_map.get("debit", [])))
                if debit_paise <= 0:
                    credit_paise = amt_paise
        if credit_paise <= 0:
            continue

        credit_count += 1
        utr = _extract_utr(_pick_col(raw_row, profile_map.get("utr", [])), narration)
        payer_name = _pick_col(raw_row, profile_map.get("payerName", []))
        dedupe_hash = hashlib.sha256(
            f"{txn_d.isoformat()}|{credit_paise}|{narration.strip()}".encode()
        ).hexdigest()

        # Skip duplicate UTR or duplicate hash (no UTR)
        if utr:
            exists_utr = await db.scalar(
                select(BankStatementLine.id).where(BankStatementLine.utr == utr)
            )
            if exists_utr is not None:
                skipped_dups += 1
                continue
        else:
            exists_hash = await db.scalar(
                select(BankStatementLine.id).where(
                    BankStatementLine.utr.is_(None),
                    BankStatementLine.dedupe_hash == dedupe_hash,
                )
            )
            if exists_hash is not None:
                skipped_dups += 1
                continue

        line = BankStatementLine(
            import_id=imp.id,
            txn_date=txn_d,
            value_date=val_d,
            amount_paise=credit_paise,
            narration=narration,
            utr=utr,
            payer_name=payer_name,
            dedupe_hash=dedupe_hash,
            raw={str(k): str(v) for k, v in raw_row.items() if k is not None},
            status="unmatched",
        )
        db.add(line)
        await db.flush()

        # Matching: a) order code in narration -> b) customer_utr -> c) close match -> d) unmatched
        matched_exp: BankTransferExpectation | None = None
        match_method: str | None = None

        m_code = _ORDER_CODE_RE.search(narration)
        if m_code:
            cand = exp_by_ref.get(m_code.group(1).upper())
            if cand is not None:
                matched_exp = cand
                match_method = "auto_code"

        if matched_exp is None and utr:
            for e in open_exps:
                if e.customer_utr and e.customer_utr.upper() == utr:
                    matched_exp = e
                    match_method = "auto_utr"
                    break

        if matched_exp is not None and match_method is not None:
            await _apply_match_to_expectation(
                db,
                redis,
                line=line,
                exp=matched_exp,
                method=match_method,
                actor_id=actor_id,
                reason=f"Auto-matched on import {imp_code}",
                approved_by=None,
                now=now,
            )
            auto_matched += 1
        else:
            # Close match: exact amount within closeMatchDays
            close_days = cfg["closeMatchDays"]
            cands = [
                e
                for e in open_exps
                if e.status in ("awaiting", "partially_paid")
                and (e.expected_paise - e.received_paise) == credit_paise
                and (txn_d - e.created_at.astimezone(IST).date()).days <= close_days
                and (txn_d - e.created_at.astimezone(IST).date()).days >= -1
            ]
            if cands:
                line.status = "suggested"
                if len(cands) == 1:
                    line.matched_expectation_id = cands[0].id
                suggested += 1
            else:
                line.status = "unmatched"
                unmatched += 1

    imp.row_count = row_count
    imp.credit_count = credit_count
    imp.auto_matched = auto_matched
    imp.suggested = suggested
    imp.unmatched = unmatched

    db.add(
        AuditLog(
            audit_code=f"AUD-{uuid4().hex[:10].upper()}",
            source="real",
            actor_id=actor_id,
            actor_role="staff",
            action="bank_statement.imported",
            entity="bank_statement_import",
            entity_code=imp_code,
            after_state=json.dumps(
                {
                    "rowCount": row_count,
                    "creditCount": credit_count,
                    "autoMatched": auto_matched,
                    "suggested": suggested,
                    "unmatched": unmatched,
                    "skippedDuplicates": skipped_dups,
                }
            ),
        )
    )
    await db.flush()
    return {
        "importCode": imp_code,
        "rowCount": row_count,
        "creditCount": credit_count,
        "autoMatched": auto_matched,
        "suggested": suggested,
        "unmatched": unmatched,
        "skippedDuplicates": skipped_dups,
    }


async def confirm_suggested_line(
    db: AsyncSession,
    redis: Redis,
    *,
    line_id: UUID,
    expectation_id: UUID | None,
    actor_id: str,
    now: datetime,
) -> dict[str, Any]:
    line = await db.scalar(
        select(BankStatementLine).where(BankStatementLine.id == line_id).with_for_update()
    )
    if line is None:
        raise AppError("NOT_FOUND", "Statement line not found", http_status=404)
    if line.status != "suggested":
        raise AppError("ALREADY_MATCHED", "Line is not in suggested state", http_status=409)

    target_exp_id = expectation_id or line.matched_expectation_id
    if target_exp_id is None:
        raise AppError("EXPECTATION_REQUIRED", "Select an order expectation", http_status=422)
    exp = await db.scalar(
        select(BankTransferExpectation).where(BankTransferExpectation.id == target_exp_id)
    )
    if exp is None:
        raise AppError("NOT_FOUND", "Order expectation not found", http_status=404)

    res = await _apply_match_to_expectation(
        db,
        redis,
        line=line,
        exp=exp,
        method="suggested_confirmed",
        actor_id=actor_id,
        reason="Confirmed close match",
        approved_by=None,
        now=now,
    )
    return {"lineId": str(line.id), "status": line.status, **res}


async def manual_match_line(
    db: AsyncSession,
    redis: Redis,
    *,
    line_id: UUID,
    order_code: str,
    reason: str,
    actor_id: str,
    now: datetime,
) -> dict[str, Any]:
    if not reason.strip():
        raise AppError("REASON_REQUIRED", "Reason is required for manual match", http_status=422)
    line = await db.scalar(
        select(BankStatementLine).where(BankStatementLine.id == line_id).with_for_update()
    )
    if line is None:
        raise AppError("NOT_FOUND", "Statement line not found", http_status=404)
    if line.status in ("auto_matched", "manually_matched", "pending_approval"):
        raise AppError(
            "ALREADY_MATCHED", "Line is already matched or pending approval", http_status=409
        )

    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    exp = await db.scalar(
        select(BankTransferExpectation).where(BankTransferExpectation.order_id == order.id)
    )
    if exp is None:
        raise AppError("NOT_FOUND", "No bank transfer expectation for this order", http_status=404)

    cfg = await get_bank_transfer_settings(db, redis)
    if line.amount_paise > cfg["managerApprovalAbovePaise"]:
        pm = PaymentMatch(
            line_id=line.id,
            expectation_id=exp.id,
            method="manual",
            amount_paise=line.amount_paise,
            actor=actor_id,
            reason=reason.strip(),
            status="pending_approval",
            created_at=now,
        )
        db.add(pm)
        line.status = "pending_approval"
        line.matched_expectation_id = exp.id
        db.add(
            AuditLog(
                audit_code=f"AUD-{uuid4().hex[:10].upper()}",
                source="real",
                actor_id=actor_id,
                actor_role="staff",
                action="bank_match.pending_approval",
                entity="bank_statement_line",
                entity_code=str(line.id),
                after_state=json.dumps(
                    {
                        "orderCode": order_code,
                        "amountPaise": line.amount_paise,
                        "reason": reason,
                    }
                ),
                reason=reason,
            )
        )
        await db.flush()
        return {
            "lineId": str(line.id),
            "matchId": str(pm.id),
            "status": "pending_approval",
            "requiresManagerApproval": True,
        }

    res = await _apply_match_to_expectation(
        db,
        redis,
        line=line,
        exp=exp,
        method="manual",
        actor_id=actor_id,
        reason=reason.strip(),
        approved_by=None,
        now=now,
    )
    db.add(
        AuditLog(
            audit_code=f"AUD-{uuid4().hex[:10].upper()}",
            source="real",
            actor_id=actor_id,
            actor_role="staff",
            action="bank_match.manual",
            entity="bank_statement_line",
            entity_code=str(line.id),
            after_state=json.dumps(
                {
                    "orderCode": order_code,
                    "amountPaise": line.amount_paise,
                    "reason": reason,
                }
            ),
            reason=reason,
        )
    )
    await db.flush()
    return {"lineId": str(line.id), "status": line.status, "requiresManagerApproval": False, **res}


async def decide_pending_match(
    db: AsyncSession,
    redis: Redis,
    *,
    match_id: UUID,
    approve: bool,
    reason: str | None,
    manager_id: str,
    now: datetime,
) -> dict[str, Any]:
    pm = await db.scalar(select(PaymentMatch).where(PaymentMatch.id == match_id))
    if pm is None:
        raise AppError("NOT_FOUND", "Match request not found", http_status=404)
    if pm.status != "pending_approval":
        raise AppError("INVALID_STATE", "Match request is not pending approval", http_status=409)

    line = await db.scalar(
        select(BankStatementLine).where(BankStatementLine.id == pm.line_id).with_for_update()
    )
    if line is None or line.status != "pending_approval":
        raise AppError("INVALID_STATE", "Line is no longer pending approval", http_status=409)

    exp = await db.scalar(
        select(BankTransferExpectation).where(BankTransferExpectation.id == pm.expectation_id)
    )
    assert exp is not None

    if approve:
        res = await _apply_match_to_expectation(
            db,
            redis,
            line=line,
            exp=exp,
            method=pm.method,
            actor_id=pm.actor,
            reason=pm.reason,
            approved_by=manager_id,
            now=now,
        )
        db.add(
            AuditLog(
                audit_code=f"AUD-{uuid4().hex[:10].upper()}",
                source="real",
                actor_id=manager_id,
                actor_role="staff",
                action="bank_match.approved",
                entity="payment_match",
                entity_code=str(pm.id),
                after_state=json.dumps({"lineId": str(line.id), "expectationId": str(exp.id)}),
            )
        )
        await db.flush()
        return {"lineId": str(line.id), "status": line.status, **res}

    db.add(
        PaymentMatch(
            line_id=line.id,
            expectation_id=exp.id,
            method=pm.method,
            amount_paise=pm.amount_paise,
            actor=pm.actor,
            reason=reason or "Rejected by Finance Manager",
            approved_by=manager_id,
            status="rejected",
            created_at=now,
        )
    )
    line.status = "unmatched"
    line.matched_expectation_id = None
    db.add(
        AuditLog(
            audit_code=f"AUD-{uuid4().hex[:10].upper()}",
            source="real",
            actor_id=manager_id,
            actor_role="staff",
            action="bank_match.rejected",
            entity="payment_match",
            entity_code=str(pm.id),
            after_state=json.dumps({"lineId": str(line.id), "reason": reason}),
            reason=reason,
        )
    )
    await db.flush()
    return {"lineId": str(line.id), "status": "unmatched"}


async def ignore_bank_line(
    db: AsyncSession,
    *,
    line_id: UUID,
    reason: str,
    actor_id: str,
) -> dict[str, Any]:
    line = await db.scalar(
        select(BankStatementLine).where(BankStatementLine.id == line_id).with_for_update()
    )
    if line is None:
        raise AppError("NOT_FOUND", "Statement line not found", http_status=404)
    if line.status in ("auto_matched", "manually_matched"):
        raise AppError("ALREADY_MATCHED", "Cannot ignore an already matched line", http_status=409)
    line.status = "ignored"
    line.matched_expectation_id = None
    db.add(
        AuditLog(
            audit_code=f"AUD-{uuid4().hex[:10].upper()}",
            source="real",
            actor_id=actor_id,
            actor_role="staff",
            action="bank_line.ignored",
            entity="bank_statement_line",
            entity_code=str(line.id),
            after_state=json.dumps({"reason": reason}),
            reason=reason,
        )
    )
    await db.flush()
    return {"lineId": str(line.id), "status": "ignored"}


async def get_daily_reconciliation(db: AsyncSession, *, target_date: date) -> dict[str, Any]:
    lines = (
        await db.scalars(select(BankStatementLine).where(BankStatementLine.txn_date == target_date))
    ).all()
    awaiting = (
        await db.scalars(
            select(BankTransferExpectation).where(
                BankTransferExpectation.status.in_(("awaiting", "partially_paid"))
            )
        )
    ).all()
    expired = (
        await db.scalars(
            select(BankTransferExpectation).where(BankTransferExpectation.status == "expired")
        )
    ).all()

    return {
        "date": target_date.isoformat(),
        "importedCreditsCount": len(lines),
        "importedCreditsPaise": sum(line.amount_paise for line in lines),
        "autoMatchedCount": sum(1 for line in lines if line.status == "auto_matched"),
        "autoMatchedPaise": sum(
            line.amount_paise for line in lines if line.status == "auto_matched"
        ),
        "suggestedCount": sum(1 for line in lines if line.status == "suggested"),
        "manualMatchedCount": sum(1 for line in lines if line.status == "manually_matched"),
        "manualMatchedPaise": sum(
            line.amount_paise for line in lines if line.status == "manually_matched"
        ),
        "unmatchedCount": sum(1 for line in lines if line.status == "unmatched"),
        "unmatchedPaise": sum(line.amount_paise for line in lines if line.status == "unmatched"),
        "awaitingExpectationsCount": len(awaiting),
        "awaitingExpectationsPaise": sum(
            max(0, e.expected_paise - e.received_paise) for e in awaiting
        ),
        "expiredCount": len(expired),
    }


async def expire_bank_transfer_holds_in_session(
    db: AsyncSession, *, now: datetime | None = None
) -> dict[str, int]:
    now = now or datetime.now(UTC)
    expired_exps = (
        await db.scalars(
            select(BankTransferExpectation)
            .where(
                BankTransferExpectation.status.in_(("awaiting", "partially_paid")),
                BankTransferExpectation.hold_expires_at <= now,
            )
            .with_for_update(skip_locked=True)
        )
    ).all()

    cancelled = 0
    refund_tasks = 0
    for exp in expired_exps:
        order = await db.scalar(select(Order).where(Order.id == exp.order_id).with_for_update())
        if order is None:
            continue
        was_partial = exp.status == "partially_paid" and exp.received_paise > 0
        exp.status = "expired"
        if order.status == "awaiting_bank_transfer":
            order.status = "cancelled"
            order.reservation_expires_at = None
            await db.execute(
                update(StockReservation)
                .where(
                    StockReservation.order_code == order.order_code,
                    StockReservation.released_at.is_(None),
                )
                .values(released_at=now)
            )
            db.add(
                OrderStatusHistory(
                    source="real" if order.source == "phone" else order.source,
                    order_id=order.id,
                    from_status="awaiting_bank_transfer",
                    to_status="cancelled",
                    actor_role="system",
                    actor_id="system",
                    note="Bank transfer hold expired",
                    at=now,
                )
            )
            cancelled += 1

        if exp.shortfall_link_code:
            await db.execute(
                update(PaymentLink)
                .where(PaymentLink.link_code == exp.shortfall_link_code)
                .values(status="expired")
            )

        if was_partial:
            rcode = await next_business_code(db, "RF", pad=6)
            db.add(
                Refund(
                    refund_code=rcode,
                    source="real" if order.source == "phone" else order.source,
                    order_id=order.id,
                    refund_source="cancellation",
                    amount_paise=exp.received_paise,
                    method="bank_transfer",
                    status="approved",
                    reason=(
                        f"Bank transfer shortfall expired — manual bank refund "
                        f"₹{_fmt_rs(exp.received_paise)} to {order.customer_name}"
                    ),
                )
            )
            refund_tasks += 1

        cust = await db.scalar(select(Customer).where(Customer.id == order.customer_id))
        if cust is not None:
            await enqueue_event(
                db,
                event_type="bank_transfer_expired",
                recipient_type="customer",
                recipient_id=notification_target_for_customer(cust),
                entity_code=order.order_code,
                link=f"/orders/{order.order_code}",
                data={"code": order.order_code},
                channels=("in_app", "email"),
                dedupe_key=f"bt.expired:{order.order_code}",
                at=now,
            )

    await db.flush()
    return {"cancelled": cancelled, "refundTasks": refund_tasks}
