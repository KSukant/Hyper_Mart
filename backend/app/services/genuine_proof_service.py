"""Genuine Proof service: provenance timelines, QR authenticity seals, claims, batch holds."""

from __future__ import annotations

import hashlib
import json
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.beauty_real import BatchQcCheck, BrandDocument, OrderItemBatch
from app.models.catalogue import Brand, Product, Sku
from app.models.fulfilment import Package, PackageItem
from app.models.genuine_proof import AuthenticityClaim, AuthenticitySeal, SealVerification
from app.models.governance import AuditLog, Setting
from app.models.identity import Customer, Staff
from app.models.inventory import StockBatch, StockLevel
from app.models.orders import Order, OrderItem
from app.models.payments import Payment
from app.models.returns import Return
from app.models.support import SupportCase
from app.services.notification_service import enqueue_event
from app.services.refund_service import create_refund

CROCKFORD_B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def generate_seal_code(length: int = 10) -> str:
    return "".join(secrets.choice(CROCKFORD_B32) for _ in range(length))


async def _get_genuine_settings(db: AsyncSession) -> dict[str, Any]:
    defaults: dict[str, Any] = {
        "seal.minItemPricePaise": 50000,
        "seal.bagSealForCheaperItems": True,
        "authClaim.windowDays": 30,
        "authClaim.slaDays": 7,
        "authClaim.batchHoldThreshold": 2,
    }
    rows = (await db.scalars(select(Setting).where(Setting.key.in_(list(defaults.keys()))))).all()
    for r in rows:
        defaults[r.key] = r.value_json
    return defaults


async def _resolve_package(db: AsyncSession, package_ref: str) -> Package:
    pkg: Package | None = None
    try:
        pkg = await db.get(Package, UUID(package_ref))
    except ValueError:
        pkg = await db.scalar(select(Package).where(Package.package_code == package_ref))
    if pkg is None:
        raise AppError("NOT_FOUND", "Package not found", http_status=404)
    return pkg


async def _beauty_items_for_package(
    db: AsyncSession, package_id: UUID
) -> list[tuple[PackageItem, OrderItem, Sku, Product]]:
    rows = (
        await db.execute(
            select(PackageItem, OrderItem, Sku, Product)
            .join(OrderItem, OrderItem.id == PackageItem.order_item_id)
            .join(Sku, Sku.id == OrderItem.sku_id)
            .join(Product, Product.id == Sku.product_id)
            .where(PackageItem.package_id == package_id, Product.department == "beauty")
        )
    ).all()
    return [(pi, oi, sk, pr) for pi, oi, sk, pr in rows]


def _serialize_seal(s: AuthenticitySeal) -> dict[str, Any]:
    return {
        "id": str(s.id),
        "code": s.code,
        "kind": s.kind,
        "orderId": str(s.order_id),
        "orderItemId": str(s.order_item_id) if s.order_item_id else None,
        "packageId": str(s.package_id) if s.package_id else None,
        "stockBatchId": str(s.stock_batch_id) if s.stock_batch_id else None,
        "skuId": str(s.sku_id) if s.sku_id else None,
        "status": s.status,
        "printedAt": s.printed_at.isoformat(),
        "appliedAt": s.applied_at.isoformat() if s.applied_at else None,
        "voidReason": s.void_reason,
    }


