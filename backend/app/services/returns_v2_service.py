"""Round 2 Part 2: returns done right.

Versioned policy snapshot -> eligibility -> request (refund or size exchange) -> pickup QR ->
rider checklist -> customer handover -> warehouse QC -> refund / exchange / send-back.
"""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import secrets
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

import qrcode
import qrcode.image.svg
from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.time import IST, to_ist
from app.models.catalogue import Price, Sku
from app.models.governance import AuditLog
from app.models.identity import Customer, Staff
from app.models.inventory import StockLevel, StockMovement, StockReservation
from app.models.locations import DeliveryHoliday, DeliverySlot, SlotBooking
from app.models.orders import Order, OrderItem
from app.models.payments import Payment
from app.models.refunds import Refund
from app.models.returns import (
    Return,
    ReturnItem,
    ReturnPickupCheck,
    ReturnPickupCode,
)
from app.models.support import CaseMessage, SupportCase
from app.models.wallet import WalletLedger
from app.services.inventory_service import release_reservation, reserve_stock, restock_return
from app.services.invoice_pdf import render_simple_pdf_bytes
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.order_actions_service import _check_or_replay_idempotency, _save_idempotency
from app.services.pricing_engine import get_effective_settings
from app.services.realtime_bus import publish_realtime_event
from app.services.refund_service import create_refund
from app.services.returns_policy_service import REQUIREMENT_LABELS, current_version
from app.services.serviceability import book_pickup_capacity, release_slot_capacity

DEFAULTS = {
    "photoRequiredAbovePaise": 200000,
    "qcSlaHours": 48,
    "pickupCodeTtlHours": 72,
    "maxPhotos": 5,
}
REASONS = (
    "doesnt_fit",
    "quality_issue",
    "damaged",
    "wrong_item",
    "missing_parts",
    "not_as_described",
    "changed_mind",
)
DEFECT_REASONS = {"damaged", "wrong_item", "missing_parts", "not_as_described", "quality_issue"}
CLOSED_FOR_QTY = ("rejected", "cancelled", "closed", "returned_to_customer")


async def returns_settings(db: AsyncSession, redis: Redis | None = None) -> dict[str, int]:
    eff = await get_effective_settings(db, redis)
    merged = dict(DEFAULTS)
    group = eff.get("returns")
    if isinstance(group, dict):
        merged.update({k: int(v) for k, v in group.items() if k in DEFAULTS})
    return merged


def _utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _rupees(paise: int) -> str:
    whole, rem = divmod(abs(int(paise)), 100)
    return f"{whole}" if rem == 0 else f"{whole}.{rem:02d}"


async def _audit(
    db: AsyncSession,
    *,
    actor_id: str,
    actor_role: str,
    action: str,
    ret: Return,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
    reason: str | None = None,
) -> None:
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD"),
            source=ret.source,
            actor_id=actor_id,
            actor_role=actor_role,
            action=action,
            entity="return",
            entity_code=ret.return_code,
            before_state=json.dumps(before) if before is not None else None,
            after_state=json.dumps(after) if after is not None else None,
            reason=reason,
        )
    )


async def _notify_customer(
    db: AsyncSession,
    ret: Return,
    event_type: str,
    data: dict[str, Any],
    *,
    dedupe: str,
) -> None:
    cust = await db.scalar(select(Customer).where(Customer.id == ret.customer_id))
    if cust is None:
        return
    await enqueue_event(
        db,
        event_type=event_type,
        recipient_type="customer",
        recipient_id=notification_target_for_customer(cust),
        entity_code=ret.return_code,
        link=f"/returns/{ret.return_code}",
        data={"code": ret.return_code, **data},
        channels=("in_app", "email"),
        dedupe_key=f"{event_type}:{ret.return_code}:{dedupe}",
        source=ret.source,
    )


async def _push(
    redis: Redis | None, db: AsyncSession, ret: Return, event: str = "return.updated"
) -> None:
    code = await db.scalar(select(Customer.customer_code).where(Customer.id == ret.customer_id))
    await publish_realtime_event(
        redis, event=event, customer_code=code, entity_code=ret.return_code
    )


# ── pickup codes ────────────────────────────────────────────────────────────


def _hmac(label: str, ret_code: str, nonce: str) -> str:
    key = get_settings().SESSION_SECRET.encode()
    return hmac.new(key, f"{label}:{ret_code}:{nonce}".encode(), hashlib.sha256).hexdigest()


