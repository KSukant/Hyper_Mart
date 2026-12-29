"""Phone Orders ("Order on call") service: lookup, OTP confirmation, payment links, ARQ expiry."""

from __future__ import annotations

import hashlib
import json
import secrets
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code, next_order_code
from app.core.masking import mask_address, mask_name
from app.core.security import (
    generate_otp,
    hmac_sha256,
    hmac_verify,
    mask_phone,
    normalize_indian_phone,
)
from app.integrations.email_resend import send_email
from app.integrations.msg91 import send_transactional_sms
from app.integrations.razorpay import RazorpayGateway
from app.models.catalogue import Price, Product, Sku
from app.models.checkout_v2 import CheckoutSession
from app.models.governance import AuditLog
from app.models.identity import Customer, CustomerAddress, Staff
from app.models.inventory import Bin, StockLevel, StockReservation
from app.models.orders import Order, OrderItem, OrderStatusHistory
from app.models.payments import Payment
from app.models.phone_orders import PaymentLink, PhoneOrderOtp
from app.models.refunds import Refund
from app.services.checkout_v2_service import (
    HOLD_TTL_SECONDS,
    PatchCheckoutSessionIn,
    SessionItemIn,
    _build_session_quote,
    _reserve_session_stock,
    _resolve_items_snapshot,
    patch_checkout_session,
    record_checkout_event,
)
from app.services.cod_protection_service import evaluate_cod_gate, get_or_create_trust
from app.services.compat_service import assert_compat_ack, order_item_stamp, primary_device
from app.services.customer_contact import reveal_customer_contact
from app.services.inventory_service import release_reservation
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.order_edit_service import _window as _order_edit_window
from app.services.payment_service import start_online_payment, verify_browser_payment
from app.services.pricing_engine import get_effective_settings
from app.services.realtime_bus import publish_realtime_event
from app.services.returns_policy_service import (
    assert_checkout_ack,
    checkout_return_rules,
    stamp_for,
)
from app.services.serviceability import (
    release_slot_capacity,
    require_serviceable,
    reserve_slot_capacity,
)
from app.services.shipment_service import create_shipments_for_order
from app.services.substitution_service import normalize_pref

_DEFAULT_PHONE_SETTINGS: dict[str, Any] = {
    "enabled": True,
    "number": "",
    "hours": "08:00-21:00",
    "otpTtlMinutes": 10,
    "otpMaxAttempts": 3,
    "otpLockMinutes": 15,
    "draftTtlMinutes": 30,
    "paymentLinkTtlMinutes": 120,
    "duplicateWindowMinutes": 120,
    "duplicateSimilarityPct": 60,
}


async def get_phone_order_settings(db: AsyncSession, redis: Redis | None) -> dict[str, Any]:
    effective = await get_effective_settings(db, redis)
    raw = effective.get("phone_orders")
    merged = dict(_DEFAULT_PHONE_SETTINGS)
    if isinstance(raw, dict):
        merged.update({k: v for k, v in raw.items() if v is not None})
    return merged


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _mask_address_row(addr: CustomerAddress) -> dict[str, Any]:
    return {
        "id": str(addr.id),
        "addressCode": addr.address_code,
        "label": addr.label,
        "area": addr.area,
        "pincode": addr.pincode,
        "landmark": addr.landmark or "",
        "maskedLine": (
            f"Flat \u25cf\u25cf, \u25cf\u25cf\u25cf\u25cf, {mask_address(addr.area, addr.pincode)}"
        ),
    }


async def _audit(
    db: AsyncSession,
    *,
    actor_id: str,
    actor_role: str,
    action: str,
    entity: str,
    entity_code: str,
    reason: str | None = None,
    after: dict[str, Any] | None = None,
) -> None:
    code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=code,
            actor_id=actor_id,
            actor_role=actor_role,
            action=action,
            entity=entity,
            entity_code=entity_code,
            reason=reason,
            after_state=json.dumps(after, default=str) if after is not None else None,
        )
    )


async def _cod_trust_label(db: AsyncSession, customer: Customer) -> str:
    trust = await get_or_create_trust(db, customer.id)
    return str(trust.cod_tier)