async def print_package_seals(
    db: AsyncSession,
    *,
    package_ref: str,
    actor_id: str,
    actor_role: str,
) -> list[dict[str, Any]]:
    pkg = await _resolve_package(db, package_ref)
    existing = (
        await db.scalars(
            select(AuthenticitySeal).where(
                AuthenticitySeal.package_id == pkg.id,
                AuthenticitySeal.status != "void",
            )
        )
    ).all()
    if existing:
        return [_serialize_seal(s) for s in existing]

    beauty_rows = await _beauty_items_for_package(db, pkg.id)
    if not beauty_rows:
        return []

    cfg = await _get_genuine_settings(db)
    min_paise = int(cfg["seal.minItemPricePaise"])
    bag_seal_on = bool(cfg["seal.bagSealForCheaperItems"])

    oi_ids = [oi.id for _, oi, _, _ in beauty_rows]
    oib_rows = (
        await db.scalars(select(OrderItemBatch).where(OrderItemBatch.order_item_id.in_(oi_ids)))
    ).all()
    batch_by_oi = {oib.order_item_id: oib.stock_batch_id for oib in oib_rows}

    created: list[AuthenticitySeal] = []
    needs_bag_seal = False
    for pi, oi, sk, _pr in beauty_rows:
        if oi.unit_price_paise >= min_paise:
            count = max(1, pi.qty)
            for _ in range(count):
                seal = AuthenticitySeal(
                    code=generate_seal_code(),
                    kind="item",
                    order_id=pkg.order_id,
                    order_item_id=oi.id,
                    package_id=pkg.id,
                    stock_batch_id=batch_by_oi.get(oi.id),
                    sku_id=sk.id,
                    printed_by=actor_id,
                )
                db.add(seal)
                created.append(seal)
        else:
            needs_bag_seal = True

    if needs_bag_seal and bag_seal_on:
        bag_seal = AuthenticitySeal(
            code=generate_seal_code(),
            kind="bag",
            order_id=pkg.order_id,
            order_item_id=None,
            package_id=pkg.id,
            stock_batch_id=None,
            sku_id=None,
            printed_by=actor_id,
        )
        db.add(bag_seal)
        created.append(bag_seal)

    await db.flush()
    if created:
        db.add(
            AuditLog(
                audit_code=await next_business_code(db, "audit"),
                source="real",
                actor_id=actor_id,
                actor_role=actor_role,
                action="seal.print",
                entity="package",
                entity_code=pkg.package_code,
                after_state=json.dumps({"codes": [s.code for s in created]}),
                reason="Printed genuine seals",
            )
        )
    await db.commit()
    return [_serialize_seal(s) for s in created]


async def apply_package_seal(
    db: AsyncSession,
    *,
    package_ref: str,
    seal_code: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    pkg = await _resolve_package(db, package_ref)
    seal = await db.scalar(
        select(AuthenticitySeal).where(
            AuthenticitySeal.code == seal_code.strip().upper(),
            AuthenticitySeal.package_id == pkg.id,
        )
    )
    if seal is None or seal.status == "void":
        raise AppError(
            "SEAL_MISMATCH",
            "This seal belongs to another item or package",
            http_status=422,
        )
    if seal.status == "applied":
        return _serialize_seal(seal)

    seal.status = "applied"
    seal.applied_by = actor_id
    seal.applied_at = datetime.now(UTC)
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="seal.apply",
            entity="authenticity_seal",
            entity_code=seal.code,
            after_state=json.dumps({"packageCode": pkg.package_code}),
            reason="Applied genuine seal at packing",
        )
    )
    await db.commit()
    return _serialize_seal(seal)


async def reprint_package_seal(
    db: AsyncSession,
    *,
    package_ref: str,
    seal_code: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    pkg = await _resolve_package(db, package_ref)
    old = await db.scalar(
        select(AuthenticitySeal).where(
            AuthenticitySeal.code == seal_code.strip().upper(),
            AuthenticitySeal.package_id == pkg.id,
        )
    )
    if old is None:
        raise AppError("NOT_FOUND", "Seal not found on this package", http_status=404)
    old.status = "void"
    old.void_reason = "reprinted"

    new_seal = AuthenticitySeal(
        code=generate_seal_code(),
        kind=old.kind,
        order_id=old.order_id,
        order_item_id=old.order_item_id,
        package_id=old.package_id,
        stock_batch_id=old.stock_batch_id,
        sku_id=old.sku_id,
        printed_by=actor_id,
    )
    db.add(new_seal)
    await db.flush()
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="seal.reprint",
            entity="authenticity_seal",
            entity_code=new_seal.code,
            before_state=json.dumps({"voidedCode": old.code}),
            after_state=json.dumps({"newCode": new_seal.code}),
            reason="Reprinted genuine seal",
        )
    )
    await db.commit()
    return _serialize_seal(new_seal)