def _sha(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def derive_code(ret_code: str, nonce: str) -> tuple[str, str]:
    """(raw token, 6-digit code). Both are recomputable on the server, so only hashes are stored."""
    token = _hmac("rt", ret_code, nonce)[:32]
    short = f"{int(_hmac('sc', ret_code, nonce), 16) % 1_000_000:06d}"
    return token, short


async def _new_pickup_code(
    db: AsyncSession, ret: Return, ttl_hours: int, now: datetime
) -> ReturnPickupCode:
    nonce = secrets.token_hex(8)
    token, short = derive_code(ret.return_code, nonce)
    for _ in range(8):
        clash = await db.scalar(
            select(ReturnPickupCode.id).where(
                ReturnPickupCode.short_hash == _sha(short),
                ReturnPickupCode.revoked_at.is_(None),
                ReturnPickupCode.used_at.is_(None),
                ReturnPickupCode.expires_at > now,
            )
        )
        if clash is None:
            break
        nonce = secrets.token_hex(8)
        token, short = derive_code(ret.return_code, nonce)
    row = ReturnPickupCode(
        return_id=ret.id,
        token_hash=_sha(token),
        short_hash=_sha(short),
        nonce=nonce,
        expires_at=now + timedelta(hours=ttl_hours),
    )
    db.add(row)
    await db.flush()
    return row


async def _active_code(db: AsyncSession, ret: Return, now: datetime) -> ReturnPickupCode | None:
    return await db.scalar(
        select(ReturnPickupCode)
        .where(
            ReturnPickupCode.return_id == ret.id,
            ReturnPickupCode.revoked_at.is_(None),
            ReturnPickupCode.used_at.is_(None),
            ReturnPickupCode.expires_at > now,
        )
        .order_by(ReturnPickupCode.created_at.desc())
        .limit(1)
    )


async def _load_own(
    db: AsyncSession, customer_id: UUID, return_code: str, *, lock: bool = False
) -> Return:
    stmt = select(Return).where(
        Return.return_code == return_code, Return.customer_id == customer_id, Return.flow == "v2"
    )
    if lock:
        stmt = stmt.with_for_update()
    ret = await db.scalar(stmt)
    if ret is None:
        raise AppError("NOT_FOUND", "Return not found", http_status=404)
    return ret


async def get_pickup_code(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    return_code: str,
    refresh: bool = False,
    now: datetime | None = None,
) -> dict[str, Any]:
    ts = now or datetime.now(UTC)
    ret = await _load_own(db, customer_id, return_code, lock=True)
    if ret.status != "pickup_scheduled":
        raise AppError("INVALID_STATE", "The pickup is already done", http_status=409)
    cfg = await returns_settings(db, redis)
    row = await _active_code(db, ret, ts)
    if row is None or refresh:
        if row is not None:
            row.revoked_at = ts
        row = await _new_pickup_code(db, ret, cfg["pickupCodeTtlHours"], ts)
    token, short = derive_code(ret.return_code, row.nonce)
    await db.commit()
    payload = f"hm-return:{token}"
    buf = io.BytesIO()
    qrcode.make(payload, image_factory=qrcode.image.svg.SvgPathImage).save(buf)
    return {
        "returnId": ret.return_code,
        "qrPayload": payload,
        "qrSvg": buf.getvalue().decode("utf-8"),
        "shortCode": short,
        "expiresAt": row.expires_at.isoformat(),
        "regenerated": bool(refresh),
    }


# ── eligibility ─────────────────────────────────────────────────────────────


def _end_of_day_ist(d: date) -> datetime:
    return datetime(d.year, d.month, d.day, 23, 59, 59, tzinfo=IST)


async def _delivered_at(db: AsyncSession, order: Order) -> datetime:
    from app.services.returns_service import _get_delivered_at

    return await _get_delivered_at(db, order)


async def _latest_price(db: AsyncSession, sku_id: UUID) -> int | None:
    return await db.scalar(
        select(Price.price_paise)
        .where(Price.sku_id == sku_id)
        .order_by(Price.effective_from.desc())
        .limit(1)
    )


async def _exchange_options(db: AsyncSession, oi: OrderItem, order: Order) -> list[dict[str, Any]]:
    sku = await db.get(Sku, oi.sku_id)
    if sku is None:
        return []
    base_price = await _latest_price(db, sku.id)
    rows = (
        await db.execute(
            select(Sku, StockLevel)
            .outerjoin(
                StockLevel,
                (StockLevel.sku_id == Sku.id) & (StockLevel.warehouse_code == order.warehouse_code),
            )
            .where(Sku.product_id == sku.product_id, Sku.active.is_(True), Sku.id != sku.id)
            .order_by(Sku.variant_key)
        )
    ).all()
    out: list[dict[str, Any]] = []
    for s, st in rows:
        diff = int(await _latest_price(db, s.id) or 0) - int(base_price or 0)
        avail = 0 if st is None else st.on_hand - st.reserved - st.picked - st.packed - st.damaged
        out.append(
            {
                "skuId": s.sku_code,
                "label": (s.variant_key if s.variant_key != "default" else s.sku_name)
                + (f" (+₹{diff // 100} to pay)" if diff > 0 else "")
                + (f" (₹{-diff // 100} back to you)" if diff < 0 else ""),
                "diffPaise": diff,
                "inStock": avail > 0,
            }
        )
    return out


async def _used_qty(db: AsyncSession, oi: OrderItem) -> int:
    return int(
        (
            await db.scalar(
                select(func.coalesce(func.sum(ReturnItem.qty), 0))
                .join(Return, Return.id == ReturnItem.return_id)
                .where(ReturnItem.order_item_id == oi.id, Return.status.notin_(CLOSED_FOR_QTY))
            )
        )
        or 0
    )


def _line_rules(oi: OrderItem) -> dict[str, Any]:
    snap = oi.return_policy_snapshot or {}
    return dict(snap.get("rules") or {})


def line_window(rules: dict[str, Any], delivered_at: datetime) -> datetime:
    """All windows come from the order snapshot, never from today's policy."""
    if rules.get("type") == "not_returnable":
        return _utc(delivered_at) + timedelta(hours=int(rules.get("defectWindowHours") or 48))
    d = to_ist(_utc(delivered_at)).date() + timedelta(days=int(rules.get("windowDays") or 0))
    return _end_of_day_ist(d)


def line_reasons(rules: dict[str, Any], department: str) -> list[str]:
    if rules.get("type") == "not_returnable":
        return ["damaged", "wrong_item"]
    reasons = list(REASONS)
    if not (rules.get("exchangeAllowed") or department == "fashion"):
        reasons.remove("doesnt_fit")
    if rules.get("openedRule") == "defective_only":
        reasons = [r for r in reasons if r in DEFECT_REASONS]
    return reasons


async def _pickup_slots(db: AsyncSession, warehouse: str, now: datetime) -> list[dict[str, Any]]:
    slots = (
        await db.scalars(
            select(DeliverySlot)
            .where(
                DeliverySlot.active.is_(True),
                DeliverySlot.slot_type == "standard",
                DeliverySlot.vehicle_type == "bike",
            )
            .order_by(DeliverySlot.from_time)
        )
    ).all()
    hol = {
        h.holiday_date
        for h in (
            await db.scalars(
                select(DeliveryHoliday).where(
                    (DeliveryHoliday.warehouse_code == warehouse)
                    | DeliveryHoliday.warehouse_code.is_(None)
                )
            )
        ).all()
    }
    today = to_ist(now).date()
    days = [today + timedelta(days=off) for off in (1, 2, 3)]
    booked = {
        (b.slot_date, b.slot_code): b.booked_count
        for b in (
            await db.scalars(
                select(SlotBooking).where(
                    SlotBooking.warehouse_code == warehouse, SlotBooking.slot_date.in_(days)
                )
            )
        ).all()
    }
    out: list[dict[str, Any]] = []
    for d in days:
        if d in hol:
            continue
        for s in slots:
            if booked.get((d, s.slot_code), 0) >= s.capacity_per_warehouse:
                continue  # rider slot is full
            out.append(
                {
                    "slotId": s.slot_code,
                    "date": d.isoformat(),
                    "label": f"{d.strftime('%a')} {s.label}",
                }
            )
    return out


async def get_eligibility(
    db: AsyncSession,
    redis: Redis | None,
    *,
    order_code: str,
    customer_id: UUID,
    now: datetime | None = None,
) -> dict[str, Any]:
    ts = now or datetime.now(UTC)
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status != "delivered":
        return {"orderCode": order.order_code, "delivered": False, "lines": []}
    cfg = await returns_settings(db, redis)
    delivered = await _delivered_at(db, order)
    items = (
        await db.scalars(
            select(OrderItem).where(OrderItem.order_id == order.id).order_by(OrderItem.line_code)
        )
    ).all()
    lines: list[dict[str, Any]] = []
    for oi in items:
        rules = _line_rules(oi)
        if not rules:
            cur = await current_version(db, oi.return_policy_code)
            rules = dict(cur[1].rules) if cur else {"type": "not_returnable"}
        until = line_window(rules, delivered)
        remaining = (
            0
            if oi.item_status == "cancelled"
            else oi.qty_ordered - oi.short_qty - await _used_qty(db, oi)
        )
        reasons = line_reasons(rules, oi.department) if ts <= until and remaining > 0 else []
        unit_paise = oi.line_total_paise // max(1, oi.qty_ordered)
        options: list[dict[str, Any]] = []
        if reasons and rules.get("exchangeAllowed") and not oi.sold_by_weight:
            options = await _exchange_options(db, oi, order)
        lines.append(
            {
                "lineId": oi.line_code,
                "name": oi.name,
                "eligible": bool(reasons),
                "returnableQty": max(0, remaining),
                "returnUntil": until.astimezone(IST).isoformat(),
                "type": rules.get("type"),
                "summary": (oi.return_policy_snapshot or {}).get("summary"),
                "reasons": reasons,
                "evidenceRequiredFor": [
                    r for r in reasons if r in rules.get("evidenceReasons", [])
                ],
                "evidenceAlways": unit_paise >= cfg["photoRequiredAbovePaise"],
                "exchangeAllowed": bool(options),
                "exchangeOnly": rules.get("type") == "exchange_only",
                "exchangeOptions": options,
                "serialTracked": oi.serial_tracked,
            }
        )
    return {
        "orderCode": order.order_code,
        "delivered": True,
        "deliveredAt": _utc(delivered).isoformat(),
        "maxPhotos": cfg["maxPhotos"],
        "photoRequiredAbovePaise": cfg["photoRequiredAbovePaise"],
        "lines": lines,
        "pickupSlots": await _pickup_slots(db, order.warehouse_code, ts),
    }


# ── create ──────────────────────────────────────────────────────────────────


async def _complaint_case(
    db: AsyncSession,
    *,
    order: Order,
    customer_id: UUID,
    customer_code: str,
    reason: str,
    photos: list[str],
    now: datetime,
) -> dict[str, Any]:
    case_code = await next_business_code(db, "CASE")
    case = SupportCase(
        case_code=case_code,
        source=order.source,
        customer_id=customer_id,
        order_id=order.id,
        category="quality_complaint",
        priority="high",
        status="open",
        sla_due_at=now + timedelta(hours=4),
    )
    db.add(case)
    await db.flush()
    db.add(
        CaseMessage(
            source=order.source,
            case_id=case.id,
            author_id=customer_code,
            author_role="customer",
            internal=False,
            body=f"{reason} " + " ".join(f"[photo:{k}]" for k in photos),
        )
    )
    return {"kind": "support_case", "caseCode": case_code, "status": "open"}


async def create_return(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    customer_code: str,
    order_code: str,
    body: dict[str, Any],
    idempotency_key: str | None,
    now: datetime | None = None,
) -> dict[str, Any]:
    ts = now or datetime.now(UTC)
    scope = f"return-create:{customer_id}:{order_code}"
    replay = await _check_or_replay_idempotency(
        db, scope_key=scope, idempotency_key=idempotency_key, payload=body, now=ts
    )
    if replay is not None:
        return replay

    if now is None:
        recent = int(
            (
                await db.scalar(
                    select(func.count(Return.id)).where(
                        Return.customer_id == customer_id,
                        Return.created_at >= ts - timedelta(days=1),
                    )
                )
            )
            or 0
        )
        if recent >= get_settings().RETURN_REFUND_MAX_PER_DAY:
            raise AppError(
                "RATE_LIMITED",
                "Daily return request limit reached. Please contact support.",
                http_status=429,
            )

    order = await db.scalar(
        select(Order)
        .where(Order.order_code == order_code, Order.customer_id == customer_id)
        .with_for_update()
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status != "delivered":
        raise AppError(
            "RETURN_NOT_ELIGIBLE", "This item can't be returned for this reason.", http_status=422
        )

    cfg = await returns_settings(db, redis)
    delivered = await _delivered_at(db, order)
    req_lines = list(body.get("lines") or [])
    codes = [str(x["lineId"]) for x in req_lines]
    if not codes or len(codes) != len(set(codes)):
        raise AppError("VALIDATION_ERROR", "Choose each item once", http_status=422)
    ois = {
        oi.line_code: oi
        for oi in (
            await db.scalars(
                select(OrderItem)
                .where(OrderItem.order_id == order.id, OrderItem.line_code.in_(codes))
                .with_for_update()
            )
        ).all()
    }
    if len(ois) != len(codes):
        raise AppError("NOT_FOUND", "One or more items were not found", http_status=404)

    resolution = str(body.get("resolution") or "refund")
    not_eligible = AppError(
        "RETURN_NOT_ELIGIBLE", "This item can't be returned for this reason.", http_status=422
    )
    value_paise = 0
    evidence_all: list[str] = []
    prepared: list[tuple[OrderItem, int, str, list[str], dict[str, Any]]] = []
    for rl in req_lines:
        oi = ois[str(rl["lineId"])]
        qty = int(rl["qty"])
        reason = str(rl["reason"])
        evidence = [str(k) for k in (rl.get("evidenceKeys") or [])]
        rules = _line_rules(oi)
        if reason not in REASONS:
            raise AppError("VALIDATION_ERROR", "Choose a reason", http_status=422)
        if len(evidence) > cfg["maxPhotos"]:
            raise AppError("VALIDATION_ERROR", f"Up to {cfg['maxPhotos']} photos", http_status=422)
        if ts > line_window(rules, delivered) or reason not in line_reasons(rules, oi.department):
            raise not_eligible
        remaining = oi.qty_ordered - oi.short_qty - await _used_qty(db, oi)
        if qty < 1 or qty > remaining or oi.item_status == "cancelled":
            raise not_eligible
        unit = oi.line_total_paise // max(1, oi.qty_ordered)
        needs_photo = (
            reason in rules.get("evidenceReasons", [])
            or unit * qty >= cfg["photoRequiredAbovePaise"]
            or rules.get("type") == "not_returnable"
        )
        if needs_photo and not evidence:
            raise AppError("EVIDENCE_REQUIRED", "Please add a photo so we can help faster.", 422)
        if (
            rules.get("type") == "exchange_only"
            and resolution == "refund"
            and reason not in DEFECT_REASONS
        ):
            raise not_eligible
        value_paise += unit * qty
        evidence_all += evidence
        prepared.append((oi, qty, reason, evidence, rules))

    complaint = [p for p in prepared if p[4].get("type") == "not_returnable"]
    if complaint:
        if len(complaint) != len(prepared):
            raise not_eligible
        res = await _complaint_case(
            db,
            order=order,
            customer_id=customer_id,
            customer_code=customer_code,
            reason=", ".join(sorted({p[2] for p in prepared})),
            photos=evidence_all,
            now=ts,
        )
        await _save_idempotency(
            db,
            scope_key=scope,
            idempotency_key=idempotency_key,
            payload=body,
            response_json=res,
            now=ts,
        )
        await db.commit()
        return res

    ret_code = await next_business_code(db, "RT")
    refund_method = body.get("refundMethod")
    ex_sku: Sku | None = None
    ex_diff = 0
    res_key: str | None = None
    if resolution == "size_exchange":
        if len(prepared) != 1:
            raise AppError("VALIDATION_ERROR", "Exchange one item at a time", http_status=422)
        oi, qty, _, _, rules = prepared[0]
        if not rules.get("exchangeAllowed") and rules.get("type") != "exchange_only":
            raise not_eligible
        ex_sku = await db.scalar(select(Sku).where(Sku.sku_code == str(body.get("exchangeSkuId"))))
        base = await db.get(Sku, oi.sku_id)
        if (
            ex_sku is None
            or base is None
            or ex_sku.product_id != base.product_id
            or ex_sku.id == base.id
        ):
            raise AppError("VALIDATION_ERROR", "Choose another size", http_status=422)
        ex_diff = (
            int(await _latest_price(db, ex_sku.id) or 0)
            - int(await _latest_price(db, base.id) or 0)
        ) * qty
        res_key = f"{ret_code}-EX"
        try:
            await reserve_stock(
                db,
                order_code=res_key,
                warehouse_code=order.warehouse_code,
                lines=[(ex_sku.id, qty)],
                ttl_seconds=(cfg["pickupCodeTtlHours"] + 24 * 7) * 3600,
                actor_id=customer_code,
                source=order.source,
            )
        except AppError as exc:
            if exc.code == "OUT_OF_STOCK":
                raise AppError(
                    "OUT_OF_STOCK",
                    "That size just sold out. Choose another size or a refund.",
                    http_status=409,
                    details={"offerRefund": True},
                ) from exc
            raise
    elif resolution == "refund":
        refund_method = refund_method if refund_method in ("original", "wallet") else "original"
    else:
        raise AppError("VALIDATION_ERROR", "Choose refund or exchange", http_status=422)

    slot_code = str(body.get("pickupSlotId") or "")
    slot = await db.scalar(
        select(DeliverySlot).where(
            DeliverySlot.slot_code == slot_code, DeliverySlot.active.is_(True)
        )
    )
    if slot is None:
        raise AppError("VALIDATION_ERROR", "Choose a pickup time", http_status=422)
    today = to_ist(ts).date()
    try:
        pdate = date.fromisoformat(str(body.get("pickupDate")))
    except ValueError:
        pdate = today + timedelta(days=1)
    if pdate <= today or pdate > today + timedelta(days=7):
        raise AppError("VALIDATION_ERROR", "Choose a pickup day in the next 7 days", 422)
    label = f"{pdate.strftime('%a')} {slot.label}"
    await book_pickup_capacity(db, warehouse_code=order.warehouse_code, slot_date=pdate, slot=slot)

    ret = Return(
        return_code=ret_code,
        source=order.source,
        order_id=order.id,
        customer_id=customer_id,
        reason=", ".join(sorted({p[2] for p in prepared})),
        evidence_object_key=evidence_all[0] if evidence_all else None,
        status="pickup_scheduled",
        flow="v2",
        reason_code=prepared[0][2],
        evidence_keys=evidence_all or None,
        resolution=resolution,
        refund_method=refund_method if resolution == "refund" else None,
        exchange_sku_id=ex_sku.id if ex_sku else None,
        exchange_reservation_id=res_key,
        exchange_state="reserved" if ex_sku else None,
        exchange_diff_paise=ex_diff or None,
        exchange_diff_state=(
            "pending_payment" if ex_diff > 0 else "refund_due" if ex_diff < 0 else None
        ),
        qc_result="pending",
        pickup_date=pdate,
        pickup_slot_code=slot.slot_code,
        pickup_slot_label=label,
    )
    db.add(ret)
    await db.flush()
    for oi, qty, reason, evidence, _ in prepared:
        db.add(
            ReturnItem(
                source=order.source,
                return_id=ret.id,
                order_item_id=oi.id,
                qty=qty,
                reason_code=reason,
                evidence_keys=evidence or None,
            )
        )
    await _new_pickup_code(db, ret, cfg["pickupCodeTtlHours"], ts)
    await _audit(
        db,
        actor_id=customer_code,
        actor_role="customer",
        action="return.request",
        ret=ret,
        after={"orderCode": order.order_code, "resolution": resolution, "valuePaise": value_paise},
    )
    await _notify_customer(
        db,
        ret,
        "return_created",
        {"items": ", ".join(p[0].name for p in prepared)[:80], "slot": label},
        dedupe="created",
    )
    await enqueue_event(
        db,
        event_type="return.update",
        recipient_type="role",
        target_role="support_agent",
        entity_code=ret.return_code,
        link="/portal/returns-desk",
        data={"message": f"New return {ret.return_code} for order {order.order_code}."},
        channels=("in_app",),
        dedupe_key=f"return.update:created:{ret.return_code}",
        source=order.source,
    )
    result: dict[str, Any] = {
        "returnId": ret.return_code,
        "status": ret.status,
        "pickupSlotLabel": label,
        "resolution": resolution,
    }
    if ex_diff > 0:
        result["needsPayment"] = True
        result["payment"] = await _start_exchange_payment(db, ret, order, customer_id)
    await _save_idempotency(
        db,
        scope_key=scope,
        idempotency_key=idempotency_key,
        payload=body,
        response_json=result,
        now=ts,
    )
    await db.commit()
    await _push(redis, db, ret)
    return result


async def _start_exchange_payment(
    db: AsyncSession, ret: Return, order: Order, customer_id: UUID
) -> dict[str, Any]:
    """Create the online payment for the extra amount of a dearer size."""
    from app.integrations.razorpay import RazorpayGateway
    from app.services.order_edit_service import _new_adjustment, _razorpay_payload

    amount = int(ret.exchange_diff_paise or 0)
    customer = await db.get(Customer, customer_id)
    assert customer is not None
    adj = await _new_adjustment(
        db,
        order=order,
        direction="collect",
        amount=amount,
        method="razorpay",
        expires_at=datetime.now(UTC) + timedelta(days=2),
    )
    adj.return_id = ret.id
    gw = RazorpayGateway(get_settings())
    gw_order = await gw.create_order(
        amount_paise=amount,
        receipt=adj.adjustment_code,
        notes={"returnCode": ret.return_code, "adjustment": adj.adjustment_code},
    )
    adj.razorpay_order_id = str(gw_order["id"])
    await db.flush()
    return _razorpay_payload(order=order, adj=adj, customer=customer)


async def retry_exchange_payment(
    db: AsyncSession, *, customer_id: UUID, return_code: str
) -> dict[str, Any]:
    ret = await _load_own(db, customer_id, return_code, lock=True)
    if ret.exchange_diff_state != "pending_payment":
        raise AppError("INVALID_STATE", "Nothing to pay for this exchange", http_status=409)
    order = await db.scalar(select(Order).where(Order.id == ret.order_id))
    assert order is not None
    return {"payment": await _start_exchange_payment(db, ret, order, customer_id)}


async def on_exchange_payment(
    db: AsyncSession, *, order: Order, adj: Any, gateway_payment_id: str
) -> None:
    adj.status = "succeeded"
    adj.gateway_payment_id = gateway_payment_id
    ret = await db.scalar(select(Return).where(Return.id == adj.return_id).with_for_update())
    if ret is not None and ret.exchange_diff_state == "pending_payment":
        ret.exchange_diff_state = "paid"
    elif ret is not None:  # return already cancelled or failed: give the money back
        await _credit_wallet(
            db, ret, order, int(adj.amount_paise), "Extra for a cancelled exchange"
        )


async def verify_exchange_payment(
    db: AsyncSession,
    *,
    customer_id: UUID,
    return_code: str,
    gateway_order_id: str,
    gateway_payment_id: str,
    signature: str,
) -> dict[str, Any]:
    from app.integrations.razorpay import RazorpayGateway, verify_checkout_signature
    from app.models.order_edits import OrderPaymentAdjustment

    cfg = get_settings()
    ret = await _load_own(db, customer_id, return_code, lock=True)
    adj = await db.scalar(
        select(OrderPaymentAdjustment)
        .where(
            OrderPaymentAdjustment.return_id == ret.id,
            OrderPaymentAdjustment.razorpay_order_id == gateway_order_id,
        )
        .with_for_update()
    )
    order = await db.scalar(select(Order).where(Order.id == ret.order_id))
    if adj is None or order is None:
        raise AppError("NOT_FOUND", "Payment not found", http_status=404)
    if cfg.PAYMENT_MODE != "mock":
        if not verify_checkout_signature(
            gateway_order_id, gateway_payment_id, signature, cfg.razorpay_key_secret
        ):
            raise AppError("INVALID_SIGNATURE", "Invalid payment signature", http_status=400)
        pay = await RazorpayGateway(cfg).fetch_payment(gateway_payment_id)
        if str(pay.get("status") or "") not in ("authorized", "captured"):
            raise AppError("PAYMENT_MISMATCH", "Payment not completed", http_status=400)
    if adj.status != "succeeded":
        await on_exchange_payment(db, order=order, adj=adj, gateway_payment_id=gateway_payment_id)
    return {"returnId": ret.return_code, "exchangeDiffState": ret.exchange_diff_state}


async def _credit_wallet(
    db: AsyncSession, ret: Return, order: Order, amount: int, why: str
) -> None:
    db.add(
        WalletLedger(
            source=order.source,
            customer_id=order.customer_id,
            delta_paise=amount,
            reason=why,
            reference_code=ret.return_code,
        )
    )
    await db.flush()


async def _return_exchange_extra(db: AsyncSession, ret: Return) -> None:
    """The exchange will not happen: put a paid extra back in the wallet."""
    if ret.exchange_diff_state == "paid" and ret.exchange_diff_paise:
        order = await db.scalar(select(Order).where(Order.id == ret.order_id))
        if order is not None:
            await _credit_wallet(
                db, ret, order, int(ret.exchange_diff_paise), "Extra for a cancelled exchange"
            )
            ret.exchange_diff_state = "returned_to_wallet"


# ── customer detail / timeline ──────────────────────────────────────────────


async def _latest_check(db: AsyncSession, ret_id: UUID) -> ReturnPickupCheck | None:
    return await db.scalar(
        select(ReturnPickupCheck)
        .where(ReturnPickupCheck.return_id == ret_id)
        .order_by(ReturnPickupCheck.created_at.desc(), ReturnPickupCheck.id.desc())
        .limit(1)
    )


async def _rider_first_name(db: AsyncSession, rider_id: str | None) -> str | None:
    if not rider_id:
        return None
    name = await db.scalar(select(Staff.name).where(Staff.employee_id == rider_id))
    return name.split()[0] if name else None


FINAL_LABELS = {
    "refunded": "Refunded",
    "exchanged": "Exchanged",
    "qc_failed": "Couldn't accept the return",
    "returned_to_customer": "Sent back to you",
    "closed": "Closed",
    "partial_refund_offered": "Partial refund offered",
}


def _iso(d: datetime | None) -> str | None:
    return d.isoformat() if d else None


def _timeline(ret: Return) -> list[dict[str, Any]]:
    pickup_label = "Pickup scheduled"
    if ret.pickup_slot_label:
        pickup_label += f" ({ret.pickup_slot_label})"
    steps: list[dict[str, Any]] = [
        {"key": "requested", "label": "Requested", "at": _iso(ret.created_at), "done": True},
        {
            "key": "pickup_scheduled",
            "label": pickup_label,
            "at": _iso(ret.created_at),
            "done": True,
        },
        {
            "key": "picked_up",
            "label": "Picked up",
            "at": _iso(ret.picked_up_at),
            "done": ret.picked_up_at is not None,
        },
        {
            "key": "qc_pending",
            "label": "Checking at warehouse",
            "at": _iso(ret.picked_up_at),
            "done": ret.picked_up_at is not None,
        },
    ]
    if ret.status in FINAL_LABELS:
        steps.append(
            {
                "key": ret.status,
                "label": FINAL_LABELS[ret.status],
                "at": _iso(ret.qc_at),
                "done": True,
            }
        )
    elif ret.status == "cancelled":
        steps.append(
            {"key": "cancelled", "label": "Cancelled", "at": _iso(ret.updated_at), "done": True}
        )
    else:
        final = "Exchanged" if ret.resolution == "size_exchange" else "Refunded"
        steps.append({"key": "result", "label": final, "at": None, "done": False})
    return steps


async def get_detail(
    db: AsyncSession,
    *,
    return_code: str,
    customer_id: UUID | None = None,
    staff: bool = False,
) -> dict[str, Any]:
    stmt = (
        select(Return, Order)
        .join(Order, Order.id == Return.order_id)
        .where(Return.return_code == return_code, Return.flow == "v2")
    )
    if customer_id is not None:
        stmt = stmt.where(Return.customer_id == customer_id)
    row = (await db.execute(stmt)).first()
    if row is None:
        raise AppError("NOT_FOUND", "Return not found", http_status=404)
    ret, order = row
    items = await _return_lines(db, ret)
    check = await _latest_check(db, ret.id)
    ex_label = None
    if ret.exchange_sku_id:
        exs = await db.get(Sku, ret.exchange_sku_id)
        if exs is not None:
            ex_label = exs.variant_key if exs.variant_key != "default" else exs.sku_name
    data: dict[str, Any] = {
        "returnId": ret.return_code,
        "orderCode": order.order_code,
        "status": ret.status,
        "resolution": ret.resolution,
        "refundMethod": ret.refund_method,
        "pickupSlotLabel": ret.pickup_slot_label,
        "pickupDate": ret.pickup_date.isoformat() if ret.pickup_date else None,
        "exchange": {"label": ex_label, "state": ret.exchange_state}
        if ret.exchange_sku_id
        else None,
        "items": [
            {
                "lineId": oi.line_code,
                "name": oi.name,
                "qty": ri.qty,
                "reason": ri.reason_code,
                "evidenceCount": len(ri.evidence_keys or []),
            }
            for ri, oi in items
        ],
        "timeline": _timeline(ret),
        "handover": {
            "riderFirstName": await _rider_first_name(db, ret.pickup_partner_id),
            "checking": check is not None and ret.status == "pickup_scheduled",
            "awaitingCustomer": bool(
                check is not None
                and check.customer_handover_at is None
                and ret.status == "pickup_scheduled"
            ),
            "handoverAt": _iso(check.customer_handover_at) if check else None,
            "exchangeAwaitingConfirm": ret.exchange_state == "handed_over"
            and ret.exchange_received_at is None,
        },
        "hasReceipt": bool(ret.picked_up_at),
        "qcFailedReason": ret.qc_notes
        if ret.status in ("qc_failed", "partial_refund_offered")
        else None,
        "partialRefundPaise": ret.partial_refund_paise,
        "canCancel": ret.status == "pickup_scheduled" and check is None,
        "canChooseAfterQc": ret.status in ("qc_failed", "partial_refund_offered"),
    }
    if staff:
        data["mismatch"] = ret.mismatch
        data["swapSuspected"] = ret.swap_suspected
        data["refundHold"] = ret.refund_hold
        data["qcResult"] = ret.qc_result
        data["qcNotes"] = ret.qc_notes
        data["snapshots"] = [
            {"lineId": oi.line_code, **(oi.return_policy_snapshot or {})} for _, oi in items
        ]
        data["check"] = (
            {
                "checklist": check.checklist,
                "photos": check.photos or [],
                "serialSeen": check.serial_seen,
                "serialMatch": check.serial_match,
                "mismatchNote": check.mismatch_note,
                "riderId": check.rider_id,
            }
            if check
            else None
        )
    return data


async def list_mine(db: AsyncSession, *, customer_id: UUID) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(Return, Order.order_code)
            .join(Order, Order.id == Return.order_id)
            .where(Return.customer_id == customer_id, Return.flow == "v2")
            .order_by(Return.created_at.desc())
        )
    ).all()
    return [
        {
            "returnId": r.return_code,
            "orderCode": oc,
            "status": r.status,
            "resolution": r.resolution,
            "createdAt": r.created_at.isoformat(),
        }
        for r, oc in rows
    ]


