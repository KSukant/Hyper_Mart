"""Size waitlist ("notify me") and rental enquiries: saved for real, visible to Admin."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any
from urllib.parse import quote
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.catalogue import Product, Sku
from app.models.demand import RentEnquiry, StockWaitlist
from app.models.identity import Customer
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.pricing_engine import get_effective_settings


async def _product(db: AsyncSession, slug_or_id: str) -> Product:
    stmt = select(Product).where(Product.slug == slug_or_id)
    prod = await db.scalar(stmt)
    if prod is None:
        try:
            prod = await db.scalar(select(Product).where(Product.id == UUID(slug_or_id)))
        except ValueError:
            prod = None
    if prod is None:
        raise AppError("NOT_FOUND", "Product not found", http_status=404)
    return prod


async def join_waitlist(
    db: AsyncSession,
    *,
    customer: Customer,
    product: str,
    size: str | None,
    colour: str | None,
) -> dict[str, Any]:
    prod = await _product(db, product)
    clean_size = (size or "").strip()[:64]
    sku_id = None
    if clean_size:
        sku_id = await db.scalar(
            select(Sku.id).where(Sku.product_id == prod.id, Sku.variant_key == clean_size)
        )
    await db.execute(
        pg_insert(StockWaitlist)
        .values(
            customer_id=customer.id,
            product_id=prod.id,
            sku_id=sku_id,
            size=clean_size,
            colour=(colour or "").strip()[:64] or None,
            status="waiting",
        )
        .on_conflict_do_update(
            constraint="uq_waitlist_customer_size",
            set_={"status": "waiting", "notified_at": None},
        )
    )
    await db.flush()
    return {"product": prod.slug, "size": clean_size, "status": "waiting"}


async def notify_back_in_stock(db: AsyncSession, *, sku_id: UUID) -> int:
    """A SKU that was empty just got stock: tell the customers waiting for it."""
    sku = await db.get(Sku, sku_id)
    if sku is None:
        return 0
    prod = await db.get(Product, sku.product_id)
    rows = (
        await db.scalars(
            select(StockWaitlist)
            .where(
                StockWaitlist.product_id == sku.product_id,
                StockWaitlist.status == "waiting",
                (StockWaitlist.sku_id == sku_id) | StockWaitlist.sku_id.is_(None),
            )
            .with_for_update()
        )
    ).all()
    now = datetime.now(UTC)
    for w in rows:
        cust = await db.get(Customer, w.customer_id)
        if cust is None:
            continue
        await enqueue_event(
            db,
            event_type="back_in_stock",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(cust),
            entity_code=sku.sku_code,
            link=f"/product/{prod.slug}" if prod else None,
            data={"item": prod.name if prod else sku.sku_name, "size": w.size or "any size"},
            channels=("in_app",),
            dedupe_key=f"back-in-stock:{w.id}:{now.date().isoformat()}",
        )
        w.status = "notified"
        w.notified_at = now
    return len(rows)


async def waitlist_counts(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(Product.slug, Product.name, StockWaitlist.size, func.count())
            .join(Product, Product.id == StockWaitlist.product_id)
            .where(StockWaitlist.status == "waiting")
            .group_by(Product.slug, Product.name, StockWaitlist.size)
            .order_by(func.count().desc())
        )
    ).all()
    return [
        {"productSlug": slug, "productName": name, "size": size or "any", "waiting": int(n)}
        for slug, name, size, n in rows
    ]


async def create_rent_enquiry(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer: Customer,
    product: str,
    size: str | None,
    start_date: date | None,
    return_date: date | None,
    note: str | None,
) -> dict[str, Any]:
    prod = await _product(db, product)
    row = RentEnquiry(
        enquiry_code=await next_business_code(db, "RE", pad=5),
        customer_id=customer.id,
        product_id=prod.id,
        size=(size or None),
        start_date=start_date,
        return_date=return_date,
        note=(note or None),
    )
    db.add(row)
    await db.flush()
    number = str(
        (await get_effective_settings(db, redis)).get("shop", {}).get("whatsappNumber", "")
    )
    digits = "".join(ch for ch in number if ch.isdigit())
    text = (
        f"Hi HyperMart, I'd like to rent: {prod.name}"
        + (f" (size {size})" if size else "")
        + (f" from {start_date} to {return_date}" if start_date and return_date else "")
        + f". Enquiry {row.enquiry_code}."
    )
    return {
        "enquiryCode": row.enquiry_code,
        "whatsappUrl": f"https://wa.me/{digits}?text={quote(text)}" if digits else None,
    }


async def list_rent_enquiries(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(RentEnquiry, Product.name, Customer.customer_code)
            .join(Product, Product.id == RentEnquiry.product_id)
            .join(Customer, Customer.id == RentEnquiry.customer_id)
            .order_by(RentEnquiry.created_at.desc())
            .limit(200)
        )
    ).all()
    return [
        {
            "enquiryCode": r.enquiry_code,
            "product": name,
            "customerCode": ccode,
            "size": r.size,
            "startDate": r.start_date.isoformat() if r.start_date else None,
            "returnDate": r.return_date.isoformat() if r.return_date else None,
            "status": r.status,
            "createdAt": r.created_at.isoformat(),
        }
        for r, name, ccode in rows
    ]