async def assert_package_seals_applied(
    db: AsyncSession, package_id: UUID, *, require_printed: bool = True
) -> None:
    """Raises 422 SEALS_NOT_APPLIED if printed seals are unapplied or (when strict) missing."""
    unapplied = (
        await db.scalars(
            select(AuthenticitySeal).where(
                AuthenticitySeal.package_id == package_id,
                AuthenticitySeal.status == "printed",
            )
        )
    ).all()
    if unapplied:
        raise AppError(
            "SEALS_NOT_APPLIED",
            f"{len(unapplied)} genuine seal(s) must be applied before completing pack",
            http_status=422,
            details={"unappliedCodes": [s.code for s in unapplied]},
        )

    if not require_printed:
        return
    unapplied = (
        await db.scalars(
            select(AuthenticitySeal).where(
                AuthenticitySeal.package_id == package_id,
                AuthenticitySeal.status == "printed",
            )
        )
    ).all()
    if unapplied:
        raise AppError(
            "SEALS_NOT_APPLIED",
            f"{len(unapplied)} genuine seal(s) must be applied before completing pack",
            http_status=422,
            details={"unappliedCodes": [s.code for s in unapplied]},
        )

    beauty_rows = await _beauty_items_for_package(db, package_id)
    if not beauty_rows:
        return
    cfg = await _get_genuine_settings(db)
    min_paise = int(cfg["seal.minItemPricePaise"])
    bag_on = bool(cfg["seal.bagSealForCheaperItems"])
    needs_any = any(oi.unit_price_paise >= min_paise for _, oi, _, _ in beauty_rows) or (
        bag_on and any(oi.unit_price_paise < min_paise for _, oi, _, _ in beauty_rows)
    )
    if needs_any:
        applied_count = int(
            (
                await db.scalar(
                    select(func.count(AuthenticitySeal.id)).where(
                        AuthenticitySeal.package_id == package_id,
                        AuthenticitySeal.status == "applied",
                    )
                )
            )
            or 0
        )
        if applied_count == 0:
            raise AppError(
                "SEALS_NOT_APPLIED",
                "Print and apply genuine seals for beauty items before completing pack",
                http_status=422,
                details={"unappliedCodes": []},
            )