async def cancel_return(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    customer_code: str,
    return_code: str,
) -> dict[str, Any]:
    ret = await _load_own(db, customer_id, return_code, lock=True)
    if ret.status == "cancelled":
        return {"returnId": ret.return_code, "status": ret.status}
    if ret.status != "pickup_scheduled" or await _latest_check(db, ret.id) is not None:
        raise AppError("INVALID_STATE", "It's too late to cancel this return", http_status=409)
    ret.status = "cancelled"
    await _return_exchange_extra(db, ret)
    if ret.pickup_date and ret.pickup_slot_code:
        order = await db.scalar(select(Order).where(Order.id == ret.order_id))
        if order is not None:
            await release_slot_capacity(
                db,
                warehouse_code=order.warehouse_code,
                slot_date=ret.pickup_date,
                slot_code=ret.pickup_slot_code,
            )
    if ret.exchange_reservation_id and ret.exchange_state in ("reserved", "ready"):
        await release_reservation(
            db, order_code=ret.exchange_reservation_id, actor_id=customer_code
        )
        ret.exchange_state = "released"
    now = datetime.now(UTC)
    row = await _active_code(db, ret, now)
    if row is not None:
        row.revoked_at = now
    await _audit(
        db,
        actor_id=customer_code,
        actor_role="customer",
        action="return.cancel",
        ret=ret,
        before={"status": "pickup_scheduled"},
        after={"status": "cancelled"},
    )
    await db.commit()
    await _push(redis, db, ret)
    return {"returnId": ret.return_code, "status": ret.status}


