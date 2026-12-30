from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.masking import mask_address, mask_name
from app.core.security import decrypt_secret, mask_phone
from app.models.catalogue import Product, Sku
from app.models.delivery import DeliveryAssignment, ProofOfDelivery
from app.models.governance import AuditLog
from app.models.identity import Customer, Staff
from app.models.locations import DeliverySlot
from app.models.orders import DeliveryCode, Order, OrderItem, OrderStatusHistory
from app.models.payments import Payment
from app.models.refunds import Refund
from app.services.inventory_service import release_reservation
from app.services.pricing_engine import get_effective_settings
from app.services.refund_service import create_refund
from app.services.serviceability import release_slot_capacity
from app.services.storage_service import media_url

_IST = timezone(timedelta(hours=5, minutes=30))
PRE_RELEASE_CANCEL_STATUSES = ("placed", "confirmed", "on_hold")


async def customer_cancel_statuses(db: AsyncSession) -> tuple[str, ...]:
    """Stages where the customer may cancel: the Admin setting, within pre-release stages."""
    rules = (await get_effective_settings(db, None)).get("cancellationRules", {})
    configured = rules.get("customerCancelStatuses")
    if isinstance(configured, list):
        return tuple(x for x in configured if x in PRE_RELEASE_CANCEL_STATUSES)
    return PRE_RELEASE_CANCEL_STATUSES