async def build_provenance(
    db: AsyncSession,
    *,
    product_slug: str | None = None,
    order_code: str | None = None,
    order_item_id: UUID | None = None,
    customer_id: UUID | None = None,
) -> dict[str, Any]:
    steps: list[dict[str, Any]] = []
    batch: StockBatch | None = None
    order: Order | None = None
    prod: Product | None = None
    oi: OrderItem | None = None
    seal_code: str | None = None

    if order_code and order_item_id:
        order = await db.scalar(select(Order).where(Order.order_code == order_code))
        if order is None or (customer_id is not None and order.customer_id != customer_id):
            raise AppError("NOT_FOUND", "Order not found", http_status=404)
        oi = await db.get(OrderItem, order_item_id)
        if oi is None or oi.order_id != order.id:
            raise AppError("NOT_FOUND", "Order item not found", http_status=404)
        sku = await db.get(Sku, oi.sku_id)
        prod = await db.get(Product, sku.product_id) if sku else None
        oib = await db.scalar(select(OrderItemBatch).where(OrderItemBatch.order_item_id == oi.id))
        if oib:
            batch = await db.get(StockBatch, oib.stock_batch_id)
        seal = await db.scalar(
            select(AuthenticitySeal).where(
                AuthenticitySeal.order_id == order.id,
                AuthenticitySeal.status != "void",
                (
                    (AuthenticitySeal.order_item_id == oi.id)
                    | (AuthenticitySeal.order_item_id.is_(None))
                ),
            )
        )
        seal_code = seal.code if seal else None
    elif product_slug:
        prod = await db.scalar(select(Product).where(Product.slug == product_slug))
        if prod is None:
            raise AppError("NOT_FOUND", "Product not found", http_status=404)
        sku_ids = list((await db.scalars(select(Sku.id).where(Sku.product_id == prod.id))).all())
        if sku_ids:
            sl_ids = list(
                (
                    await db.scalars(select(StockLevel.id).where(StockLevel.sku_id.in_(sku_ids)))
                ).all()
            )
            if sl_ids:
                batch = await db.scalar(
                    select(StockBatch)
                    .where(
                        StockBatch.stock_level_id.in_(sl_ids),
                        StockBatch.qty > 0,
                        StockBatch.status == "active",
                    )
                    .order_by(StockBatch.expiry_date.asc().nullslast())
                )
    else:
        raise AppError("VALIDATION_ERROR", "Provide product_slug or order+item", http_status=422)

    assert prod is not None
    brand = await db.scalar(select(Brand).where(Brand.brand_code == prod.brand_code))
    brand_name = brand.name if brand else prod.brand_code

    steps.append(
        {
            "key": "brand",
            "title": "Brand",
            "detail": f"{brand_name} — {prod.name}",
            "sourceLabel": "Brand claim",
            "date": None,
            "missing": False,
        }
    )

    doc: BrandDocument | None = None
    if batch and batch.brand_document_id:
        doc = await db.get(BrandDocument, batch.brand_document_id)
    if doc is None:
        doc = await db.scalar(
            select(BrandDocument).where(
                BrandDocument.brand == brand_name,
                BrandDocument.status == "verified",
            )
        )
    if batch and batch.supplier_name and doc and doc.status == "verified":
        steps.append(
            {
                "key": "distributor",
                "title": "Authorised distributor",
                "detail": f"{batch.supplier_name} · Invoice on file",
                "sourceLabel": "Document on file",
                "date": doc.verified_at.isoformat() if doc.verified_at else None,
                "missing": False,
            }
        )
    else:
        steps.append(
            {
                "key": "distributor",
                "title": "Authorised distributor",
                "detail": "Distributor details not on file",
                "sourceLabel": "Not provided",
                "date": None,
                "missing": True,
            }
        )

    qc: BatchQcCheck | None = None
    if batch:
        qc = await db.scalar(
            select(BatchQcCheck)
            .where(BatchQcCheck.stock_batch_id == batch.id)
            .order_by(BatchQcCheck.checked_at.desc())
        )
    steps.append(
        {
            "key": "warehouse",
            "title": "HyperMart warehouse, Coimbatore",
            "detail": (
                f"Batch {batch.batch_no} · "
                + ("Seal intact" if qc and qc.seal_ok else "Received at warehouse")
                if batch
                else "Batch assigned at pack"
            ),
            "sourceLabel": "HyperMart check",
            "date": (
                qc.checked_at.isoformat()
                if qc
                else (batch.received_at.isoformat() if batch and batch.received_at else None)
            ),
            "missing": batch is None,
        }
    )

    if order is not None:
        steps.append(
            {
                "key": "packed",
                "title": "Packed for you",
                "detail": f"Seal {seal_code}" if seal_code else "Packed at wh-cbe-01",
                "sourceLabel": "HyperMart check",
                "date": order.updated_at.isoformat() if order.updated_at else None,
                "missing": False,
            }
        )
        steps.append(
            {
                "key": "delivered",
                "title": "Delivered",
                "detail": f"Order {order.order_code}",
                "sourceLabel": "HyperMart check",
                "date": order.updated_at.isoformat() if order.status == "delivered" else None,
                "missing": order.status != "delivered",
            }
        )

    return {
        "batchNo": batch.batch_no if batch else None,
        "expiryDate": batch.expiry_date.isoformat() if batch and batch.expiry_date else None,
        "sealCode": seal_code,
        "steps": steps,
    }