# ── rider ───────────────────────────────────────────────────────────────────


def checklist_for(lines: list[OrderItem]) -> list[dict[str, str]]:
    seen: dict[str, str] = {}
    for oi in lines:
        for key in _line_rules(oi).get("requirements", []):
            if key != "serial_match":  # the serial is scanned, not ticked
                seen.setdefault(key, REQUIREMENT_LABELS.get(key, key))
    if not seen:
        seen["item_condition"] = "Item matches what the customer described"
    return [{"key": k, "label": v} for k, v in seen.items()]


async def _return_for_rider(
    db: AsyncSession, actor: PermissionActor, return_code: str, *, lock: bool = False
) -> Return:
    stmt = select(Return).where(
        Return.return_code == return_code,
        Return.flow == "v2",
        Return.pickup_partner_id == actor.employee_id,
    )
    if lock:
        stmt = stmt.with_for_update()
    ret = await db.scalar(stmt)
    if ret is None:
        raise AppError("NOT_FOUND", "Return pickup not found", http_status=404)
    return ret


async def _return_lines(db: AsyncSession, ret: Return) -> list[tuple[ReturnItem, OrderItem]]:
    rows = (
        await db.execute(
            select(ReturnItem, OrderItem)
            .join(OrderItem, OrderItem.id == ReturnItem.order_item_id)
            .where(ReturnItem.return_id == ret.id)
            .order_by(OrderItem.line_code)
        )
    ).all()
    return [(a, b) for a, b in rows]