async def _build_masked_customer_payload(
    db: AsyncSession,
    *,
    customer: Customer,
    po_settings: dict[str, Any],
    now: datetime,
) -> dict[str, Any]:
    addresses = list(
        (
            await db.scalars(
                select(CustomerAddress)
                .where(CustomerAddress.customer_id == customer.id)
                .order_by(CustomerAddress.created_at.desc())
            )
        ).all()
    )
    last_order = await db.scalar(
        select(Order)
        .where(Order.customer_id == customer.id, Order.status != "cancelled")
        .order_by(Order.created_at.desc())
    )
    last_order_summary: dict[str, Any] | None = None
    if last_order is not None:
        items = (
            await db.execute(
                select(OrderItem, Sku.sku_code)
                .join(Sku, Sku.id == OrderItem.sku_id)
                .where(OrderItem.order_id == last_order.id)
                .order_by(OrderItem.line_code.asc())
            )
        ).all()
        last_order_summary = {
            "orderCode": last_order.order_code,
            "placedAt": last_order.created_at.isoformat(),
            "status": last_order.status,
            "items": [
                {"name": oi.name, "qty": oi.qty_ordered, "skuCode": scode} for oi, scode in items
            ],
        }

    open_order_info: dict[str, Any] | None = None
    if last_order is not None and last_order.status in ("placed", "confirmed", "released"):
        win = _order_edit_window(
            last_order,
            minutes=90 if last_order.payment_method != "cod" else 5,
            started=False,
            now=now,
            closed_text="Add-items window closed",
        )
        if win.get("allowed"):
            open_order_info = {
                "orderCode": last_order.order_code,
                "status": last_order.status,
                "addWindowEndsAt": win.get("until"),
            }

    dup_cutoff = now - timedelta(minutes=int(po_settings["duplicateWindowMinutes"]))
    recent_order = await db.scalar(
        select(Order)
        .where(
            Order.customer_id == customer.id,
            Order.status != "cancelled",
            Order.created_at >= dup_cutoff,
        )
        .order_by(Order.created_at.desc())
    )
    recent_hint = (
        {
            "orderCode": recent_order.order_code,
            "placedAt": recent_order.created_at.isoformat(),
            "minutesAgo": max(0, int((now - recent_order.created_at).total_seconds() // 60)),
        }
        if recent_order is not None
        else None
    )

    first_name = (customer.full_name.strip().split() or [""])[0]
    return {
        "found": True,
        "id": str(customer.id),
        "customerCode": customer.customer_code,
        "firstName": first_name,
        "name": mask_name(customer.full_name),
        "phoneMasked": mask_phone(customer.phone_e164 or ""),
        "hasEmail": bool(customer.email),
        "codTrustLevel": await _cod_trust_label(db, customer),
        "addresses": [_mask_address_row(a) for a in addresses],
        "lastOrder": last_order_summary,
        "openOrder": open_order_info,
        "recentOrderHint": recent_hint,
        "masked": True,
    }


async def lookup_customer_by_phone(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    raw_phone: str,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    phone_e164 = normalize_indian_phone(raw_phone)
    po_settings = await get_phone_order_settings(db, redis)
    customer = await db.scalar(select(Customer).where(Customer.phone_e164 == phone_e164))
    await _audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="phone_order.customer_lookup",
        entity="customer",
        entity_code=customer.customer_code if customer else mask_phone(phone_e164),
        after={"found": customer is not None, "phoneMasked": mask_phone(phone_e164)},
    )
    await db.commit()
    if customer is None:
        return {"found": False, "phoneMasked": mask_phone(phone_e164)}
    return await _build_masked_customer_payload(
        db, customer=customer, po_settings=po_settings, now=now
    )


async def create_customer_by_staff(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    raw_phone: str,
    name: str,
    email: str | None,
    address_input: dict[str, Any],
) -> dict[str, Any]:
    now = datetime.now(UTC)
    phone_e164 = normalize_indian_phone(raw_phone)
    existing = await db.scalar(select(Customer).where(Customer.phone_e164 == phone_e164))
    if existing is not None:
        raise AppError(
            "CUSTOMER_EXISTS",
            "A customer with this phone number already exists.",
            http_status=409,
        )

    pincode = str(address_input.get("pincode") or "").strip()
    pin, _wh, _ = await require_serviceable(db, pincode)
    cleaned_name = name.strip()
    if len(cleaned_name) < 2:
        raise AppError("VALIDATION_ERROR", "Customer name is required.", http_status=422)

    cleaned_email = email.strip().lower() if email and email.strip() else None
    cust_code = await next_business_code(db, "CU", pad=4)
    customer = Customer(
        customer_code=cust_code,
        full_name=cleaned_name,
        phone_e164=phone_e164,
        email=cleaned_email,
        otp_verified=False,
        profile_completed=True,
        terms_accepted_version="v1",
        terms_accepted_at=now,
        created_via="phone_staff",
        created_by_staff_id=actor.staff.id,
        terms_ack_method="verbal_call",
        terms_ack_staff_id=actor.staff.id,
    )
    db.add(customer)
    await db.flush()

    addr_code = await next_business_code(db, "ADR", pad=4)
    addr = CustomerAddress(
        customer_id=customer.id,
        address_code=addr_code,
        label=str(address_input.get("label") or "Home")[:32],
        recipient_name=cleaned_name,
        phone_e164=phone_e164,
        line1=str(address_input.get("line1") or "").strip(),
        line2=(str(address_input.get("line2") or "").strip() or None),
        landmark=(str(address_input.get("landmark") or "").strip() or None),
        area=str(address_input.get("area") or pin.area).strip(),
        city="Coimbatore",
        state="Tamil Nadu",
        pincode=pincode,
        access_json=address_input.get("access")
        if isinstance(address_input.get("access"), dict)
        else None,
    )
    if len(addr.line1) < 3:
        raise AppError("VALIDATION_ERROR", "Street address is required.", http_status=422)
    db.add(addr)
    await db.flush()

    await _audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="phone_order.customer_created",
        entity="customer",
        entity_code=customer.customer_code,
        after={"createdVia": "phone_staff", "pincode": pincode},
    )
    await db.commit()
    po_settings = await get_phone_order_settings(db, redis)
    return await _build_masked_customer_payload(
        db, customer=customer, po_settings=po_settings, now=now
    )


async def reveal_phone_customer_field(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    customer_id: UUID,
    field: str,
    reason: str,
) -> dict[str, Any]:
    full_actor = replace(actor, scope="all")
    res = await reveal_customer_contact(
        db, actor=full_actor, customer_id=customer_id, reason=reason
    )
    if field == "email":
        return {"field": "email", "value": res.get("email"), "masked": False}
    if field == "phone":
        return {"field": "phone", "value": res.get("phone"), "masked": False}
    if field == "address":
        return {"field": "address", "addresses": res.get("addresses", []), "masked": False}
    return res


async def search_phone_products(
    db: AsyncSession, *, query: str, limit: int = 20
) -> list[dict[str, Any]]:
    q = query.strip()
    stmt = (
        select(Product, Sku, StockLevel, Price)
        .join(Sku, Sku.product_id == Product.id)
        .outerjoin(
            StockLevel,
            (StockLevel.sku_id == Sku.id) & (StockLevel.warehouse_code == "wh-cbe-01"),
        )
        .outerjoin(Price, (Price.sku_id == Sku.id) & (Price.city_code == "cbe"))
        .where(Product.active.is_(True), Sku.active.is_(True))
    )
    if q:
        like = f"%{q}%"
        stmt = stmt.where(Product.name.ilike(like) | Sku.sku_code.ilike(like))
    stmt = stmt.order_by(Product.name.asc(), Sku.sku_code.asc()).limit(limit)
    rows = (await db.execute(stmt)).all()
    out: list[dict[str, Any]] = []
    for prod, sku, sl, pr in rows:
        avail = (
            max(0, int(sl.on_hand - sl.reserved - sl.picked - sl.packed - sl.damaged))
            if sl is not None
            else 0
        )
        out.append(
            {
                "productCode": prod.product_code,
                "slug": prod.slug,
                "name": prod.name,
                "department": prod.department,
                "imageUrl": None,
                "skuId": str(sku.id),
                "skuCode": sku.sku_code,
                "variantLabel": sku.variant_key,
                "pricePaise": int(pr.price_paise if pr else 0),
                "mrpPaise": int(pr.mrp_paise if pr else 0),
                "stockAvailable": avail,
                "soldByWeight": bool(sku.sold_by_weight),
                "returnPolicyCode": prod.return_policy_code,
            }
        )
    return out


async def _load_staff_session(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    session_code: str,
    for_update: bool = False,
) -> CheckoutSession:
    stmt = select(CheckoutSession).where(
        CheckoutSession.session_code == session_code,
        CheckoutSession.source == "phone",
    )
    if for_update:
        stmt = stmt.with_for_update()
    sess = await db.scalar(stmt)
    if sess is None:
        raise AppError("NOT_FOUND", "Phone order session not found", http_status=404)
    if actor.scope == "own_records" and sess.created_by_staff_id != actor.staff.id:
        raise AppError("NOT_FOUND", "Phone order session not found", http_status=404)
    return sess


async def _check_duplicate_order(
    db: AsyncSession,
    *,
    customer_id: UUID,
    items_json: list[dict[str, Any]],
    po_settings: dict[str, Any],
    now: datetime,
) -> dict[str, Any] | None:
    if not items_json:
        return None
    new_skus = {str(it.get("skuCode")) for it in items_json if it.get("skuCode")}
    if not new_skus:
        return None

    cutoff = now - timedelta(minutes=int(po_settings["duplicateWindowMinutes"]))
    recent_orders = list(
        (
            await db.scalars(
                select(Order)
                .where(
                    Order.customer_id == customer_id,
                    Order.status != "cancelled",
                    Order.created_at >= cutoff,
                )
                .order_by(Order.created_at.desc())
            )
        ).all()
    )
    threshold = int(po_settings["duplicateSimilarityPct"])
    for ord_row in recent_orders:
        old_skus = set(
            (
                await db.execute(
                    select(Sku.sku_code)
                    .join(OrderItem, OrderItem.sku_id == Sku.id)
                    .where(OrderItem.order_id == ord_row.id)
                )
            )
            .scalars()
            .all()
        )
        if not old_skus:
            continue
        overlap = round((len(new_skus & old_skus) / len(new_skus)) * 100)
        if overlap >= threshold:
            return {
                "orderCode": ord_row.order_code,
                "placedAt": ord_row.created_at.isoformat(),
                "minutesAgo": max(0, int((now - ord_row.created_at).total_seconds() // 60)),
                "similarityPct": overlap,
            }
    return None


def _parse_verbal_notes(raw_notes: str | None) -> dict[str, Any]:
    if not raw_notes:
        return {}
    try:
        parsed = json.loads(raw_notes)
        return parsed if isinstance(parsed, dict) else {}
    except ValueError:
        return {}


async def _serialize_phone_session(
    db: AsyncSession,
    redis: Redis,
    *,
    sess: CheckoutSession,
    now: datetime,
) -> dict[str, Any]:
    po_settings = await get_phone_order_settings(db, redis)
    dup = await _check_duplicate_order(
        db,
        customer_id=sess.customer_id,
        items_json=sess.items_json,
        po_settings=po_settings,
        now=now,
    )
    customer = await db.scalar(select(Customer).where(Customer.id == sess.customer_id))
    payable = int(sess.quote_json.get("summary", {}).get("totalPaise", 0))
    cod_gate = None
    if customer is not None and payable > 0:
        cod_gate = await evaluate_cod_gate(
            db, customer_id=customer.id, payable_paise=payable, redis=redis
        )
    return {
        "sessionCode": sess.session_code,
        "customerId": str(sess.customer_id),
        "status": sess.status,
        "items": sess.items_json,
        "addressId": str(sess.address_id) if sess.address_id else None,
        "slotDate": sess.slot_date.isoformat() if sess.slot_date else None,
        "slotCode": sess.slot_code,
        "paymentMethod": sess.payment_method,
        "substitutionPref": sess.substitution_pref,
        **(await checkout_return_rules(db, sess)),
        "returnRulesAckLines": sess.return_rules_ack_lines or [],
        "compatAckSkus": sess.compat_ack_skus or [],
        "verbalNotes": _parse_verbal_notes(sess.notes),
        "quote": sess.quote_json,
        "quoteVersion": sess.quote_version,
        "duplicateWarning": dup,
        "codGate": cod_gate,
        "orderCode": sess.order_code,
        "holdExpiresAt": sess.hold_expires_at.isoformat() if sess.hold_expires_at else None,
    }


async def create_phone_session(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    customer_id: UUID,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    po_settings = await get_phone_order_settings(db, redis)
    if not po_settings.get("enabled", True):
        raise AppError("FEATURE_DISABLED", "Phone orders are currently disabled.", http_status=403)
    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    if customer is None or customer.blocked:
        raise AppError("NOT_FOUND", "Customer not found", http_status=404)

    default_addr = await db.scalar(
        select(CustomerAddress)
        .where(CustomerAddress.customer_id == customer.id)
        .order_by(CustomerAddress.created_at.desc())
    )
    sess_code = await next_business_code(db, "PO", pad=6)
    sess = CheckoutSession(
        session_code=sess_code,
        customer_id=customer.id,
        source="phone",
        created_by_staff_id=actor.staff.id,
        items_json=[],
        address_id=default_addr.id if default_addr else None,
        substitution_pref="remove_refund",
        quote_json={"summary": {"totalPaise": 0}, "lines": []},
        quote_version=1,
        status="open",
        hold_expires_at=now + timedelta(minutes=int(po_settings["draftTtlMinutes"])),
    )
    db.add(sess)
    await db.commit()
    return await _serialize_phone_session(db, redis, sess=sess, now=now)


async def same_as_last_order(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    session_code: str,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    sess = await _load_staff_session(db, actor=actor, session_code=session_code, for_update=True)
    last_order = await db.scalar(
        select(Order)
        .where(Order.customer_id == sess.customer_id, Order.status != "cancelled")
        .order_by(Order.created_at.desc())
    )
    if last_order is None:
        raise AppError("NOT_FOUND", "No previous order found for this customer", http_status=404)

    oi_rows = (
        await db.execute(
            select(OrderItem, Sku)
            .join(Sku, Sku.id == OrderItem.sku_id)
            .where(OrderItem.order_id == last_order.id)
        )
    ).all()
    requested: list[SessionItemIn] = []
    unavailable: list[str] = []
    for oi, sku in oi_rows:
        if not sku.active:
            unavailable.append(oi.name)
            continue
        requested.append(
            SessionItemIn(
                skuCode=sku.sku_code,
                qty=oi.qty_ordered,
                weightGrams=oi.estimated_weight_grams,
            )
        )

    customer = await db.scalar(select(Customer).where(Customer.id == sess.customer_id))
    assert customer is not None
    snapshot = (
        await _resolve_items_snapshot(
            db, source="buy_now", customer_id=sess.customer_id, items_in=requested
        )
        if requested
        else []
    )
    address = (
        await db.scalar(select(CustomerAddress).where(CustomerAddress.id == sess.address_id))
        if sess.address_id
        else None
    )
    quote, applied_offer, credits_applied, _changes = await _build_session_quote(
        db,
        redis,
        customer=customer,
        items_snapshot=snapshot,
        address=address,
        payment_method=sess.payment_method or "cod",
        gift_wrap=False,
        installation_slot=None,
        selected_offer_code=None,
        manual_offer_choice=False,
        requested_credits_paise=0,
        exchange_credit_paise=0,
        prev_quote=sess.quote_json,
        at=now,
    )
    sess.items_json = snapshot
    sess.quote_json = quote
    sess.quote_version += 1
    sess.applied_offer_code = applied_offer
    sess.credits_applied_paise = credits_applied
    if snapshot:
        hold_exp, _issues = await _reserve_session_stock(
            db,
            session_code=sess.session_code,
            warehouse_code="wh-cbe-01",
            items_snapshot=snapshot,
        )
        if hold_exp is not None:
            sess.hold_expires_at = hold_exp
    await db.commit()
    payload = await _serialize_phone_session(db, redis, sess=sess, now=now)
    payload["unavailableItems"] = unavailable
    return payload


async def patch_phone_session(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    session_code: str,
    body: dict[str, Any],
) -> dict[str, Any]:
    now = datetime.now(UTC)
    sess = await _load_staff_session(db, actor=actor, session_code=session_code, for_update=True)
    if sess.status not in ("open", "awaiting_otp"):
        raise AppError("SESSION_CLOSED", "Session can no longer be edited", http_status=409)

    verbal_notes = _parse_verbal_notes(sess.notes)
    if isinstance(body.get("verbalNotes"), dict):
        verbal_notes.update(body["verbalNotes"])

    patch_in = PatchCheckoutSessionIn(
        items=[SessionItemIn(**it) for it in body["items"]]
        if isinstance(body.get("items"), list)
        else None,
        addressId=UUID(body["addressId"]) if body.get("addressId") else None,
        slotDate=body.get("slotDate"),
        slotCode=body.get("slotCode"),
        paymentMethod=body.get("paymentMethod"),
        substitutionPref=body.get("substitutionPref"),
        returnRulesAck=bool(body["returnRulesAckLines"])
        if body.get("returnRulesAckLines") is not None
        else None,
        compatAck=body.get("compatAckSkus"),
        notes=json.dumps(verbal_notes) if verbal_notes else None,
    )
    await patch_checkout_session(
        db,
        redis,
        customer_id=sess.customer_id,
        session_code=sess.session_code,
        payload=patch_in,
        at=now,
    )
    await db.commit()
    await db.refresh(sess)
    return await _serialize_phone_session(db, redis, sess=sess, now=now)


async def send_phone_order_otp(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    session_code: str,
    settings: Settings | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    cfg = settings or get_settings()
    po_settings = await get_phone_order_settings(db, redis)
    sess = await _load_staff_session(db, actor=actor, session_code=session_code, for_update=True)
    if not sess.items_json:
        raise AppError("EMPTY_ITEMS", "Add at least one item before sending code", http_status=422)
    if sess.address_id is None or sess.slot_date is None or not sess.slot_code:
        raise AppError("ADDRESS_SLOT_REQUIRED", "Select address and delivery slot", http_status=422)

    lock_key = f"hm:po:lock:{sess.id}"
    if await redis.get(lock_key):
        raise AppError(
            "OTP_LOCKED",
            "Too many wrong attempts. Try again later.",
            http_status=423,
        )

    cooldown_key = f"hm:po:cd:{sess.id}"
    if await redis.get(cooldown_key):
        ttl = max(1, int(await redis.ttl(cooldown_key)))
        raise AppError(
            "OTP_COOLDOWN",
            f"Wait {ttl}s before resending the code.",
            http_status=429,
            details={"resendAfter": ttl},
        )

    sent_count = int(
        (
            await db.scalar(
                select(func.count(PhoneOrderOtp.id)).where(PhoneOrderOtp.session_id == sess.id)
            )
        )
        or 0
    )
    if sent_count >= 3:
        raise AppError(
            "OTP_MAX_SENDS",
            "Maximum 3 confirmation codes per order session.",
            http_status=429,
        )

    customer = await db.scalar(select(Customer).where(Customer.id == sess.customer_id))
    if customer is None or not customer.phone_e164:
        raise AppError("NOT_FOUND", "Customer phone not found", http_status=404)

    address = await db.scalar(select(CustomerAddress).where(CustomerAddress.id == sess.address_id))
    if address is None:
        raise AppError("NOT_FOUND", "Address not found", http_status=404)

    # Re-quote and place 15-min stock hold
    fresh_quote, applied_offer, credits_applied, _changes = await _build_session_quote(
        db,
        redis,
        customer=customer,
        items_snapshot=sess.items_json,
        address=address,
        payment_method=sess.payment_method or "cod",
        gift_wrap=False,
        installation_slot=None,
        selected_offer_code=sess.applied_offer_code,
        manual_offer_choice=sess.manual_offer_choice,
        requested_credits_paise=sess.credits_applied_paise,
        exchange_credit_paise=0,
        prev_quote=sess.quote_json,
        at=now,
    )
    if fresh_quote["summary"]["totalPaise"] != sess.quote_json.get("summary", {}).get("totalPaise"):
        sess.quote_version += 1
    sess.quote_json = fresh_quote
    sess.applied_offer_code = applied_offer
    sess.credits_applied_paise = credits_applied
    hold_exp, _issues = await _reserve_session_stock(
        db,
        session_code=sess.session_code,
        warehouse_code="wh-cbe-01",
        items_snapshot=sess.items_json,
    )
    if hold_exp is not None:
        sess.hold_expires_at = hold_exp

    otp = generate_otp()
    ttl_mins = int(po_settings["otpTtlMinutes"])
    expires_at = now + timedelta(minutes=ttl_mins)
    code_hash = hmac_sha256(f"{sess.id}:{otp}", cfg.otp_hmac_secret)

    staff_first = (actor.staff.name.strip().split() or ["Staff"])[0]
    total_rs = int(fresh_quote["summary"]["totalPaise"]) // 100
    n_items = len(fresh_quote["lines"])
    slot_label = f"{sess.slot_date.isoformat()} {sess.slot_code}"
    msg = (
        f"HyperMart: {staff_first} is placing your order: {n_items} items, "
        f"\u20b9{total_rs}, delivery {slot_label}. Code {otp}. Share only if you called us."
    )

    channels: list[str] = []
    sms_sent = False
    if cfg.OTP_DELIVERY_MODE == "dev_inbox" or (cfg.MSG91_AUTH_KEY and cfg.MSG91_TEMPLATE_ID):
        await send_transactional_sms(
            customer.phone_e164,
            template_key="phone_order_otp",
            message=msg,
            variables={"otp": otp, "total": str(total_rs), "slot": slot_label},
            settings=cfg,
            redis=redis,
        )
        channels.append("sms")
        sms_sent = True

    if customer.email:
        await send_email(
            to_email=customer.email,
            subject=f"HyperMart Phone Order Confirmation Code: {otp}",
            text_body=msg,
            html_body=f"<p>{msg}</p>",
            template_key="phone_order_otp",
            settings=cfg,
            redis=redis,
        )
        channels.append("email")

    if not sms_sent and not customer.email:
        raise AppError(
            "SMS_NOT_CONFIGURED",
            "SMS not set up yet \u2014 this customer can't confirm by code",
            http_status=422,
        )

    db.add(
        PhoneOrderOtp(
            session_id=sess.id,
            customer_id=customer.id,
            code_hash=code_hash,
            sent_to=mask_phone(customer.phone_e164),
            channel="sms" if sms_sent else "email",
            expires_at=expires_at,
            attempts=0,
            status="sent",
            created_by_staff_id=actor.staff.id,
        )
    )
    sess.status = "awaiting_otp"
    await redis.set(cooldown_key, "1", ex=30)
    await _audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="phone_order.otp_sent",
        entity="checkout_session",
        entity_code=sess.session_code,
        after={"channels": channels, "quoteVersion": sess.quote_version},
    )
    await db.commit()
    return {
        "sentTo": mask_phone(customer.phone_e164),
        "channels": channels,
        "expiresAt": expires_at.isoformat(),
        "resendAfter": 30,
        "quoteVersion": sess.quote_version,
    }


async def verify_phone_order_otp(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    session_code: str,
    otp: str,
    expected_quote_version: int,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    cfg = settings or get_settings()
    po_settings = await get_phone_order_settings(db, redis)
    sess = await _load_staff_session(db, actor=actor, session_code=session_code, for_update=True)
    if sess.order_code:
        existing_ord = await db.scalar(select(Order).where(Order.order_code == sess.order_code))
        if existing_ord is not None:
            return {"orderCode": existing_ord.order_code, "status": existing_ord.status}

    lock_key = f"hm:po:lock:{sess.id}"
    if await redis.get(lock_key):
        raise AppError("OTP_LOCKED", "Confirmation locked. Try again later.", http_status=423)

    customer = await db.scalar(select(Customer).where(Customer.id == sess.customer_id))
    address = (
        await db.scalar(select(CustomerAddress).where(CustomerAddress.id == sess.address_id))
        if sess.address_id
        else None
    )
    if customer is None or address is None or sess.slot_date is None or not sess.slot_code:
        raise AppError("SESSION_INCOMPLETE", "Customer, address or slot missing", http_status=422)

    method = sess.payment_method or "cod"
    fresh_quote, applied_offer, credits_applied, changes = await _build_session_quote(
        db,
        redis,
        customer=customer,
        items_snapshot=sess.items_json,
        address=address,
        payment_method=method,
        gift_wrap=False,
        installation_slot=None,
        selected_offer_code=sess.applied_offer_code,
        manual_offer_choice=sess.manual_offer_choice,
        requested_credits_paise=sess.credits_applied_paise,
        exchange_credit_paise=0,
        prev_quote=sess.quote_json,
        at=now,
    )
    if expected_quote_version != sess.quote_version or fresh_quote["summary"][
        "totalPaise"
    ] != sess.quote_json.get("summary", {}).get("totalPaise"):
        sess.quote_json = fresh_quote
        sess.quote_version += 1
        sess.applied_offer_code = applied_offer
        sess.credits_applied_paise = credits_applied
        await db.commit()
        raise AppError(
            "QUOTE_CHANGED",
            "Order total changed. Confirm the new total and send a new code.",
            http_status=409,
            details={"quoteVersion": sess.quote_version, "quote": fresh_quote, "changes": changes},
        )

    verbal_notes = _parse_verbal_notes(sess.notes)
    dup = await _check_duplicate_order(
        db, customer_id=customer.id, items_json=sess.items_json, po_settings=po_settings, now=now
    )
    if dup is not None and not verbal_notes.get("duplicateConfirmed"):
        raise AppError(
            "DUPLICATE_CONFIRM_REQUIRED",
            f"Possible duplicate of {dup['orderCode']}. Tick confirmation to proceed.",
            http_status=422,
            details={"duplicateWarning": dup},
        )

    otp_row = await db.scalar(
        select(PhoneOrderOtp)
        .where(PhoneOrderOtp.session_id == sess.id)
        .order_by(PhoneOrderOtp.created_at.desc())
        .with_for_update()
    )
    if otp_row is None or otp_row.status in ("expired", "verified"):
        raise AppError("OTP_NOT_SENT", "Send a confirmation code first.", http_status=422)
    if otp_row.status == "locked":
        raise AppError("OTP_LOCKED", "Confirmation locked. Try again later.", http_status=423)
    if otp_row.expires_at <= now:
        otp_row.status = "expired"
        await db.commit()
        raise AppError(
            "OTP_EXPIRED", "Confirmation code expired. Resend a new code.", http_status=422
        )

    max_attempts = int(po_settings["otpMaxAttempts"])
    expected_hash = otp_row.code_hash
    if not hmac_verify(f"{sess.id}:{otp.strip()}", expected_hash, cfg.otp_hmac_secret):
        otp_row.attempts += 1
        if otp_row.attempts >= max_attempts:
            otp_row.status = "locked"
            await redis.set(lock_key, "1", ex=int(po_settings["otpLockMinutes"]) * 60)
            await _audit(
                db,
                actor_id=actor.employee_id,
                actor_role=actor.role_code,
                action="phone_order.otp_locked",
                entity="checkout_session",
                entity_code=sess.session_code,
            )
            await db.commit()
            raise AppError(
                "OTP_LOCKED",
                "Too many wrong attempts. Locked for 15 minutes.",
                http_status=423,
            )
        otp_row.status = "failed"
        await _audit(
            db,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="phone_order.otp_failed",
            entity="checkout_session",
            entity_code=sess.session_code,
            after={"attempts": otp_row.attempts},
        )
        await db.commit()
        raise AppError(
            "OTP_INVALID",
            "Incorrect confirmation code.",
            http_status=422,
            details={"attemptsLeft": max_attempts - otp_row.attempts},
        )

    otp_row.status = "verified"
    otp_row.verified_at = now
    await _audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="phone_order.otp_verified",
        entity="checkout_session",
        entity_code=sess.session_code,
    )

    ack_info = await assert_checkout_ack(db, sess)
    compat_info = await assert_compat_ack(db, sess)
    fit_device = await primary_device(db, customer.id)

    pin, wh, _ = await require_serviceable(db, address.pincode)
    warehouse_code = wh.code if wh else "wh-cbe-01"
    summary = fresh_quote["summary"]
    payable_paise = int(summary["totalPaise"])
    cod_gate: dict[str, Any] | None = None
    if method == "cod":
        cod_gate = await evaluate_cod_gate(
            db, customer_id=customer.id, payable_paise=payable_paise, redis=redis
        )
        if not cod_gate["allowed"]:
            raise AppError(
                "COD_NOT_ALLOWED",
                str(cod_gate["reason"] or "Cash on Delivery is unavailable"),
                http_status=422,
            )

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
    link_ttl = int(po_settings["paymentLinkTtlMinutes"])
    needs_link = (method != "cod") or bool(cod_gate and cod_gate["require20PctAdvance"])
    res_expires = now + timedelta(minutes=link_ttl) if needs_link else None
    await db.execute(
        update(StockReservation)
        .where(
            StockReservation.order_code == sess.session_code,
            StockReservation.released_at.is_(None),
        )
        .values(
            order_code=order_code,
            expires_at=res_expires or (now + timedelta(seconds=HOLD_TTL_SECONDS)),
        )
    )

    is_risky_cod = bool(method == "cod" and cod_gate and cod_gate["require20PctAdvance"])
    staff_first = (actor.staff.name.strip().split() or ["Staff"])[0]
    order = Order(
        order_code=order_code,
        source="phone",
        created_by_staff_id=actor.staff.id,
        phone_confirmed_at=now,
        phone_confirm_method="otp",
        verbal_notes=verbal_notes or None,
        customer_id=customer.id,
        customer_name=customer.full_name,
        customer_phone=customer.phone_e164 or "",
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
        status="awaiting_payment" if needs_link else "confirmed",
        payment_method=method,
        payment_status="initiated" if needs_link else "pending",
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
            if (is_risky_cod and cod_gate is not None)
            else payable_paise
        ),
        advance_paid_paise=(
            int(cod_gate["advancePaise"]) if (is_risky_cod and cod_gate is not None) else 0
        ),
        cod_due_paise=int(cod_gate["codDuePaise"]) if (method == "cod" and cod_gate) else 0,
        cod_confirm_required=False,
        cod_confirmed_at=now if method == "cod" else None,
        substitution_pref=sess.substitution_pref,
        return_rules_ack_at=now if ack_info["ackLines"] else None,
        return_rules_ack_lines=(
            [r["lineId"] for r in ack_info["ackLines"]] if ack_info["ackLines"] else None
        ),
        notes=[f"Phone order \u00b7 by {staff_first}"],
        reservation_expires_at=res_expires,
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
    bin_rows = (
        await db.execute(
            select(StockLevel.sku_id, Bin.bin_code)
            .outerjoin(Bin, Bin.id == StockLevel.bin_id)
            .where(StockLevel.sku_id.in_(sku_ids), StockLevel.warehouse_code == warehouse_code)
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
                **await stamp_for(db, prod_row.return_policy_code if prod_row else "rp-food-01"),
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
            )
        )

    db.add(
        OrderStatusHistory(
            source="real",
            order_id=order.id,
            from_status="",
            to_status=order.status,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            note=f"Phone order \u00b7 by {staff_first}",
            at=now,
        )
    )
    sess.order_code = order.order_code
    sess.status = "converted" if not needs_link else "payment_pending"
    await create_shipments_for_order(db, order=order, items_snapshot=sess.items_json)

    link_payload: dict[str, Any] | None = None
    if needs_link:
        raw_token = secrets.token_urlsafe(32)
        purpose = "cod_advance" if is_risky_cod else "full"
        charge_paise = (
            int(cod_gate["advancePaise"]) if (is_risky_cod and cod_gate) else payable_paise
        )
        link_code = await next_business_code(db, "PL", pad=6)
        link_expires = now + timedelta(minutes=link_ttl)
        sent_via: list[str] = []
        pay_path = f"/pay/{raw_token}"
        link_msg = (
            f"HyperMart: Pay \u20b9{charge_paise // 100} for Order {order_code} via {pay_path} "
            f"(expires in {link_ttl} min)."
        )
        if customer.phone_e164 and (
            cfg.OTP_DELIVERY_MODE == "dev_inbox" or (cfg.MSG91_AUTH_KEY and cfg.MSG91_TEMPLATE_ID)
        ):
            await send_transactional_sms(
                customer.phone_e164,
                template_key="phone_order_payment_link",
                message=link_msg,
                variables={
                    "orderCode": order_code,
                    "amount": str(charge_paise // 100),
                    "url": pay_path,
                },
                settings=cfg,
                redis=redis,
            )
            sent_via.append("sms")
        if customer.email:
            await send_email(
                to_email=customer.email,
                subject=f"HyperMart Payment Link for Order {order_code}",
                text_body=link_msg,
                html_body=f"<p>{link_msg}</p>",
                template_key="phone_order_payment_link",
                settings=cfg,
                redis=redis,
            )
            sent_via.append("email")

        link_row = PaymentLink(
            link_code=link_code,
            order_id=order.id,
            token_hash=_hash_token(raw_token),
            amount_paise=charge_paise,
            purpose=purpose,
            expires_at=link_expires,
            status="active",
            created_by_staff_id=actor.staff.id,
            sent_via=sent_via,
        )
        db.add(link_row)
        await _audit(
            db,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="phone_order.payment_link_sent",
            entity="order",
            entity_code=order.order_code,
            after={"linkCode": link_code, "purpose": purpose, "amountPaise": charge_paise},
        )
        link_payload = {
            "linkCode": link_code,
            "payPath": pay_path,
            "token": raw_token,
            "amountPaise": charge_paise,
            "purpose": purpose,
            "expiresAt": link_expires.isoformat(),
            "sentVia": sent_via,
        }
    else:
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

    await record_checkout_event(db, session_id=sess.id, event="phone_order_placed", at=now)
    await _audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="phone_order.placed",
        entity="order",
        entity_code=order.order_code,
        after={"status": order.status, "paymentMethod": method, "payablePaise": payable_paise},
    )
    await db.commit()
    return {
        "orderCode": order.order_code,
        "status": order.status,
        "paymentLink": link_payload,
    }


def _serialize_phone_order(
    ord_row: Order, link: PaymentLink | None, staff_name: str | None
) -> dict[str, Any]:
    return {
        "orderCode": ord_row.order_code,
        "status": ord_row.status,
        "paymentMethod": ord_row.payment_method,
        "paymentStatus": ord_row.payment_status,
        "payablePaise": int(ord_row.payable_paise),
        "finalPayablePaise": int(ord_row.final_payable_paise),
        "advancePaidPaise": int(ord_row.advance_paid_paise),
        "customerName": mask_name(ord_row.customer_name),
        "customerPhoneMasked": mask_phone(ord_row.customer_phone),
        "slotDate": ord_row.slot_date.isoformat(),
        "slotCode": ord_row.slot_code,
        "createdAt": ord_row.created_at.isoformat(),
        "assistantName": staff_name,
        "paymentLink": (
            {
                "linkCode": link.link_code,
                "purpose": link.purpose,
                "amountPaise": int(link.amount_paise),
                "status": link.status,
                "expiresAt": link.expires_at.isoformat(),
            }
            if link is not None
            else None
        ),
    }


async def list_my_phone_orders(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    status: str | None = None,
) -> list[dict[str, Any]]:
    stmt = (
        select(Order, PaymentLink, Staff.name)
        .outerjoin(PaymentLink, PaymentLink.order_id == Order.id)
        .outerjoin(Staff, Staff.id == Order.created_by_staff_id)
        .where(Order.source == "phone")
    )
    if actor.scope == "own_records":
        stmt = stmt.where(Order.created_by_staff_id == actor.staff.id)
    if status:
        stmt = stmt.where(Order.status == status)
    stmt = stmt.order_by(Order.created_at.desc()).limit(100)
    rows = (await db.execute(stmt)).all()
    return [_serialize_phone_order(o, pl, sname) for o, pl, sname in rows]


async def _load_owned_phone_order(
    db: AsyncSession, *, actor: PermissionActor, order_code: str, for_update: bool = False
) -> Order:
    stmt = select(Order).where(Order.order_code == order_code, Order.source == "phone")
    if for_update:
        stmt = stmt.with_for_update()
    ord_row = await db.scalar(stmt)
    if ord_row is None:
        raise AppError("NOT_FOUND", "Phone order not found", http_status=404)
    if actor.scope == "own_records" and ord_row.created_by_staff_id != actor.staff.id:
        raise AppError("NOT_FOUND", "Phone order not found", http_status=404)
    return ord_row


async def get_phone_order_detail(
    db: AsyncSession, *, actor: PermissionActor, order_code: str
) -> dict[str, Any]:
    ord_row = await _load_owned_phone_order(db, actor=actor, order_code=order_code)
    link = await db.scalar(
        select(PaymentLink)
        .where(PaymentLink.order_id == ord_row.id)
        .order_by(PaymentLink.created_at.desc())
    )
    staff_name = (
        await db.scalar(select(Staff.name).where(Staff.id == ord_row.created_by_staff_id))
        if ord_row.created_by_staff_id
        else None
    )
    return _serialize_phone_order(ord_row, link, staff_name)


async def resend_payment_link(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    order_code: str,
    settings: Settings | None = None,
) -> dict[str, Any]:
    cfg = settings or get_settings()
    ord_row = await _load_owned_phone_order(db, actor=actor, order_code=order_code)
    link = await db.scalar(
        select(PaymentLink)
        .where(PaymentLink.order_id == ord_row.id, PaymentLink.status == "active")
        .order_by(PaymentLink.created_at.desc())
    )
    if link is None:
        raise AppError("NOT_FOUND", "No active payment link for this order", http_status=404)
    customer = await db.scalar(select(Customer).where(Customer.id == ord_row.customer_id))
    msg = (
        f"HyperMart Reminder: Pay \u20b9{link.amount_paise // 100} for Order {order_code} "
        f"(link {link.link_code})."
    )
    if customer and customer.phone_e164 and cfg.OTP_DELIVERY_MODE == "dev_inbox":
        await send_transactional_sms(
            customer.phone_e164,
            template_key="phone_order_payment_link",
            message=msg,
            variables={"orderCode": order_code, "amount": str(link.amount_paise // 100)},
            settings=cfg,
            redis=redis,
        )
    if customer and customer.email:
        await send_email(
            to_email=customer.email,
            subject=f"HyperMart Payment Link Reminder: {order_code}",
            text_body=msg,
            html_body=f"<p>{msg}</p>",
            template_key="phone_order_payment_link",
            settings=cfg,
            redis=redis,
        )
    await _audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="phone_order.payment_link_resent",
        entity="order",
        entity_code=order_code,
    )
    await db.commit()
    return {"resent": True, "linkCode": link.link_code}


async def switch_phone_order_to_cod(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    order_code: str,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    ord_row = await _load_owned_phone_order(db, actor=actor, order_code=order_code, for_update=True)
    if ord_row.status != "awaiting_payment":
        raise AppError(
            "INVALID_STATE", "Only awaiting_payment orders can switch to COD", http_status=409
        )
    cod_gate = await evaluate_cod_gate(
        db, customer_id=ord_row.customer_id, payable_paise=int(ord_row.payable_paise), redis=redis
    )
    if not cod_gate["allowed"] or cod_gate.get("require20PctAdvance"):
        raise AppError("COD_NOT_ALLOWED", "Customer is not eligible for full COD.", http_status=422)

    await db.execute(
        update(PaymentLink)
        .where(PaymentLink.order_id == ord_row.id, PaymentLink.status == "active")
        .values(status="cancelled")
    )
    ord_row.payment_method = "cod"
    ord_row.payment_status = "pending"
    ord_row.status = "confirmed"
    ord_row.cod_due_paise = int(ord_row.payable_paise)
    ord_row.reservation_expires_at = None
    db.add(
        OrderStatusHistory(
            source="real",
            order_id=ord_row.id,
            from_status="awaiting_payment",
            to_status="confirmed",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            note="Switched to COD by order assistant",
            at=now,
        )
    )
    await db.commit()
    return {"orderCode": ord_row.order_code, "status": ord_row.status, "paymentMethod": "cod"}


async def cancel_phone_order(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    order_code: str,
    reason: str,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    ord_row = await _load_owned_phone_order(db, actor=actor, order_code=order_code, for_update=True)
    if ord_row.status in ("cancelled", "delivered"):
        raise AppError("INVALID_STATE", "Order cannot be cancelled", http_status=409)
    if (now - ord_row.created_at) > timedelta(minutes=5):
        raise AppError(
            "WINDOW_EXPIRED",
            "5-minute assistant cancel window expired; route to Support.",
            http_status=409,
        )
    prev = ord_row.status
    await release_reservation(db, order_code=ord_row.order_code, actor_id=actor.employee_id)
    await release_slot_capacity(
        db,
        warehouse_code=ord_row.warehouse_code,
        slot_date=ord_row.slot_date,
        slot_code=ord_row.slot_code,
    )
    await db.execute(
        update(PaymentLink)
        .where(PaymentLink.order_id == ord_row.id, PaymentLink.status == "active")
        .values(status="cancelled")
    )
    ord_row.status = "cancelled"
    ord_row.cancellation_json = {
        "reason": reason.strip(),
        "by": actor.employee_id,
        "at": now.isoformat(),
    }
    db.add(
        OrderStatusHistory(
            source="real",
            order_id=ord_row.id,
            from_status=prev,
            to_status="cancelled",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            note=reason.strip(),
            at=now,
        )
    )
    await _audit(
        db,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
        action="phone_order.cancelled",
        entity="order",
        entity_code=ord_row.order_code,
        reason=reason.strip(),
    )
    await db.commit()
    return {"orderCode": ord_row.order_code, "status": "cancelled"}


# --- Public Payment Link (/api/v1/pay/{token}) ---


async def get_public_payment_link(
    db: AsyncSession, *, token: str, at: datetime | None = None
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    link = await db.scalar(select(PaymentLink).where(PaymentLink.token_hash == _hash_token(token)))
    if link is None:
        raise AppError("NOT_FOUND", "Payment link not found", http_status=404)
    ord_row = await db.scalar(select(Order).where(Order.id == link.order_id))
    if ord_row is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    items_cnt = int(
        (await db.scalar(select(func.count(OrderItem.id)).where(OrderItem.order_id == ord_row.id)))
        or 0
    )
    effective_status = (
        "expired" if (link.status == "active" and link.expires_at <= now) else link.status
    )
    return {
        "linkCode": link.link_code,
        "orderCode": ord_row.order_code,
        "maskedName": mask_name(ord_row.customer_name),
        "itemsCount": items_cnt,
        "amountPaise": int(link.amount_paise),
        "purpose": link.purpose,
        "status": effective_status,
        "expiresAt": link.expires_at.isoformat(),
    }


async def start_public_payment_link(
    db: AsyncSession,
    *,
    token: str,
    settings: Settings | None = None,
    gateway: RazorpayGateway | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    cfg = settings or get_settings()
    link = await db.scalar(
        select(PaymentLink).where(PaymentLink.token_hash == _hash_token(token)).with_for_update()
    )
    if link is None:
        raise AppError("NOT_FOUND", "Payment link not found", http_status=404)
    if link.status != "active" or link.expires_at <= now:
        raise AppError("LINK_EXPIRED", "Payment link is expired or inactive", http_status=409)
    ord_row = await db.scalar(select(Order).where(Order.id == link.order_id).with_for_update())
    customer = (
        await db.scalar(select(Customer).where(Customer.id == ord_row.customer_id))
        if ord_row
        else None
    )
    if ord_row is None or customer is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    payment = await db.scalar(
        select(Payment)
        .where(Payment.order_id == ord_row.id)
        .order_by(Payment.created_at.desc())
        .with_for_update()
    )
    if payment is None or payment.status == "refunded":
        payment = Payment(
            payment_code=await next_business_code(db, "PAY", pad=6),
            source="real",
            order_id=ord_row.id,
            method="upi",
            amount_paise=int(link.amount_paise),
            status="initiated",
            reference=ord_row.order_code,
        )
        db.add(payment)
        await db.flush()
    popup = await start_online_payment(
        db, order=ord_row, payment=payment, customer=customer, settings=cfg, gateway=gateway, at=now
    )
    link.razorpay_order_id = str(popup.get("gatewayOrderId") or "")
    await db.commit()
    return popup


async def verify_public_payment_link(
    db: AsyncSession,
    redis: Redis,
    *,
    token: str,
    gateway_order_id: str,
    gateway_payment_id: str,
    signature: str,
    settings: Settings | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    cfg = settings or get_settings()
    link = await db.scalar(
        select(PaymentLink).where(PaymentLink.token_hash == _hash_token(token)).with_for_update()
    )
    if link is None:
        raise AppError("NOT_FOUND", "Payment link not found", http_status=404)
    ord_row = await db.scalar(select(Order).where(Order.id == link.order_id).with_for_update())
    customer = (
        await db.scalar(select(Customer).where(Customer.id == ord_row.customer_id))
        if ord_row
        else None
    )
    if ord_row is None or customer is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    if link.status == "paid":
        return {"orderCode": ord_row.order_code, "status": ord_row.status, "paid": True}

    await verify_browser_payment(
        db,
        customer_id=customer.id,
        gateway_order_id=gateway_order_id,
        gateway_payment_id=gateway_payment_id,
        signature=signature,
        settings=cfg,
        at=now,
    )

    if ord_row.status == "cancelled" or link.status == "expired":
        existing_ref = await db.scalar(
            select(Refund).where(Refund.order_id == ord_row.id).order_by(Refund.created_at.desc())
        )
        if existing_ref is not None:
            refund_code = existing_ref.refund_code
        else:
            refund_code = await next_business_code(db, "REF", pad=6)
            pay_row = await db.scalar(
                select(Payment)
                .where(Payment.order_id == ord_row.id)
                .order_by(Payment.created_at.desc())
            )
            db.add(
                Refund(
                    refund_code=refund_code,
                    source="real",
                    order_id=ord_row.id,
                    payment_id=pay_row.id if pay_row else None,
                    refund_source="cancellation",
                    amount_paise=int(link.amount_paise),
                    method="upi",
                    status="approved",
                    reason="Payment received after payment link expired / order cancelled",
                )
            )
        await db.commit()
        return {
            "orderCode": ord_row.order_code,
            "status": "cancelled",
            "refundCreated": True,
            "refundCode": refund_code,
        }

    link.status = "paid"
    link.paid_at = now
    ord_row.status = "confirmed"
    ord_row.payment_status = "successful" if link.purpose == "full" else "pending"
    ord_row.reservation_expires_at = None
    db.add(
        OrderStatusHistory(
            source="real",
            order_id=ord_row.id,
            from_status="awaiting_payment",
            to_status="confirmed",
            actor_id=customer.customer_code,
            actor_role="customer",
            note=f"Payment link {link.link_code} paid",
            at=now,
        )
    )
    await enqueue_event(
        db,
        event_type="order.confirmed",
        recipient_type="customer",
        recipient_id=notification_target_for_customer(customer),
        entity_code=ord_row.order_code,
        link=f"/orders/{ord_row.order_code}/confirmed",
        data={"orderCode": ord_row.order_code, "amountPaise": int(link.amount_paise)},
        channels=("in_app", "email"),
        dedupe_key=f"order.confirmed:{ord_row.order_code}",
        at=now,
    )
    await publish_realtime_event(
        redis,
        event="order.status_changed",
        customer_code=customer.customer_code,
        order_code=ord_row.order_code,
        extra={"status": "confirmed"},
    )
    await db.commit()
    return {"orderCode": ord_row.order_code, "status": "confirmed", "paid": True}


# --- Ops / Admin Reports ---


async def admin_phone_orders_report(db: AsyncSession) -> dict[str, Any]:
    total_orders = int(
        (await db.scalar(select(func.count(Order.id)).where(Order.source == "phone"))) or 0
    )
    cancelled_orders = int(
        (
            await db.scalar(
                select(func.count(Order.id)).where(
                    Order.source == "phone", Order.status == "cancelled"
                )
            )
        )
        or 0
    )
    expired_drafts = int(
        (
            await db.scalar(
                select(func.count(CheckoutSession.id)).where(
                    CheckoutSession.source == "phone", CheckoutSession.status == "expired"
                )
            )
        )
        or 0
    )
    otp_failures = int(
        (
            await db.scalar(
                select(func.count(PhoneOrderOtp.id)).where(
                    PhoneOrderOtp.status.in_(("failed", "locked"))
                )
            )
        )
        or 0
    )
    paid_links = int(
        (await db.scalar(select(func.count(PaymentLink.id)).where(PaymentLink.status == "paid")))
        or 0
    )
    total_links = int((await db.scalar(select(func.count(PaymentLink.id)))) or 0)
    per_assistant_rows = (
        await db.execute(
            select(Staff.employee_id, Staff.name, func.count(Order.id))
            .join(Order, Order.created_by_staff_id == Staff.id)
            .where(Order.source == "phone")
            .group_by(Staff.employee_id, Staff.name)
        )
    ).all()
    return {
        "totalOrders": total_orders,
        "cancelledOrders": cancelled_orders,
        "expiredDrafts": expired_drafts,
        "otpFailures": otp_failures,
        "paymentLinksTotal": total_links,
        "paymentLinksPaid": paid_links,
        "byAssistant": [
            {"employeeId": eid, "name": name, "orders": int(cnt)}
            for eid, name, cnt in per_assistant_rows
        ],
    }


# --- ARQ Expiry Jobs ---


async def expire_phone_order_drafts_in_session(
    db: AsyncSession, *, at: datetime | None = None
) -> int:
    now = at or datetime.now(UTC)
    po_settings = await get_phone_order_settings(db, None)
    cutoff = now - timedelta(minutes=int(po_settings["draftTtlMinutes"]))
    sessions = list(
        (
            await db.scalars(
                select(CheckoutSession)
                .where(
                    CheckoutSession.source == "phone",
                    CheckoutSession.status.in_(("open", "awaiting_otp")),
                    CheckoutSession.created_at <= cutoff,
                )
                .with_for_update(skip_locked=True)
            )
        ).all()
    )
    count = 0
    for sess in sessions:
        await release_reservation(db, order_code=sess.session_code, actor_id="system")
        sess.status = "expired"
        count += 1
    await db.commit()
    return count


async def expire_payment_links_in_session(db: AsyncSession, *, at: datetime | None = None) -> int:
    now = at or datetime.now(UTC)
    links = list(
        (
            await db.scalars(
                select(PaymentLink)
                .where(PaymentLink.status == "active", PaymentLink.expires_at <= now)
                .with_for_update(skip_locked=True)
            )
        ).all()
    )
    count = 0
    for link in links:
        link.status = "expired"
        ord_row = await db.scalar(select(Order).where(Order.id == link.order_id).with_for_update())
        if ord_row is not None and ord_row.status == "awaiting_payment":
            await release_reservation(db, order_code=ord_row.order_code, actor_id="system")
            await release_slot_capacity(
                db,
                warehouse_code=ord_row.warehouse_code,
                slot_date=ord_row.slot_date,
                slot_code=ord_row.slot_code,
            )
            ord_row.status = "cancelled"
            ord_row.payment_status = "failed"
            ord_row.cancellation_json = {"reason": "Payment link expired", "at": now.isoformat()}
            db.add(
                OrderStatusHistory(
                    source="real",
                    order_id=ord_row.id,
                    from_status="awaiting_payment",
                    to_status="cancelled",
                    actor_id="system",
                    actor_role="system",
                    note="Payment link expired",
                    at=now,
                )
            )
        count += 1
    await db.commit()
    return count