async def verify_seal(
    db: AsyncSession,
    *,
    code: str,
    customer_id: UUID | None,
    ip_addr: str,
    user_agent: str,
) -> dict[str, Any]:
    clean = code.strip().upper()
    seal = await db.scalar(select(AuthenticitySeal).where(AuthenticitySeal.code == clean))
    if seal is None or seal.status == "void":
        return {
            "valid": False,
            "message": "This code isn't a valid HyperMart seal.",
        }

    settings = get_settings()
    salt = settings.OTP_HMAC_SECRET or "hypermart-seal-salt"
    ip_hash = hashlib.sha256(f"{salt}:{ip_addr}".encode()).hexdigest()
    now = datetime.now(UTC)
    order = await db.get(Order, seal.order_id)
    is_owner = bool(customer_id and order and order.customer_id == customer_id)

    db.add(
        SealVerification(
            seal_id=seal.id,
            verified_at=now,
            customer_id=customer_id,
            is_owner=is_owner,
            ip_hash=ip_hash,
            user_agent_short=(user_agent or "")[:120],
        )
    )
    seal.verify_count += 1
    seal.last_verified_at = now
    already_verified_before = seal.first_verified_at is not None
    if is_owner and seal.first_verified_at is None:
        seal.first_verified_at = now
        seal.first_verified_customer_id = customer_id

    sku = await db.get(Sku, seal.sku_id) if seal.sku_id else None
    prod = await db.get(Product, sku.product_id) if sku else None
    batch = await db.get(StockBatch, seal.stock_batch_id) if seal.stock_batch_id else None

    packer_first_name: str | None = None
    if seal.applied_by:
        staff = await db.scalar(select(Staff).where(Staff.employee_id == seal.applied_by))
        if staff and staff.name:
            packer_first_name = staff.name.split()[0]

    await db.commit()

    if not is_owner:
        return {
            "valid": True,
            "isOwner": False,
            "code": seal.code,
            "kind": seal.kind,
            "productName": prod.name if prod else "HyperMart Beauty Order",
            "batchExpiryMonth": (
                batch.expiry_date.strftime("%b %Y") if batch and batch.expiry_date else None
            ),
            "sealedAt": (
                seal.applied_at.isoformat() if seal.applied_at else seal.printed_at.isoformat()
            ),
            "alreadyVerifiedByBuyer": already_verified_before,
            "firstVerifiedAt": (
                seal.first_verified_at.isoformat() if seal.first_verified_at else None
            ),
        }

    prov = None
    if order and seal.order_item_id:
        prov = await build_provenance(
            db,
            order_code=order.order_code,
            order_item_id=seal.order_item_id,
            customer_id=customer_id,
        )

    bs = (sku.attrs_json or {}).get("beautySku") or {} if sku else {}
    return {
        "valid": True,
        "isOwner": True,
        "code": seal.code,
        "kind": seal.kind,
        "orderCode": order.order_code if order else None,
        "productName": prod.name if prod else "HyperMart Beauty Order",
        "shadeName": bs.get("shadeName") or (sku.variant_key if sku else None),
        "batchNo": batch.batch_no if batch else None,
        "expiryDate": batch.expiry_date.isoformat() if batch and batch.expiry_date else None,
        "packedAt": seal.applied_at.isoformat() if seal.applied_at else None,
        "packedByFirstName": packer_first_name,
        "deliveredAt": (
            order.updated_at.isoformat() if order and order.status == "delivered" else None
        ),
        "firstVerifiedAt": (seal.first_verified_at.isoformat() if seal.first_verified_at else None),
        "verifyCount": seal.verify_count,
        "provenance": prov,
    }