async def scan(
    db: AsyncSession,
    redis: Redis | None,
    *,
    actor: PermissionActor,
    token: str | None,
    short_code: str | None,
    now: datetime | None = None,
) -> dict[str, Any]:
    ts = now or datetime.now(UTC)
    invalid = AppError("PICKUP_CODE_INVALID", "This code isn't valid.", http_status=404)
    row: ReturnPickupCode | None = None
    if token:
        key = token.strip().removeprefix("hm-return:")
        row = await db.scalar(
            select(ReturnPickupCode).where(ReturnPickupCode.token_hash == _sha(key))
        )
    elif short_code:
        row = await db.scalar(
            select(ReturnPickupCode)
            .join(Return, Return.id == ReturnPickupCode.return_id)
            .where(
                ReturnPickupCode.short_hash == _sha(short_code.strip()),
                ReturnPickupCode.revoked_at.is_(None),
                ReturnPickupCode.used_at.is_(None),
                Return.pickup_partner_id == actor.employee_id,
            )
            .order_by(ReturnPickupCode.created_at.desc())
            .limit(1)
        )
    if row is None or row.revoked_at is not None or row.used_at is not None:
        raise invalid
    if row.expires_at <= ts:
        raise AppError("PICKUP_CODE_EXPIRED", "This code has expired.", http_status=410)
    ret = await db.scalar(select(Return).where(Return.id == row.return_id))
    if (
        ret is None
        or ret.pickup_partner_id != actor.employee_id
        or ret.status != "pickup_scheduled"
    ):
        raise invalid
    cfg = await returns_settings(db, redis)
    lines = await _return_lines(db, ret)
    ois = [oi for _, oi in lines]
    value = sum(oi.line_total_paise // max(1, oi.qty_ordered) * ri.qty for ri, oi in lines)
    ex_label = None
    if ret.exchange_sku_id:
        exs = await db.get(Sku, ret.exchange_sku_id)
        ex_label = None if exs is None else exs.variant_key
    return {
        "returnId": ret.return_code,
        "items": [{"lineId": oi.line_code, "name": oi.name, "qty": ri.qty} for ri, oi in lines],
        "checklist": checklist_for(ois),
        "serialRequired": any(oi.serial_tracked for oi in ois),
        "photoRequired": {
            "aboveValue": value >= cfg["photoRequiredAbovePaise"],
            "reasons": sorted(
                {
                    str(ri.reason_code)
                    for ri, oi in lines
                    if ri.reason_code in _line_rules(oi).get("evidenceReasons", [])
                }
            ),
        },
        "exchange": {"label": ex_label, "state": ret.exchange_state}
        if ret.exchange_sku_id
        else None,
    }


async def record_check(
    db: AsyncSession,
    redis: Redis | None,
    *,
    actor: PermissionActor,
    return_code: str,
    checklist: list[dict[str, Any]],
    photos: list[str],
    serial_seen: str | None,
    mismatch: bool,
    note: str | None,
) -> dict[str, Any]:
    ret = await _return_for_rider(db, actor, return_code, lock=True)
    if ret.status != "pickup_scheduled":
        raise AppError("INVALID_STATE", "This pickup is already done", http_status=409)
    cfg = await returns_settings(db, redis)
    lines = await _return_lines(db, ret)
    ois = [oi for _, oi in lines]
    expected = checklist_for(ois)
    given = {str(c["key"]): bool(c.get("pass")) for c in checklist}
    if any(e["key"] not in given for e in expected):
        raise AppError("VALIDATION_ERROR", "Please answer every checklist item", http_status=422)
    result = [{**e, "pass": given[e["key"]]} for e in expected]
    failed = any(not r["pass"] for r in result)

    serial_match: bool | None = None
    swap = False
    tracked = [oi for oi in ois if oi.serial_tracked]
    if tracked:
        if not serial_seen:
            raise AppError("VALIDATION_ERROR", "Scan the serial number", http_status=422)
        serial_match = all(serial_seen.strip() in (oi.serial_numbers or []) for oi in tracked)
        swap = not serial_match
    value = sum(oi.line_total_paise // max(1, oi.qty_ordered) * ri.qty for ri, oi in lines)
    reason_hit = any(
        ri.reason_code in _line_rules(oi).get("evidenceReasons", []) for ri, oi in lines
    )
    if mismatch and (not note or not photos):
        raise AppError("EVIDENCE_REQUIRED", "Add a note and a photo for a mismatch.", 422)
    if (failed or value >= cfg["photoRequiredAbovePaise"] or reason_hit or swap) and not photos:
        raise AppError("EVIDENCE_REQUIRED", "Please add a photo so we can help faster.", 422)
    if len(photos) > cfg["maxPhotos"] + 3:
        raise AppError("VALIDATION_ERROR", "Too many photos", http_status=422)

    any_mismatch = mismatch or swap
    db.add(
        ReturnPickupCheck(
            return_id=ret.id,
            rider_id=actor.employee_id,
            checklist=result,
            photos=photos or None,
            serial_seen=serial_seen,
            serial_match=serial_match,
            mismatch=any_mismatch,
            mismatch_note=note,
        )
    )
    ret.mismatch = any_mismatch
    ret.swap_suspected = swap
    ret.refund_hold = any_mismatch
    exchange_blocked = False
    if ret.exchange_sku_id and (failed or any_mismatch):
        exchange_blocked = True
        if ret.exchange_reservation_id and ret.exchange_state in ("reserved", "ready"):
            await release_reservation(
                db, order_code=ret.exchange_reservation_id, actor_id=actor.employee_id
            )
        ret.exchange_state = "released"
    elif ret.exchange_sku_id:
        ret.exchange_state = "ready"
    await _audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="return.pickup_check",
        ret=ret,
        after={"failed": failed, "mismatch": any_mismatch, "swapSuspected": swap},
        reason=note,
    )
    if swap:
        await enqueue_event(
            db,
            event_type="return.update",
            recipient_type="role",
            target_role="support_lead",
            entity_code=ret.return_code,
            link="/portal/returns-desk",
            data={"message": f"Serial mismatch on return {ret.return_code}. Refund is on hold."},
            channels=("in_app",),
            dedupe_key=f"return.update:swap:{ret.return_code}",
            source=ret.source,
        )
    rider = await _rider_first_name(db, actor.employee_id) or "Your rider"
    await _notify_customer(db, ret, "return_handover_prompt", {"rider": rider}, dedupe="handover")
    await db.commit()
    await _push(redis, db, ret, "return.handover")
    return {
        "returnId": ret.return_code,
        "passed": not failed and not any_mismatch,
        "mismatch": any_mismatch,
        "swapSuspected": swap,
        "refundHold": ret.refund_hold,
        "exchangeBlocked": exchange_blocked,
    }


async def _handover_row(
    db: AsyncSession, ret: Return, check: ReturnPickupCheck, method: str, now: datetime
) -> None:
    db.add(
        ReturnPickupCheck(
            return_id=ret.id,
            rider_id=check.rider_id,
            checklist=check.checklist,
            photos=check.photos,
            serial_seen=check.serial_seen,
            serial_match=check.serial_match,
            mismatch=check.mismatch,
            mismatch_note=check.mismatch_note,
            customer_handover_at=now,
            handover_method=method,
        )
    )


async def handover_confirm(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    customer_code: str,
    return_code: str,
    kind: str = "handover",
) -> dict[str, Any]:
    ret = await _load_own(db, customer_id, return_code, lock=True)
    now = datetime.now(UTC)
    check = await _latest_check(db, ret.id)
    if kind == "exchange":
        if ret.exchange_state != "handed_over":
            raise AppError("INVALID_STATE", "There's no new item to confirm yet", http_status=409)
        ret.exchange_received_at = ret.exchange_received_at or now
        await _audit(
            db,
            actor_id=customer_code,
            actor_role="customer",
            action="return.exchange_received",
            ret=ret,
        )
        await db.commit()
        await _push(redis, db, ret)
        return {"returnId": ret.return_code, "exchangeReceived": True}
    if ret.status != "pickup_scheduled" or check is None:
        raise AppError("INVALID_STATE", "The rider hasn't checked the item yet", http_status=409)
    if check.customer_handover_at is None:
        await _handover_row(db, ret, check, "customer_app", now)
        await _audit(
            db, actor_id=customer_code, actor_role="customer", action="return.handover", ret=ret
        )
    await db.commit()
    await _push(redis, db, ret)
    return {"returnId": ret.return_code, "handedOver": True}


async def handover_otp(
    db: AsyncSession,
    redis: Redis | None,
    *,
    actor: PermissionActor,
    return_code: str,
    otp: str,
) -> dict[str, Any]:
    ret = await _return_for_rider(db, actor, return_code, lock=True)
    now = datetime.now(UTC)
    check = await _latest_check(db, ret.id)
    if ret.status != "pickup_scheduled" or check is None:
        raise AppError("INVALID_STATE", "Check the item first", http_status=409)
    row = await _active_code(db, ret, now)
    if row is None or not hmac.compare_digest(row.short_hash, _sha(otp.strip())):
        raise AppError("PICKUP_CODE_INVALID", "This code isn't valid.", http_status=404)
    if check.customer_handover_at is None:
        await _handover_row(db, ret, check, "otp", now)
    await db.commit()
    await _push(redis, db, ret)
    return {"returnId": ret.return_code, "handedOver": True}


async def exchange_handover(
    db: AsyncSession,
    redis: Redis | None,
    *,
    actor: PermissionActor,
    return_code: str,
) -> dict[str, Any]:
    ret = await _return_for_rider(db, actor, return_code, lock=True)
    check = await _latest_check(db, ret.id)
    if ret.exchange_sku_id is None or ret.exchange_state != "ready":
        raise AppError("INVALID_STATE", "There's no new item to hand over", http_status=409)
    if check is None or check.customer_handover_at is None:
        raise AppError("HANDOVER_REQUIRED", "The customer must hand over the old item first", 409)
    if ret.exchange_diff_state == "pending_payment":
        raise AppError(
            "EXCHANGE_PAYMENT_PENDING",
            "The customer has not paid the extra for the new size yet",
            http_status=409,
        )
    held = (
        await db.scalars(
            select(StockReservation)
            .where(
                StockReservation.order_code == ret.exchange_reservation_id,
                StockReservation.released_at.is_(None),
            )
            .with_for_update()
        )
    ).all()
    now = datetime.now(UTC)
    for res in held:
        st = await db.scalar(
            select(StockLevel)
            .where(StockLevel.sku_id == res.sku_id, StockLevel.warehouse_code == res.warehouse_code)
            .with_for_update()
        )
        if st is not None:
            st.reserved = max(0, st.reserved - res.qty)
            st.on_hand = max(0, st.on_hand - res.qty)
            st.version += 1
        res.released_at = now
        db.add(
            StockMovement(
                movement_code=await next_business_code(db, "MOV"),
                source=ret.source,
                warehouse_code=res.warehouse_code,
                sku_id=res.sku_id,
                qty=res.qty,
                from_state="reserved",
                to_state="sold",
                reason="dispatched",
                reference_code=ret.return_code,
                actor_id=actor.employee_id,
            )
        )
    ret.exchange_state = "handed_over"
    await _audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="return.exchange_handover",
        ret=ret,
    )
    await db.commit()
    await _push(redis, db, ret, "return.handover")
    return {"returnId": ret.return_code, "exchangeState": ret.exchange_state}