def _format_ist(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    base = dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    return base.astimezone(_IST).strftime("%d %b %Y, %I:%M %p IST")


def _order_summary(order: Order, items_count: int) -> dict[str, Any]:
    return {
        "orderCode": order.order_code,
        "status": order.status,
        "paymentMethod": order.payment_method,
        "paymentStatus": order.payment_status,
        "payablePaise": order.payable_paise,
        "itemsCount": items_count,
        "warehouseCode": order.warehouse_code,
        "slot": {"date": order.slot_date.isoformat(), "code": order.slot_code},
        "placedAt": order.created_at.isoformat(),
        "placedAtIst": _format_ist(order.created_at),
        "reservationExpiresAt": (
            order.reservation_expires_at.isoformat() if order.reservation_expires_at else None
        ),
    }


async def _build_order_detail(db: AsyncSession, order: Order, *, mask_pii: bool) -> dict[str, Any]:
    items = list(
        (
            await db.execute(
                select(OrderItem, Sku, Product)
                .join(Sku, Sku.id == OrderItem.sku_id)
                .join(Product, Product.id == Sku.product_id)
                .where(OrderItem.order_id == order.id)
                .order_by(OrderItem.line_code.asc())
            )
        ).all()
    )
    history = list(
        (
            await db.execute(
                select(OrderStatusHistory)
                .where(OrderStatusHistory.order_id == order.id)
                .order_by(OrderStatusHistory.at.asc())
            )
        )
        .scalars()
        .all()
    )
    payments = list(
        (
            await db.execute(
                select(Payment)
                .where(Payment.order_id == order.id)
                .order_by(Payment.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    refunds = list(
        (
            await db.execute(
                select(Refund).where(Refund.order_id == order.id).order_by(Refund.created_at.asc())
            )
        )
        .scalars()
        .all()
    )

    addr_snap: dict[str, Any] = dict(order.address_snapshot or {})
    if mask_pii:
        addr_out: dict[str, Any] = {
            "label": addr_snap.get("label", ""),
            "area": addr_snap.get("area", ""),
            "city": addr_snap.get("city", ""),
            "pincode": addr_snap.get("pincode", ""),
            "summary": mask_address(
                str(addr_snap.get("area", "")), str(addr_snap.get("pincode", ""))
            ),
            "masked": True,
        }
        customer_info: dict[str, Any] = {
            "name": mask_name(order.customer_name),
            "phone": mask_phone(order.customer_phone),
            "masked": True,
        }
        # Staff never see the code. They do see whether it is locked, so Operations can unlock it.
        delivery_code_plain: str | None = None
        delivery_code_locked = False
        if order.status in ("handed_over", "out_for_delivery"):
            dc_staff = await db.scalar(
                select(DeliveryCode).where(DeliveryCode.order_id == order.id)
            )
            delivery_code_locked = dc_staff is not None and dc_staff.locked_at is not None
        partner_info: dict[str, Any] | None = None
        live_asg = await db.scalar(
            select(DeliveryAssignment)
            .where(
                DeliveryAssignment.order_id == order.id,
                DeliveryAssignment.status.notin_(("rejected", "failed")),
            )
            .order_by(DeliveryAssignment.assigned_at.desc())
            .limit(1)
        )
        if live_asg is not None:
            # Codes only: Operations needs the assignment to unlock a code. No contact details.
            partner_info = {
                "partnerCode": live_asg.partner_id,
                "assignmentCode": live_asg.assignment_code,
                "status": live_asg.status,
            }
    else:
        addr_out = addr_snap
        customer_info = {
            "name": order.customer_name,
            "phone": order.customer_phone,
            "masked": False,
        }
        delivery_code_plain = None
        delivery_code_locked = False
        if order.status in ("handed_over", "out_for_delivery"):
            dc = await db.scalar(select(DeliveryCode).where(DeliveryCode.order_id == order.id))
            if dc is not None:
                delivery_code_locked = dc.locked_at is not None
                enc_key = get_settings().TOTP_ENCRYPTION_KEY
                if not delivery_code_locked and enc_key:
                    delivery_code_plain = decrypt_secret(dc.code_enc, enc_key)
        partner_info = None
        asg_row = (
            await db.execute(
                select(DeliveryAssignment, Staff)
                .join(Staff, Staff.employee_id == DeliveryAssignment.partner_id)
                .where(
                    DeliveryAssignment.order_id == order.id,
                    DeliveryAssignment.status.notin_(("rejected", "failed")),
                )
                .order_by(DeliveryAssignment.assigned_at.desc())
                .limit(1)
            )
        ).first()
        if asg_row is not None:
            first_name = (asg_row[1].name or "").strip().split()[0] if asg_row[1].name else ""
            partner_info = {"firstName": first_name}

    pod = await db.scalar(
        select(ProofOfDelivery)
        .join(DeliveryAssignment, DeliveryAssignment.id == ProofOfDelivery.assignment_id)
        .where(DeliveryAssignment.order_id == order.id)
        .order_by(ProofOfDelivery.delivered_at.desc())
        .limit(1)
    )
    pod_out: dict[str, Any] | None = None
    if pod is not None:
        pod_photo_url = (
            media_url(pod.photo_object_key, f"/api/v1/uploads/staff/{pod.photo_object_key}")
            if pod.photo_object_key and pod.photo_object_key.startswith("pod/")
            else None
        )
        pod_out = {
            "deliveredAt": pod.delivered_at.isoformat(),
            "photoObjectKey": pod.photo_object_key,
            "photoUrl": pod_photo_url,
            "note": pod.note,
        }

    slot_label = await db.scalar(
        select(DeliverySlot.label).where(DeliverySlot.slot_code == order.slot_code)
    )
    from app.models.inventory import StockLevel
    from app.models.order_edits import OrderEdit, OrderPaymentAdjustment
    from app.services.beauty_real_service import get_order_beauty_batches

    beauty_batches = await get_order_beauty_batches(db, order.id)

    prod_ids = list({prod.id for _, _, prod in items})
    variants_by_product: dict[Any, list[dict[str, Any]]] = {}
    if prod_ids:
        vrows = (
            await db.execute(
                select(Sku, StockLevel)
                .outerjoin(
                    StockLevel,
                    (StockLevel.sku_id == Sku.id)
                    & (StockLevel.warehouse_code == order.warehouse_code),
                )
                .where(Sku.product_id.in_(prod_ids), Sku.active.is_(True))
                .order_by(Sku.variant_key)
            )
        ).all()
        for vs, st in vrows:
            avail = (
                0 if st is None else st.on_hand - st.reserved - st.picked - st.packed - st.damaged
            )
            variants_by_product.setdefault(vs.product_id, []).append(
                {
                    "skuCode": vs.sku_code,
                    "label": vs.variant_key if vs.variant_key != "default" else vs.sku_name,
                    "inStock": avail > 0,
                }
            )
    pending_edit: dict[str, Any] | None = None
    pe = await db.scalar(
        select(OrderEdit).where(
            OrderEdit.order_id == order.id, OrderEdit.status == "pending_payment"
        )
    )
    if pe is not None and pe.payment_adjustment_id is not None:
        pa = await db.scalar(
            select(OrderPaymentAdjustment).where(
                OrderPaymentAdjustment.id == pe.payment_adjustment_id
            )
        )
        if pa is not None:
            pending_edit = {
                "editCode": pe.edit_code,
                "amountPaise": pa.amount_paise,
                "razorpayOrderId": pa.razorpay_order_id,
                "expiresAt": pa.expires_at.isoformat() if pa.expires_at else None,
            }
    from app.services.batch4_freshness_service import complaint_deadline

    deadlines_by_oi: dict[Any, str] = {}
    if order.status == "delivered":
        for oi, _, _ in items:
            if oi.department == "food":
                deadlines_by_oi[oi.id] = (await complaint_deadline(db, order, oi)).isoformat()

    return {
        "orderCode": order.order_code,
        "status": order.status,
        "paymentMethod": order.payment_method,
        "paymentStatus": order.payment_status,
        "invoiceType": getattr(order, "invoice_type", "b2c"),
        "buyerGstin": getattr(order, "buyer_gstin", None),
        "cityCode": order.city_code,
        "warehouseCode": order.warehouse_code,
        "slot": {
            "date": order.slot_date.isoformat(),
            "code": order.slot_code,
            "label": slot_label or order.slot_code,
        },
        "slotLabel": slot_label or order.slot_code,
        "customer": customer_info,
        "address": addr_out,
        "pricing": {
            "itemsTotalPaise": order.items_total_paise,
            "deliveryFeePaise": order.delivery_fee_paise,
            "coldChainFeePaise": order.cold_chain_fee_paise,
            "heavyFeePaise": order.heavy_fee_paise,
            "codFeePaise": order.cod_fee_paise,
            "discountPaise": order.discount_paise,
            "gstIncludedPaise": order.gst_included_paise,
            "payablePaise": order.payable_paise,
            "finalPayablePaise": order.final_payable_paise,
        },
        "items": [
            {
                "lineCode": oi.line_code,
                "itemId": str(oi.id),
                "skuCode": sku.sku_code,
                "complaintDeadline": deadlines_by_oi.get(oi.id),
                "productSlug": prod.slug,
                "name": oi.name,
                "department": oi.department,
                "qtyOrdered": oi.qty_ordered,
                "unitPricePaise": oi.unit_price_paise,
                "lineTotalPaise": oi.line_total_paise,
                "soldByWeight": oi.sold_by_weight,
                "estimatedWeightGrams": oi.estimated_weight_grams,
                "actualWeightGrams": oi.actual_weight_grams,
                "returnPolicyCode": oi.return_policy_code,
                "itemStatus": oi.item_status,
                "substitutionPref": oi.substitution_pref,
                "grade": oi.grade,
                "ripeness": oi.ripeness,
                "packedGrade": oi.packed_grade,
                "packedRipeness": oi.packed_ripeness,
                "options": oi.options_json or {},
                "variants": variants_by_product.get(prod.id, []),
                "batches": beauty_batches.get(oi.id, []),
                # Warehouse progress is for staff screens only.
                **(
                    {
                        "barcode": sku.barcode,
                        "pickedQty": oi.picked_qty,
                        "shortQty": oi.short_qty,
                        "shortReason": oi.short_reason,
                        "packedQty": oi.scanned_at_pack_qty,
                        "actualWeightGrams": oi.actual_weight_grams,
                    }
                    if mask_pii
                    else {}
                ),
            }
            for oi, sku, prod in items
        ],
        "pendingEdit": pending_edit,
        "timeline": [
            {
                "fromStatus": h.from_status,
                "toStatus": h.to_status,
                "actorRole": h.actor_role,
                "note": h.note,
                "at": h.at.isoformat(),
                "atIst": _format_ist(h.at),
            }
            for h in history
            if h.from_status != h.to_status
        ],
        "payments": [
            {
                "paymentCode": p.payment_code,
                "method": p.method,
                "amountPaise": p.amount_paise,
                "status": p.status,
                "reference": p.reference,
            }
            for p in payments
        ],
        "refunds": [
            {
                "refundCode": r.refund_code,
                "refundSource": r.refund_source,
                "amountPaise": r.amount_paise,
                "method": r.method,
                "status": r.status,
                "reason": r.reason,
                "releasedAt": r.released_at.isoformat() if r.released_at else None,
            }
            for r in refunds
        ],
        "gift": order.gift_json,
        "installationSlot": order.installation_slot,
        "notes": order.notes,
        "deliveryCode": delivery_code_plain,
        "deliveryCodeLocked": delivery_code_locked,
        "deliveryPartner": partner_info,
        "proofOfDelivery": pod_out,
        "cancellation": order.cancellation_json,
        "canCancel": order.status in await customer_cancel_statuses(db),
        "actions": await __import__(
            "app.services.order_actions_service", fromlist=["compute_order_actions"]
        ).compute_order_actions(
            db,
            order=order,
            items=[oi for oi, _, _ in items],
            cancel_statuses=await customer_cancel_statuses(db),
        ),
        "placedAt": order.created_at.isoformat(),
        "placedAtIst": _format_ist(order.created_at),
        "reservationExpiresAt": (
            order.reservation_expires_at.isoformat() if order.reservation_expires_at else None
        ),
        "cancelledAt": (order.cancellation_json.get("at") if order.cancellation_json else None),
    }


async def list_customer_orders(
    db: AsyncSession,
    *,
    customer_id: UUID,
    status_filter: str | None = None,
    page: int = 1,
    size: int = 20,
) -> dict[str, Any]:
    conds = [Order.customer_id == customer_id]
    if status_filter:
        conds.append(Order.status == status_filter.strip())

    total = int((await db.scalar(select(func.count()).select_from(Order).where(*conds))) or 0)
    offset = (page - 1) * size
    orders = list(
        (
            await db.execute(
                select(Order)
                .where(*conds)
                .order_by(Order.created_at.desc())
                .offset(offset)
                .limit(size)
            )
        )
        .scalars()
        .all()
    )

    counts_by_order: dict[UUID, int] = {}
    if orders:
        order_ids = [o.id for o in orders]
        rows = (
            await db.execute(
                select(OrderItem.order_id, func.coalesce(func.sum(OrderItem.qty_ordered), 0))
                .where(OrderItem.order_id.in_(order_ids))
                .group_by(OrderItem.order_id)
            )
        ).all()
        counts_by_order = {oid: int(cnt) for oid, cnt in rows}

    return {
        "items": [_order_summary(o, counts_by_order.get(o.id, 0)) for o in orders],
        "page": page,
        "size": size,
        "total": total,
    }


async def get_customer_order_detail(
    db: AsyncSession, *, customer_id: UUID, order_code: str
) -> dict[str, Any]:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    return await _build_order_detail(db, order, mask_pii=False)


async def cancel_customer_order(
    db: AsyncSession,
    *,
    customer_id: UUID,
    order_code: str,
    reason: str,
    idempotency_key: str | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    clean_reason = reason.strip()
    if len(clean_reason) < 3:
        raise AppError(
            "VALIDATION_ERROR",
            "Cancellation reason must be at least 3 characters",
            http_status=422,
        )

    from app.services.order_actions_service import (
        _check_or_replay_idempotency,
        _save_idempotency,
    )

    scope = f"order_cancel:{customer_id}:{order_code}"
    idem_payload = {"reason": clean_reason}
    replay = await _check_or_replay_idempotency(
        db, scope_key=scope, idempotency_key=idempotency_key, payload=idem_payload, now=now
    )
    if replay is not None:
        return replay

    order = (
        await db.execute(
            select(Order)
            .where(Order.order_code == order_code, Order.customer_id == customer_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)

    if order.status == "cancelled":
        raise AppError("ORDER_ALREADY_CANCELLED", "Order is already cancelled", http_status=409)

    from app.services.order_edit_service import assert_edit_window

    await assert_edit_window(db, order, now=now)

    if order.status not in await customer_cancel_statuses(db):
        raise AppError(
            "CANCEL_NOT_ALLOWED",
            f"Order cannot be cancelled once it is in '{order.status}' stage",
            http_status=409,
        )

    customer = await db.scalar(select(Customer).where(Customer.id == customer_id))
    actor_code = customer.customer_code if customer else str(customer_id)

    prev_status = order.status
    await release_reservation(db, order_code=order.order_code, actor_id=actor_code)
    await release_slot_capacity(
        db,
        warehouse_code=order.warehouse_code,
        slot_date=order.slot_date,
        slot_code=order.slot_code,
    )

    refund_pending = order.payment_status == "successful"
    refund_code: str | None = None
    refund_status: str | None = None
    order.status = "cancelled"
    order.reservation_expires_at = None
    order.cancellation_json = {
        "reason": clean_reason,
        "cancelledBy": "customer",
        "at": now.isoformat(),
        "refundPending": refund_pending,
    }

    note = clean_reason
    if refund_pending:
        payment = await db.scalar(
            select(Payment)
            .where(Payment.order_id == order.id, Payment.status == "successful")
            .order_by(Payment.created_at.desc())
        )
        refund = await create_refund(
            db,
            order=order,
            payment=payment,
            amount_paise=payment.amount_paise if payment else order.payable_paise,
            reason=f"Customer pre-release cancellation: {clean_reason}",
            refund_source="cancellation",
            initiated_by=actor_code,
            auto_release=True,
            at=now,
        )
        refund_code = refund.refund_code
        refund_status = refund.status
        order.cancellation_json = {
            **order.cancellation_json,
            "refundCode": refund_code,
            "refundStatus": refund_status,
        }
        note = f"{clean_reason} (automatic refund {refund_code}: {refund_status})"

    db.add(
        OrderStatusHistory(
            source=order.source,
            order_id=order.id,
            from_status=prev_status,
            to_status="cancelled",
            actor_id=actor_code,
            actor_role="customer",
            note=note,
            at=now,
        )
    )

    audit_code = await next_business_code(db, "AUD", pad=5)
    db.add(
        AuditLog(
            audit_code=audit_code,
            source=order.source,
            actor_id=actor_code,
            actor_role="customer",
            action="order.cancel",
            entity="order",
            entity_code=order.order_code,
            before_state=json.dumps({"status": prev_status}),
            after_state=json.dumps({"status": "cancelled", "refundPending": refund_pending}),
            reason=clean_reason,
            at=now,
        )
    )

    result = {
        "orderCode": order.order_code,
        "status": "cancelled",
        "cancelledAt": now.isoformat(),
        "refundPending": refund_pending,
        "refundCode": refund_code,
        "refundStatus": refund_status,
    }
    await _save_idempotency(
        db,
        scope_key=scope,
        idempotency_key=idempotency_key,
        payload=idem_payload,
        response_json=result,
        now=now,
    )
    return result


async def search_staff_orders(
    db: AsyncSession,
    *,
    scoped_warehouse: str | None,
    order_code: str | None = None,
    status_filter: str | None = None,
    warehouse_code: str | None = None,
    page: int = 1,
    size: int = 20,
) -> dict[str, Any]:
    conds = []
    if scoped_warehouse is not None:
        conds.append(Order.warehouse_code == scoped_warehouse)
    elif warehouse_code:
        conds.append(Order.warehouse_code == warehouse_code.strip())
    if order_code:
        conds.append(Order.order_code.ilike(f"%{order_code.strip()}%"))
    if status_filter:
        conds.append(Order.status == status_filter.strip())

    total = int((await db.scalar(select(func.count()).select_from(Order).where(*conds))) or 0)
    offset = (page - 1) * size
    orders = list(
        (
            await db.execute(
                select(Order)
                .where(*conds)
                .order_by(Order.created_at.desc())
                .offset(offset)
                .limit(size)
            )
        )
        .scalars()
        .all()
    )

    counts_by_order: dict[UUID, int] = {}
    if orders:
        order_ids = [o.id for o in orders]
        rows = (
            await db.execute(
                select(OrderItem.order_id, func.coalesce(func.sum(OrderItem.qty_ordered), 0))
                .where(OrderItem.order_id.in_(order_ids))
                .group_by(OrderItem.order_id)
            )
        ).all()
        counts_by_order = {oid: int(cnt) for oid, cnt in rows}

    items = []
    for o in orders:
        summary = _order_summary(o, counts_by_order.get(o.id, 0))
        summary["customer"] = {
            "name": mask_name(o.customer_name),
            "phone": mask_phone(o.customer_phone),
            "masked": True,
        }
        items.append(summary)

    return {"items": items, "page": page, "size": size, "total": total}


async def get_staff_order_detail(
    db: AsyncSession, *, order_code: str, scoped_warehouse: str | None
) -> dict[str, Any]:
    conds = [Order.order_code == order_code]
    if scoped_warehouse is not None:
        conds.append(Order.warehouse_code == scoped_warehouse)
    order = await db.scalar(select(Order).where(*conds))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    return await _build_order_detail(db, order, mask_pii=True)