async def _check_and_hold_batch_if_needed(
    db: AsyncSession, *, batch_id: UUID | None, actor_id: str
) -> bool:
    if batch_id is None:
        return False
    cfg = await _get_genuine_settings(db)
    threshold = int(cfg["authClaim.batchHoldThreshold"])
    count = int(
        (
            await db.scalar(
                select(func.count(AuthenticityClaim.id)).where(
                    AuthenticityClaim.stock_batch_id == batch_id,
                    AuthenticityClaim.status.in_(["open", "checking_with_brand", "fake"]),
                )
            )
        )
        or 0
    )
    if count < threshold:
        return False
    batch = await db.get(StockBatch, batch_id)
    if batch is None or batch.status == "on_hold":
        return False
    batch.status = "on_hold"
    batch.hold_reason = "authenticity claims"
    batch.held_at = datetime.now(UTC)
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role="system",
            action="batch.auto_hold",
            entity="stock_batch",
            entity_code=batch.batch_no,
            after_state=json.dumps({"claimCount": count}),
            reason="Auto-held after authenticity claims",
        )
    )
    await enqueue_event(
        db,
        event_type="batch.on_hold",
        recipient_type="role",
        recipient_id="admin",
        link="/admin/inventory",
        data={
            "batch": batch.batch_no,
            "product": batch.batch_no,
            "count": count,
        },
        channels=("in_app",),
        dedupe_key=f"batch_on_hold:{batch.id}",
        source="real",
        notif_type="batch_on_hold",
    )
    return True


async def create_authenticity_claim(
    db: AsyncSession,
    *,
    order_code: str,
    order_item_id: UUID,
    customer_id: UUID,
    photos: list[str],
    description: str,
    seal_code: str | None = None,
) -> dict[str, Any]:
    if len(photos) < 2:
        raise AppError("VALIDATION_ERROR", "At least 2 photos are required", http_status=422)
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None or order.customer_id != customer_id:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    oi = await db.get(OrderItem, order_item_id)
    if oi is None or oi.order_id != order.id:
        raise AppError("NOT_FOUND", "Order item not found", http_status=404)

    cfg = await _get_genuine_settings(db)
    window_days = int(cfg["authClaim.windowDays"])
    sla_days = int(cfg["authClaim.slaDays"])
    if order.updated_at and (datetime.now(UTC) - order.updated_at).days > window_days:
        raise AppError(
            "WINDOW_EXPIRED",
            f"Authenticity claims must be raised within {window_days} days of delivery",
            http_status=422,
        )

    existing_open = await db.scalar(
        select(AuthenticityClaim).where(
            AuthenticityClaim.order_item_id == oi.id,
            AuthenticityClaim.status.in_(["open", "checking_with_brand"]),
        )
    )
    if existing_open is not None:
        raise AppError(
            "DUPLICATE_CLAIM",
            "An open claim already exists for this item",
            http_status=409,
        )

    oib = await db.scalar(select(OrderItemBatch).where(OrderItemBatch.order_item_id == oi.id))
    batch_id = oib.stock_batch_id if oib else None

    if not seal_code:
        seal = await db.scalar(
            select(AuthenticitySeal).where(
                AuthenticitySeal.order_id == order.id,
                AuthenticitySeal.status != "void",
                (
                    (AuthenticitySeal.order_item_id == oi.id)
                    | (AuthenticitySeal.order_item_id.is_(None))
                ),
            )
        )
        seal_code = seal.code if seal else None

    now = datetime.now(UTC)
    sla_due = now + timedelta(days=sla_days)
    case_code = await next_business_code(db, "case")
    sc = SupportCase(
        case_code=case_code,
        source="real",
        customer_id=customer_id,
        order_id=order.id,
        category="authenticity_claim",
        priority="high",
        status="open",
        sla_due_at=sla_due,
    )
    db.add(sc)
    await db.flush()

    claim_code = await next_business_code(db, "AC")
    claim = AuthenticityClaim(
        claim_code=claim_code,
        order_item_id=oi.id,
        customer_id=customer_id,
        seal_code=seal_code,
        stock_batch_id=batch_id,
        photos_json=photos,
        description=description.strip(),
        status="open",
        support_case_id=sc.id,
        sla_due_at=sla_due,
    )
    db.add(claim)
    await db.flush()

    await _check_and_hold_batch_if_needed(db, batch_id=batch_id, actor_id="system")

    cust = await db.get(Customer, customer_id)
    if cust:
        await enqueue_event(
            db,
            event_type="auth_claim.received",
            recipient_type="customer",
            recipient_id=cust.customer_code,
            link=f"/orders/{order.order_code}",
            data={"code": claim.claim_code, "product": oi.name, "days": sla_days},
            channels=("in_app", "email"),
            dedupe_key=f"auth_claim_received:{claim.claim_code}",
            source="real",
            notif_type="auth_claim_received",
        )
    await db.commit()
    return _serialize_claim(claim)