def _receipt_lines(
    ret: Return, check: ReturnPickupCheck, items: list[tuple[ReturnItem, OrderItem]], rider: str
) -> list[str]:
    done_at = to_ist(_utc(ret.picked_up_at or datetime.now(UTC))).strftime("%d %b %Y, %I:%M %p")
    out = [
        f"Return: {ret.return_code}",
        f"Picked up: {done_at} IST",
        f"Rider: {rider}",
        "",
        "Items",
    ]
    out += [f"  - {oi.name} x {ri.qty}" for ri, oi in items]
    out += ["", "Checklist"]
    out += [f"  [{'OK' if c.get('pass') else 'FAIL'}] {c.get('label')}" for c in check.checklist]
    out += ["", f"Photos taken: {len(check.photos or [])}"]
    if ret.mismatch:
        out.append("A mismatch was noted. The refund waits for the warehouse check.")
    out.append("Your refund is processed after the warehouse check.")
    return out


async def complete_pickup(
    db: AsyncSession,
    redis: Redis | None,
    *,
    actor: PermissionActor,
    return_code: str,
) -> dict[str, Any]:
    ret = await _return_for_rider(db, actor, return_code, lock=True)
    if ret.status == "qc_pending":
        return {"returnId": ret.return_code, "status": ret.status}
    if ret.status != "pickup_scheduled":
        raise AppError("INVALID_STATE", "This pickup is already done", http_status=409)
    check = await _latest_check(db, ret.id)
    if check is None or check.customer_handover_at is None:
        raise AppError(
            "HANDOVER_REQUIRED", "Ask the customer to confirm the handover first.", http_status=409
        )
    if ret.exchange_state == "handed_over" and ret.exchange_received_at is None:
        raise AppError(
            "EXCHANGE_CONFIRM_REQUIRED", "Ask the customer to confirm the new item.", 409
        )
    if ret.exchange_state in ("ready", "reserved"):
        raise AppError("EXCHANGE_PENDING", "Hand over the new item first.", http_status=409)
    cfg = await returns_settings(db, redis)
    now = datetime.now(UTC)
    ret.status = "qc_pending"
    ret.picked_up_at = now
    ret.qc_due_at = now + timedelta(hours=cfg["qcSlaHours"])
    code = await _active_code(db, ret, now)
    if code is not None:
        code.used_at = now
    await _audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="return.picked_up",
        ret=ret,
        before={"status": "pickup_scheduled"},
        after={"status": "qc_pending"},
    )
    await _notify_customer(
        db, ret, "return_picked_up", {"hours": cfg["qcSlaHours"]}, dedupe="picked"
    )
    await db.commit()
    await _push(redis, db, ret)
    return {"returnId": ret.return_code, "status": ret.status}


