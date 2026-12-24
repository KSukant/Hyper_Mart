from __future__ import annotations

import hashlib
import json
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal
from uuid import UUID

from pydantic import Field
from redis.asyncio import Redis
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code, next_order_code
from app.models.catalogue import Product, Sku
from app.models.governance import AuditLog
from app.models.idempotency import IdempotencyKey
from app.models.identity import Customer, CustomerAddress
from app.models.inventory import Bin, StockLevel
from app.models.orders import Order, OrderItem, OrderStatusHistory
from app.models.payments import Payment
from app.models.shopping import Cart, CartItem
from app.schemas.common import StrictRequestModel
from app.services.compat_service import lines_compat
from app.services.inventory_service import reserve_stock
from app.services.payment_service import start_online_payment
from app.services.pricing_engine import get_effective_settings, quote_cart
from app.services.returns_policy_service import stamp_for
from app.services.serviceability import require_serviceable, reserve_slot_capacity

IST = timedelta(hours=5, minutes=30)


class CheckoutRequest(StrictRequestModel):
    addressId: UUID | None = None
    addressCode: str | None = None
    slotDate: date
    slotCode: str = Field(..., min_length=1, max_length=32)
    paymentMethod: Literal["upi", "card", "netbanking", "wallet", "cod"]
    giftWrap: bool = False
    giftMessage: str | None = Field(default=None, max_length=300)
    installationSlot: str | None = Field(default=None, max_length=64)
    substitutionPref: Literal["substitute_similar", "call_me", "cancel_item"] = "cancel_item"
    notes: str | None = Field(default=None, max_length=500)
    expectedTotalPaise: int | None = Field(default=None, ge=0)