def _serialize_claim(c: AuthenticityClaim) -> dict[str, Any]:
    return {
        "id": str(c.id),
        "claimCode": c.claim_code,
        "orderItemId": str(c.order_item_id),
        "customerId": str(c.customer_id),
        "sealCode": c.seal_code,
        "stockBatchId": str(c.stock_batch_id) if c.stock_batch_id else None,
        "photos": c.photos_json or [],
        "description": c.description,
        "status": c.status,
        "decidedBy": c.decided_by,
        "decidedAt": c.decided_at.isoformat() if c.decided_at else None,
        "decisionNote": c.decision_note,
        "refundId": str(c.refund_id) if c.refund_id else None,
        "pickupId": str(c.pickup_id) if c.pickup_id else None,
        "supportCaseId": str(c.support_case_id) if c.support_case_id else None,
        "slaDueAt": c.sla_due_at.isoformat(),
        "createdAt": c.created_at.isoformat(),
    }


async def list_my_authenticity_claims(db: AsyncSession, customer_id: UUID) -> list[dict[str, Any]]:
    rows = (
        await db.scalars(
            select(AuthenticityClaim)
            .where(AuthenticityClaim.customer_id == customer_id)
            .order_by(AuthenticityClaim.created_at.desc())
        )
    ).all()
    return [_serialize_claim(c) for c in rows]


async def list_staff_authenticity_claims(
    db: AsyncSession, *, status_filter: str | None = None
) -> list[dict[str, Any]]:
    stmt = select(AuthenticityClaim).order_by(AuthenticityClaim.sla_due_at.asc())
    if status_filter:
        stmt = stmt.where(AuthenticityClaim.status == status_filter)
    rows = (await db.scalars(stmt)).all()
    return [_serialize_claim(c) for c in rows]


async def update_claim_status(
    db: AsyncSession,
    *,
    claim_ref: str,
    status: str,
    note: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    claim = await _resolve_claim(db, claim_ref)
    if status not in ("checking_with_brand", "withdrawn"):
        raise AppError("VALIDATION_ERROR", "Invalid status transition", http_status=422)
    claim.status = status
    claim.decision_note = note.strip()
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="auth_claim.status",
            entity="authenticity_claim",
            entity_code=claim.claim_code,
            after_state=json.dumps({"status": status, "note": note}),
            reason=note,
        )
    )
    await db.commit()
    return _serialize_claim(claim)


async def _resolve_claim(db: AsyncSession, claim_ref: str) -> AuthenticityClaim:
    c: AuthenticityClaim | None = None
    try:
        c = await db.get(AuthenticityClaim, UUID(claim_ref))
    except ValueError:
        c = await db.scalar(
            select(AuthenticityClaim).where(AuthenticityClaim.claim_code == claim_ref)
        )
    if c is None:
        raise AppError("NOT_FOUND", "Authenticity claim not found", http_status=404)
    return c