async def receipt_pdf(db: AsyncSession, *, customer_id: UUID, return_code: str) -> bytes:
    ret = await _load_own(db, customer_id, return_code)
    check = await _latest_check(db, ret.id)
    if ret.picked_up_at is None or check is None:
        raise AppError("NOT_FOUND", "The receipt isn't ready yet", http_status=404)
    rider = await _rider_first_name(db, check.rider_id) or "Rider"
    items = await _return_lines(db, ret)
    return render_simple_pdf_bytes(
        "HyperMart return receipt", _receipt_lines(ret, check, items, rider)
    )


async def list_rider_returns(db: AsyncSession, *, actor: PermissionActor) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(Return, Order.order_code)
            .join(Order, Order.id == Return.order_id)
            .where(
                Return.flow == "v2",
                Return.pickup_partner_id == actor.employee_id,
                Return.status == "pickup_scheduled",
            )
            .order_by(Return.pickup_date, Return.created_at)
        )
    ).all()
    out: list[dict[str, Any]] = []
    for r, oc in rows:
        lines = await _return_lines(db, r)
        exs = await db.get(Sku, r.exchange_sku_id) if r.exchange_sku_id else None
        out.append(
            {
                "returnId": r.return_code,
                "orderCode": oc,
                "slot": r.pickup_slot_label,
                "items": [{"name": oi.name, "qty": ri.qty} for ri, oi in lines],
                "exchangeLabel": exs.variant_key if exs else None,
            }
        )
    return out


# ── QC, refund, after-QC choices ────────────────────────────────────────────


async def _refund_amount(
    db: AsyncSession, order: Order, lines: list[tuple[ReturnItem, OrderItem]]
) -> int:
    gross = sum(oi.line_total_paise // max(1, oi.qty_ordered) * ri.qty for ri, oi in lines)
    prior = int(
        (
            await db.scalar(
                select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                    Refund.order_id == order.id, Refund.status != "rejected"
                )
            )
        )
        or 0
    )
    return max(0, min(gross, order.final_payable_paise - prior))


async def _pay_out(
    db: AsyncSession,
    ret: Return,
    order: Order,
    amount: int,
    method: str,
    reason: str,
    actor_id: str,
) -> tuple[str, Refund | None]:
    """Wallet is credited right away; the original payment goes to the finance release queue."""
    payment = await db.scalar(
        select(Payment)
        .where(
            Payment.order_id == order.id, Payment.status.in_(("successful", "partially_refunded"))
        )
        .order_by(Payment.created_at.desc())
        .limit(1)
    )
    if method == "original" and payment is not None and order.payment_method != "wallet":
        ref = await create_refund(
            db,
            order=order,
            payment=payment,
            amount_paise=amount,
            reason=reason,
            refund_source="return",
            initiated_by=actor_id,
            auto_release=False,
        )
        ref.return_id = ret.id
        return "original", ref
    db.add(
        WalletLedger(
            source=order.source,
            customer_id=order.customer_id,
            delta_paise=amount,
            reason=reason,
            reference_code=ret.return_code,
        )
    )
    await db.flush()
    return "wallet", None


async def qc_queue(db: AsyncSession, *, actor: PermissionActor) -> list[dict[str, Any]]:
    stmt = (
        select(Return, Order)
        .join(Order, Order.id == Return.order_id)
        .where(Return.flow == "v2", Return.status == "qc_pending")
        .order_by(Return.qc_due_at.asc())
    )
    if actor.scope == "own_warehouse":
        stmt = stmt.where(Order.warehouse_code == actor.warehouse_code)
    now = datetime.now(UTC)
    out: list[dict[str, Any]] = []
    for r, _o in (await db.execute(stmt)).all():
        detail = await get_detail(db, return_code=r.return_code, staff=True)
        age_h = (now - _utc(r.picked_up_at or r.created_at)).total_seconds() / 3600
        detail["ageHours"] = round(age_h, 1)
        detail["overdue"] = bool(r.qc_due_at and _utc(r.qc_due_at) < now)
        detail["qcDueAt"] = _iso(r.qc_due_at)
        lines = await _return_lines(db, r)
        check = await _latest_check(db, r.id)
        detail["serials"] = [
            {
                "lineId": oi.line_code,
                "expected": list(oi.serial_numbers or []),
                "seen": check.serial_seen if check else None,
                "match": check.serial_match if check else None,
            }
            for _, oi in lines
            if oi.serial_tracked
        ]
        out.append(detail)
    return out