def _hash_request(req: CheckoutRequest) -> str:
    canonical = json.dumps(req.model_dump(mode="json"), sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


async def execute_checkout(
    db: AsyncSession,
    redis: Redis,
    *,
    customer_id: UUID,
    idempotency_key: str,
    req: CheckoutRequest,
    at: datetime | None = None,
    pricing_at: datetime | None = None,
) -> tuple[int, dict[str, Any]]:
    now = at or datetime.now(UTC)
    idem_clean = idempotency_key.strip()
    if not idem_clean:
        raise AppError("VALIDATION_ERROR", "Idempotency-Key header is required", http_status=422)

    scope_key = f"checkout:{customer_id}"
    req_hash = _hash_request(req)

    # 1. Check existing idempotency record
    existing_idem = (
        await db.execute(
            select(IdempotencyKey).where(
                IdempotencyKey.scope_key == scope_key,
                IdempotencyKey.idempotency_key == idem_clean,
                IdempotencyKey.expires_at > now,
            )
        )
    ).scalar_one_or_none()
    if existing_idem is not None:
        if existing_idem.request_hash != req_hash:
            raise AppError(
                "IDEMPOTENCY_CONFLICT",
                "Idempotency-Key already used with a different checkout payload",
                http_status=409,
            )
        return existing_idem.status_code, existing_idem.response_json

    if at is None:
        from app.core.config import get_settings
        from app.core.rate_limit import check_abuse_cap

        cfg = get_settings()
        allowed, retry_after = await check_abuse_cap(
            redis,
            key=f"hm:abuse:checkout:{customer_id}",
            limit=cfg.CHECKOUT_PER_CUSTOMER_PER_MIN,
            window_seconds=60,
        )
        if not allowed:
            raise AppError(
                "RATE_LIMITED",
                "Too many checkout attempts. Please wait a moment and try again.",
                http_status=429,
                details={"retryAfter": retry_after},
            )

    # 2. Load customer
    customer = (
        await db.execute(select(Customer).where(Customer.id == customer_id))
    ).scalar_one_or_none()
    if customer is None or customer.blocked:
        raise AppError("UNAUTHENTICATED", "Customer account unavailable", http_status=401)
    if not customer.profile_completed:
        raise AppError(
            "PROFILE_INCOMPLETE",
            "Please complete your account profile before checking out.",
            http_status=400,
        )

    # 3. Resolve delivery address (own_records)
    addr_q = select(CustomerAddress).where(CustomerAddress.customer_id == customer_id)
    if req.addressId is not None:
        addr_q = addr_q.where(CustomerAddress.id == req.addressId)
    elif req.addressCode is not None:
        addr_q = addr_q.where(CustomerAddress.address_code == req.addressCode)
    else:
        addr_q = addr_q.where(CustomerAddress.is_default.is_(True))

    addr = (await db.execute(addr_q)).scalar_one_or_none()
    if addr is None:
        if req.addressId is not None or req.addressCode is not None:
            raise AppError("NOT_FOUND", "Delivery address not found", http_status=404)
        raise AppError("ADDRESS_REQUIRED", "No default delivery address found", http_status=422)

    # 4. Load customer cart and items
    cart = (
        await db.execute(select(Cart).where(Cart.customer_id == customer_id))
    ).scalar_one_or_none()
    if cart is None:
        raise AppError("EMPTY_CART", "Your cart is empty", http_status=422)

    cart_items = list(
        (await db.execute(select(CartItem).where(CartItem.cart_id == cart.id))).scalars().all()
    )
    if not cart_items:
        raise AppError("EMPTY_CART", "Your cart is empty", http_status=422)

    sku_ids = [ci.sku_id for ci in cart_items]
    skus = list((await db.execute(select(Sku).where(Sku.id.in_(sku_ids)))).scalars().all())
    skus_by_id = {s.id: s for s in skus}
    skus_by_code = {s.sku_code: s for s in skus}

    prod_ids = list({s.product_id for s in skus})
    prods = list(
        (await db.execute(select(Product).where(Product.id.in_(prod_ids)))).scalars().all()
    )
    prods_by_id = {p.id: p for p in prods}

    quote_lines: list[dict[str, Any]] = []
    for ci in cart_items:
        sku = skus_by_id.get(ci.sku_id)
        if sku is None or not sku.active:
            raise AppError(
                "OUT_OF_STOCK",
                "One or more items in your cart are unavailable",
                http_status=409,
            )
        prod = prods_by_id.get(sku.product_id)
        if prod is None or not prod.active or prod.status != "active":
            raise AppError(
                "OUT_OF_STOCK",
                "One or more items in your cart are unavailable",
                http_status=409,
            )
        quote_lines.append(
            {
                "skuCode": sku.sku_code,
                "qty": ci.qty,
                "weightGrams": ci.weight_grams,
                "grade": ci.grade,
            }
        )

    # 5. Serviceability check
    pin_row, wh_row, city_row = await require_serviceable(db, addr.pincode)
    warehouse_code: str = (
        wh_row.code if wh_row is not None else (pin_row.warehouse_code or "CBE-WH-01")
    )
    city_code: str = (
        city_row.code
        if city_row is not None
        else (wh_row.city_code if wh_row is not None else (pin_row.city_code or "COIMBATORE"))
    )

    # 6. COD eligibility check
    is_cod = req.paymentMethod == "cod"
    is_online = not is_cod
    if is_cod:
        if not pin_row.cod_eligible:
            raise AppError(
                "COD_NOT_AVAILABLE",
                pin_row.cod_blocked_reason
                or f"Cash on Delivery is not available for pincode {addr.pincode}",
                http_status=422,
            )
        if any(not p.cod_allowed for p in prods):
            raise AppError(
                "COD_NOT_AVAILABLE",
                "Cash on Delivery is not available for one or more items in your cart",
                http_status=422,
            )
        if customer.cod_refusals >= 3:
            raise AppError(
                "COD_NOT_AVAILABLE",
                "Cash on Delivery is unavailable for this account",
                http_status=422,
            )

    # 7. Server-side re-pricing
    quoted = await quote_cart(
        db,
        redis,
        lines=quote_lines,
        pincode=addr.pincode,
        city_code=city_code,
        is_member=customer.is_member,
        cod=is_cod,
        gift_wrap=req.giftWrap,
        installation=bool(req.installationSlot),
        at=pricing_at or now,
    )

    summary = quoted["summary"]
    payable_paise = int(summary["totalPaise"])

    settings = await get_effective_settings(db, redis)
    cod_limit_paise = settings.get("codMaxOrderPaise")
    if is_cod and cod_limit_paise is not None and payable_paise > int(cod_limit_paise):
        raise AppError(
            "COD_LIMIT_EXCEEDED",
            "Order value exceeds the Cash on Delivery limit",
            http_status=422,
            details={
                "payablePaise": payable_paise,
                "codMaxOrderPaise": int(cod_limit_paise),
            },
        )

    if req.expectedTotalPaise is not None and payable_paise != req.expectedTotalPaise:
        raise AppError(
            "PRICE_CHANGED",
            "Order total changed since your cart was last quoted",
            http_status=409,
            details={
                "expectedTotalPaise": req.expectedTotalPaise,
                "currentTotalPaise": payable_paise,
                "quote": quoted,
            },
        )

    # 8. Reserve delivery slot capacity
    handling_flags: list[str] = sorted({h for p in prods for h in (p.handling or [])})

    await reserve_slot_capacity(
        db,
        warehouse_code=warehouse_code,
        slot_date=req.slotDate,
        slot_code=req.slotCode,
        pin=pin_row,
        wh=wh_row,
        handling=handling_flags,
        at=now,
    )

    # 9. Generate business order code (HM-YYMMDD-NNNN in IST date)
    ist_date = (now + IST).date()
    order_code = await next_order_code(db, target_date=ist_date)

    # 10. Reserve stock atomically with row locks
    reserve_lines = [
        (
            skus_by_code[ql["skuCode"]].id,
            int(ql["weightGrams"])
            if ql.get("soldByWeight") and ql.get("weightGrams")
            else int(ql["qty"]),
        )
        for ql in quoted["lines"]
    ]
    legacy_fit = await lines_compat(
        db,
        customer.id,
        [
            (ql["skuCode"], skus_by_code[ql["skuCode"]].product_id, skus_by_code[ql["skuCode"]].id)
            for ql in quoted["lines"]
        ],
    )
    if any(v["status"] == "not_compatible" for v in legacy_fit.values()):
        # This older endpoint has no "it's for another device" step: use the checkout session.
        raise AppError(
            "COMPAT_ACK_REQUIRED",
            "Please confirm the item is for another device",
            http_status=422,
        )
    reservation_ttl = 900 if is_online else 86400 * 30
    await reserve_stock(
        db,
        order_code=order_code,
        warehouse_code=warehouse_code,
        lines=reserve_lines,
        ttl_seconds=reservation_ttl,
        actor_id=customer.customer_code,
        source="real",
    )

    # 11. Create Order & OrderItems
    order_status = "placed" if is_online else "confirmed"
    payment_status = "initiated" if is_online else "pending"
    reservation_expires_at = (now + timedelta(minutes=15)) if is_online else None

    address_snapshot = {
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
        "access": addr.access_json,
    }

    order = Order(
        order_code=order_code,
        source="real",
        customer_id=customer.id,
        customer_name=customer.full_name,
        customer_phone=customer.phone_e164,
        address_snapshot=address_snapshot,
        city_code=city_code,
        warehouse_code=warehouse_code,
        slot_date=req.slotDate,
        slot_code=req.slotCode,
        payment_method=req.paymentMethod,
        payment_status=payment_status,
        status=order_status,
        items_total_paise=int(summary["itemsTotalPaise"]),
        delivery_fee_paise=int(summary["deliveryFeePaise"]),
        cold_chain_fee_paise=int(summary["coldChainFeePaise"]),
        heavy_fee_paise=int(summary["heavyFeePaise"]),
        cod_fee_paise=int(summary["codFeePaise"]),
        discount_paise=int(summary["discountPaise"]),
        gst_included_paise=int(summary["taxInclusivePaise"]),
        payable_paise=payable_paise,
        final_payable_paise=payable_paise,
        gift_json={"giftWrap": True, "message": req.giftMessage} if req.giftWrap else None,
        installation_slot=req.installationSlot,
        substitution_pref=req.substitutionPref,
        notes=[req.notes] if req.notes else [],
        reservation_expires_at=reservation_expires_at,
    )
    db.add(order)
    await db.flush()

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

    for idx, ql in enumerate(quoted["lines"], start=1):
        sku = skus_by_code[ql["skuCode"]]
        prod = prods_by_id[sku.product_id]
        db.add(
            OrderItem(
                order_id=order.id,
                line_code=f"{order_code}-L{idx:02d}",
                sku_id=sku.id,
                department=prod.department,
                name=prod.name,
                bin_code=bin_by_sku.get(sku.id, "UNASSIGNED"),
                return_policy_code=prod.return_policy_code,
                **await stamp_for(db, prod.return_policy_code),
                qty_ordered=1 if sku.sold_by_weight else int(ql["qty"]),
                unit_price_paise=int(ql["unitFinalPricePaise"]),
                line_total_paise=int(ql["lineTotalPaise"]),
                sold_by_weight=sku.sold_by_weight,
                estimated_weight_grams=(
                    int(ql["weightGrams"])
                    if sku.sold_by_weight and ql.get("weightGrams")
                    else sku.estimated_weight_grams
                ),
                serial_tracked=sku.serial_tracked,
            )
        )

    # 12. Append OrderStatusHistory
    db.add(
        OrderStatusHistory(
            source="real",
            order_id=order.id,
            from_status="new",
            to_status=order_status,
            actor_id=customer.customer_code,
            actor_role="customer",
            note=(
                "Order placed awaiting online payment"
                if is_online
                else "Order confirmed (Cash on Delivery)"
            ),
            at=now,
        )
    )

    # 13. Create Payment record
    payment_code = await next_business_code(db, "PAY", pad=4)
    payment = Payment(
        payment_code=payment_code,
        source="real",
        order_id=order.id,
        method=req.paymentMethod,
        amount_paise=order.payable_paise,
        status=payment_status,
        reference=payment_code,
    )
    db.add(payment)
    await db.flush()

    payment_info = (
        await start_online_payment(
            db,
            order=order,
            payment=payment,
            customer=customer,
            at=now,
        )
        if is_online
        else {
            "paymentCode": payment.payment_code,
            "method": payment.method,
            "status": payment.status,
            "amountPaise": payment.amount_paise,
            "gatewayOrderId": None,
            "reservationExpiresAt": None,
        }
    )

    # 14. AuditLog
    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source="real",
            actor_id=customer.customer_code,
            actor_role="customer",
            action="order.checkout",
            entity="order",
            entity_code=order_code,
            after_state=json.dumps(
                {
                    "status": order_status,
                    "paymentMethod": req.paymentMethod,
                    "payablePaise": order.payable_paise,
                }
            ),
            at=now,
        )
    )

    # 15. Clear customer cart
    await db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))

    # 16. COD orders are confirmed now (online orders notify after payment capture)
    if not is_online:
        from app.services.notification_service import (
            enqueue_event,
            notification_target_for_customer,
        )

        first_name = (customer.full_name or "").strip().split(" ")[0] or "there"
        await enqueue_event(
            db,
            event_type="order.confirmed",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(customer),
            entity_code=order_code,
            link=f"/orders/{order_code}",
            data={
                "orderCode": order_code,
                "amountRupees": round(order.payable_paise / 100),
                "firstName": first_name,
            },
            channels=("in_app", "email"),
            dedupe_key=f"order-confirmed:{order_code}",
            source="real",
            at=now,
        )

    response_payload: dict[str, Any] = {
        "orderCode": order_code,
        "status": order_status,
        "paymentStatus": payment_status,
        "payablePaise": order.payable_paise,
        "itemsTotalPaise": order.items_total_paise,
        "deliveryFeePaise": order.delivery_fee_paise,
        "coldChainFeePaise": order.cold_chain_fee_paise,
        "heavyFeePaise": order.heavy_fee_paise,
        "codFeePaise": order.cod_fee_paise,
        "discountPaise": order.discount_paise,
        "gstIncludedPaise": order.gst_included_paise,
        "reservationExpiresAt": (
            reservation_expires_at.isoformat() if reservation_expires_at else None
        ),
        "slot": {"date": req.slotDate.isoformat(), "code": req.slotCode},
        "warehouseCode": warehouse_code,
        "itemsCount": sum(int(ql["qty"]) for ql in quoted["lines"]),
        "payment": payment_info,
    }

    # 16. Persist IdempotencyKey (24h TTL)
    db.add(
        IdempotencyKey(
            scope_key=scope_key,
            idempotency_key=idem_clean,
            request_hash=req_hash,
            status_code=201,
            response_json=response_payload,
            expires_at=now + timedelta(hours=24),
        )
    )

    return 201, response_payload