async def decide_authenticity_claim(
    db: AsyncSession,
    *,
    claim_ref: str,
    outcome: str,
    note: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    if outcome not in ("genuine", "fake"):
        raise AppError("VALIDATION_ERROR", "Outcome must be genuine or fake", http_status=422)
    claim = await _resolve_claim(db, claim_ref)
    if claim.status in ("genuine", "fake", "withdrawn"):
        raise AppError("INVALID_STATE", "Claim already decided", http_status=409)

    now = datetime.now(UTC)
    claim.status = outcome
    claim.decided_by = actor_id
    claim.decided_at = now
    claim.decision_note = note.strip()

    oi = await db.get(OrderItem, claim.order_item_id)
    order = await db.get(Order, oi.order_id) if oi else None
    cust = await db.get(Customer, claim.customer_id)

    if outcome == "fake" and oi and order:
        pay = await db.scalar(
            select(Payment)
            .where(Payment.order_id == order.id, Payment.status == "captured")
            .order_by(Payment.created_at.desc())
        )
        # Priority refund request (release stays with Finance Manager only)
        ref = await create_refund(
            db,
            order=order,
            payment=pay,
            amount_paise=oi.line_total_paise,
            reason=f"priority:authenticity_fake:{claim.claim_code}",
            refund_source="return",
            initiated_by=actor_id,
            auto_release=False,
        )
        claim.refund_id = ref.id

        # Free pickup return record
        ret_code = await next_business_code(db, "RET")
        ret = Return(
            return_code=ret_code,
            source="real",
            order_id=order.id,
            customer_id=claim.customer_id,
            reason="authenticity_fake",
            status="approved",
        )
        db.add(ret)
        await db.flush()
        claim.pickup_id = ret.id

        await _check_and_hold_batch_if_needed(db, batch_id=claim.stock_batch_id, actor_id=actor_id)

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="auth_claim.decide",
            entity="authenticity_claim",
            entity_code=claim.claim_code,
            after_state=json.dumps({"outcome": outcome, "note": note}),
            reason=note,
        )
    )
    if cust and oi:
        ev = "auth_claim_result_fake" if outcome == "fake" else "auth_claim_result_genuine"
        await enqueue_event(
            db,
            event_type=f"auth_claim.{outcome}",
            recipient_type="customer",
            recipient_id=cust.customer_code,
            link=f"/orders/{order.order_code}" if order else "/account",
            data={"product": oi.name, "note": note},
            channels=("in_app", "email"),
            dedupe_key=f"{ev}:{claim.claim_code}",
            source="real",
            notif_type=ev,
        )

    await db.commit()
    return _serialize_claim(claim)


async def hold_or_release_batch(
    db: AsyncSession,
    *,
    batch_id: UUID,
    hold: bool,
    reason: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    batch = await db.get(StockBatch, batch_id)
    if batch is None:
        raise AppError("NOT_FOUND", "Stock batch not found", http_status=404)
    if hold:
        batch.status = "on_hold"
        batch.hold_reason = reason.strip()
        batch.held_at = datetime.now(UTC)
    else:
        batch.status = "active"
        batch.released_by = actor_id
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="batch.hold" if hold else "batch.release",
            entity="stock_batch",
            entity_code=batch.batch_no,
            after_state=json.dumps({"status": batch.status, "reason": reason}),
            reason=reason,
        )
    )
    await db.commit()
    return {
        "id": str(batch.id),
        "batchNo": batch.batch_no,
        "status": batch.status,
        "holdReason": batch.hold_reason,
    }


async def auth_claim_sla_alerts_in_session(db: AsyncSession) -> int:
    cfg = await _get_genuine_settings(db)
    sla_hours = int(cfg["authClaim.slaHours"])
    cutoff = datetime.now(UTC) - timedelta(hours=sla_hours)
    rows = list(
        (
            await db.execute(
                select(AuthenticityClaim).where(
                    AuthenticityClaim.status.in_(["open", "checking_with_brand"]),
                    AuthenticityClaim.created_at <= cutoff,
                )
            )
        )
        .scalars()
        .all()
    )
    if not rows:
        return 0
    for claim in rows:
        await enqueue_event(
            db,
            event_type="auth_claim.sla_breach",
            recipient_type="role",
            recipient_id="support_lead",
            link="/portal/authenticity-claims",
            data={"claimCode": claim.claim_code, "status": claim.status},
            channels=("in_app",),
            dedupe_key=f"auth_claim_sla:{claim.claim_code}",
            source="real",
            notif_type="warning",
        )
    await db.commit()
    return len(rows)