async def qc_decide(
    db: AsyncSession,
    redis: Redis | None,
    *,
    actor: PermissionActor,
    return_code: str,
    result: str,
    notes: str | None,
    photos: list[str],
) -> dict[str, Any]:
    ret = await db.scalar(
        select(Return)
        .where(Return.return_code == return_code, Return.flow == "v2")
        .with_for_update()
    )
    if ret is None:
        raise AppError("NOT_FOUND", "Return not found", http_status=404)
    order = await db.scalar(select(Order).where(Order.id == ret.order_id).with_for_update())
    if order is None or (
        actor.scope == "own_warehouse" and order.warehouse_code != actor.warehouse_code
    ):
        raise AppError("NOT_FOUND", "Return not found", http_status=404)
    if ret.status != "qc_pending":
        if ret.qc_result == result and ret.qc_by:
            return {"returnId": ret.return_code, "status": ret.status, "idempotent": True}
        raise AppError("INVALID_STATE", "This return isn't waiting for a check", http_status=409)
    now = datetime.now(UTC)
    lines = await _return_lines(db, ret)
    refund_code: str | None = None
    if result == "failed":
        if not notes or not photos:
            raise AppError("EVIDENCE_REQUIRED", "Add a reason and a photo to fail a return.", 422)
        ret.qc_result = "failed"
        ret.status = "qc_failed"
        await _return_exchange_extra(db, ret)
        if ret.exchange_reservation_id and ret.exchange_state in ("reserved", "ready"):
            await release_reservation(
                db, order_code=ret.exchange_reservation_id, actor_id=actor.employee_id
            )
            ret.exchange_state = "released"
        await _audit(
            db,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="returns.qc.fail",
            ret=ret,
            before={"status": "qc_pending"},
            after={"status": "qc_failed"},
            reason=notes,
        )
        await _notify_customer(db, ret, "return_qc_failed", {"reason": notes}, dedupe="qc")
    else:
        ret.qc_result = "passed"
        ret.refund_hold = False
        for ri, oi in lines:
            await restock_return(
                db,
                return_code=ret.return_code,
                warehouse_code=order.warehouse_code,
                sku_id=oi.sku_id,
                qty=ri.qty,
                actor_id=actor.employee_id,
            )
        if ret.resolution == "size_exchange" and ret.exchange_state == "handed_over":
            ret.status = "exchanged"
            if ret.exchange_diff_state == "refund_due" and ret.exchange_diff_paise:
                await _pay_out(
                    db,
                    ret,
                    order,
                    -int(ret.exchange_diff_paise),
                    ret.refund_method or "original",
                    f"Price difference for exchange {ret.return_code}",
                    actor.employee_id,
                )
                ret.exchange_diff_state = "refunded"
            exs = await db.get(Sku, ret.exchange_sku_id) if ret.exchange_sku_id else None
            await _notify_customer(
                db, ret, "return_exchanged", {"size": exs.variant_key if exs else ""}, dedupe="qc"
            )
        else:
            amount = await _refund_amount(db, order, lines)
            method = ret.refund_method or "original"
            if amount > 0:
                method, ref = await _pay_out(
                    db,
                    ret,
                    order,
                    amount,
                    method,
                    f"Return {ret.return_code} accepted",
                    actor.employee_id,
                )
                ret.refund_id = ref.id if ref else None
                refund_code = ref.refund_code if ref else None
            ret.refund_method = method
            ret.status = "refunded"
            await _notify_customer(
                db,
                ret,
                "return_qc_passed",
                {
                    "amount": _rupees(amount),
                    "method": "wallet" if method == "wallet" else "original payment",
                },
                dedupe="qc",
            )
        await _audit(
            db,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="returns.qc.pass",
            ret=ret,
            before={"status": "qc_pending"},
            after={"status": ret.status, "refundCode": refund_code},
            reason=notes,
        )
    ret.qc_by = actor.employee_id
    ret.qc_at = now
    ret.qc_notes = notes
    ret.qc_photos = photos or None
    await db.commit()
    await _push(redis, db, ret)
    return {
        "returnId": ret.return_code,
        "status": ret.status,
        "qcResult": ret.qc_result,
        "refundCode": refund_code,
    }


async def partial_refund_offer(
    db: AsyncSession,
    redis: Redis | None,
    *,
    actor: PermissionActor,
    return_code: str,
    amount_paise: int,
    note: str,
) -> dict[str, Any]:
    ret = await db.scalar(
        select(Return)
        .where(Return.return_code == return_code, Return.flow == "v2")
        .with_for_update()
    )
    if ret is None:
        raise AppError("NOT_FOUND", "Return not found", http_status=404)
    if ret.status not in ("qc_failed", "partial_refund_offered"):
        raise AppError("INVALID_STATE", "A partial refund needs a failed check", http_status=409)
    order = await db.get(Order, ret.order_id)
    cap = await _refund_amount(db, order, await _return_lines(db, ret)) if order else 0
    if amount_paise <= 0 or amount_paise > cap:
        raise AppError("VALIDATION_ERROR", "Choose an amount up to the item value", http_status=422)
    ret.partial_refund_paise = amount_paise
    ret.status = "partial_refund_offered"
    await _audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="returns.partial_refund",
        ret=ret,
        after={"amountPaise": amount_paise},
        reason=note,
    )
    await _notify_customer(
        db,
        ret,
        "return_qc_failed",
        {"reason": f"We can offer a partial refund of ₹{_rupees(amount_paise)}"},
        dedupe=f"partial-{amount_paise}",
    )
    await db.commit()
    await _push(redis, db, ret)
    return {"returnId": ret.return_code, "status": ret.status, "amountPaise": amount_paise}


async def qc_choice(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer_id: UUID,
    customer_code: str,
    return_code: str,
    choice: str,
) -> dict[str, Any]:
    ret = await _load_own(db, customer_id, return_code, lock=True)
    if ret.status not in ("qc_failed", "partial_refund_offered"):
        raise AppError("INVALID_STATE", "Nothing to choose right now", http_status=409)
    order = await db.scalar(select(Order).where(Order.id == ret.order_id).with_for_update())
    if order is None:
        raise AppError("NOT_FOUND", "Return not found", http_status=404)
    if choice == "accept_partial":
        if ret.status != "partial_refund_offered" or not ret.partial_refund_paise:
            raise AppError("INVALID_STATE", "There's no offer to accept", http_status=409)
        method, ref = await _pay_out(
            db,
            ret,
            order,
            int(ret.partial_refund_paise),
            ret.refund_method or "original",
            f"Return {ret.return_code} partial refund",
            customer_code,
        )
        ret.refund_method = method
        ret.refund_id = ref.id if ref else None
        ret.status = "closed"
    elif choice == "send_back":
        ret.status = "returned_to_customer"
    else:
        raise AppError("VALIDATION_ERROR", "Choose an option", http_status=422)
    await _audit(
        db,
        actor_id=customer_code,
        actor_role="customer",
        action=f"return.{choice}",
        ret=ret,
        after={"status": ret.status},
    )
    await db.commit()
    await _push(redis, db, ret)
    return {"returnId": ret.return_code, "status": ret.status}


async def staff_list(db: AsyncSession, *, status_filter: str | None = None) -> list[dict[str, Any]]:
    stmt = (
        select(Return, Order.order_code)
        .join(Order, Order.id == Return.order_id)
        .where(Return.flow == "v2")
        .order_by(Return.created_at.desc())
        .limit(200)
    )
    if status_filter:
        stmt = stmt.where(Return.status == status_filter)
    return [
        {
            "returnId": r.return_code,
            "orderCode": oc,
            "status": r.status,
            "mismatch": r.mismatch,
            "swapSuspected": r.swap_suspected,
            "refundHold": r.refund_hold,
            "createdAt": r.created_at.isoformat(),
        }
        for r, oc in (await db.execute(stmt)).all()
    ]


# ── jobs ────────────────────────────────────────────────────────────────────


async def expire_pickup_codes_in_session(db: AsyncSession, now: datetime | None = None) -> int:
    ts = now or datetime.now(UTC)
    rows = (
        await db.scalars(
            select(ReturnPickupCode)
            .where(
                ReturnPickupCode.expires_at <= ts,
                ReturnPickupCode.revoked_at.is_(None),
                ReturnPickupCode.used_at.is_(None),
            )
            .with_for_update(skip_locked=True)
        )
    ).all()
    for r in rows:
        r.revoked_at = ts
    await db.commit()
    return len(rows)


async def qc_sla_alerts_in_session(db: AsyncSession, now: datetime | None = None) -> int:
    ts = now or datetime.now(UTC)
    rows = (
        await db.execute(
            select(Return, Order.warehouse_code)
            .join(Order, Order.id == Return.order_id)
            .where(
                Return.flow == "v2",
                Return.status == "qc_pending",
                Return.qc_due_at < ts,
                Return.qc_alerted_at.is_(None),
            )
            .with_for_update(skip_locked=True, of=Return)
        )
    ).all()
    for r, wh in rows:
        r.qc_alerted_at = ts
        await enqueue_event(
            db,
            event_type="return.update",
            recipient_type="role",
            target_role="warehouse_manager",
            warehouse_code=wh,
            entity_code=r.return_code,
            link="/warehouse/returns/qc",
            data={"message": f"Return {r.return_code} is past its QC deadline."},
            channels=("in_app",),
            dedupe_key=f"return.update:qc-sla:{r.return_code}",
            source=r.source,
        )
    await db.commit()
    return len(rows)
