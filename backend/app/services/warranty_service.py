from __future__ import annotations

import io
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.catalogue import Product, Sku
from app.models.identity import Customer
from app.models.orders import Order, OrderItem
from app.models.warranty import (
    WarrantyClaim,
    WarrantyClaimEvent,
    WarrantyRecord,
    WarrantyTemplate,
)
from app.services.notification_service import enqueue_event, notification_target_for_customer


async def _find_template(
    db: AsyncSession, *, brand_code: str, category_code: str, department: str
) -> WarrantyTemplate | None:
    rows = list(
        (await db.scalars(select(WarrantyTemplate).where(WarrantyTemplate.active.is_(True)))).all()
    )
    for r in rows:
        if r.brand_code == brand_code and r.category_code == category_code:
            return r
    for r in rows:
        if r.brand_code == brand_code and r.category_code is None:
            return r
    for r in rows:
        if r.department == department and r.brand_code is None:
            return r
    return None


async def auto_create_warranties_for_order(
    db: AsyncSession, *, order: Order, at: datetime | None = None
) -> list[str]:
    now = at or datetime.now(UTC)
    items = list((await db.scalars(select(OrderItem).where(OrderItem.order_id == order.id))).all())
    elec_items = [oi for oi in items if oi.department == "electronics"]
    if not elec_items:
        return []

    sku_ids = [oi.sku_id for oi in elec_items]
    skus = {s.id: s for s in (await db.scalars(select(Sku).where(Sku.id.in_(sku_ids)))).all()}
    prod_ids = [s.product_id for s in skus.values()]
    prods = {
        p.id: p for p in (await db.scalars(select(Product).where(Product.id.in_(prod_ids)))).all()
    }

    created: list[str] = []
    for oi in elec_items:
        existing = await db.scalar(
            select(WarrantyRecord).where(WarrantyRecord.order_item_id == oi.id)
        )
        if existing is not None:
            continue
        sku = skus.get(oi.sku_id)
        prod = prods.get(sku.product_id) if sku else None
        if prod is None:
            continue
        tmpl = await _find_template(
            db,
            brand_code=prod.brand_code,
            category_code=prod.category_code,
            department=prod.department,
        )
        months = tmpl.months if tmpl else 12
        w_code = await next_business_code(db, "WRT", pad=5)
        rec = WarrantyRecord(
            warranty_code=w_code,
            customer_id=order.customer_id,
            order_id=order.id,
            order_code=order.order_code,
            order_item_id=oi.id,
            product_code=prod.product_code,
            product_name=oi.name,
            serial_number=oi.serial_numbers[0] if oi.serial_numbers else None,
            purchased_at=now,
            expires_at=now + timedelta(days=30 * months),
            status="active",
        )
        db.add(rec)
        created.append(w_code)
    await db.flush()
    return created


async def list_my_warranties(db: AsyncSession, *, customer_id: UUID) -> list[dict[str, Any]]:
    records = list(
        (
            await db.scalars(
                select(WarrantyRecord)
                .where(WarrantyRecord.customer_id == customer_id)
                .order_by(WarrantyRecord.purchased_at.desc())
            )
        ).all()
    )
    w_ids = [r.id for r in records]
    claims = (
        list(
            (
                await db.scalars(
                    select(WarrantyClaim)
                    .where(WarrantyClaim.warranty_id.in_(w_ids))
                    .order_by(WarrantyClaim.created_at.desc())
                )
            ).all()
        )
        if w_ids
        else []
    )
    claims_by_w: dict[UUID, list[dict[str, Any]]] = {}
    for c in claims:
        claims_by_w.setdefault(c.warranty_id, []).append(
            {
                "claimCode": c.claim_code,
                "claimType": c.claim_type,
                "status": c.status,
                "issueSummary": c.issue_summary,
                "brandTicketNo": c.brand_ticket_no,
                "createdAt": c.created_at.isoformat(),
            }
        )

    tmpl = await db.scalar(
        select(WarrantyTemplate).where(WarrantyTemplate.department == "electronics").limit(1)
    )
    return [
        {
            "warrantyCode": r.warranty_code,
            "orderCode": r.order_code,
            "productCode": r.product_code,
            "productName": r.product_name,
            "serialNumber": r.serial_number,
            "purchasedAt": r.purchased_at.isoformat(),
            "expiresAt": r.expires_at.isoformat(),
            "status": r.status,
            "serviceCenterPhone": tmpl.service_center_phone if tmpl else "+91 422 254 8800",
            "serviceCenterAddress": (
                tmpl.service_center_address
                if tmpl
                else "HyperMart Authorized Service Desk, Coimbatore"
            ),
            "coverageText": tmpl.coverage_text if tmpl else "12-month manufacturer warranty",
            "claims": claims_by_w.get(r.id, []),
        }
        for r in records
    ]


async def open_warranty_claim(
    db: AsyncSession,
    *,
    customer_id: UUID,
    warranty_code: str,
    issue_summary: str,
    photo_keys: list[str],
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    rec = await db.scalar(
        select(WarrantyRecord).where(
            WarrantyRecord.warranty_code == warranty_code,
            WarrantyRecord.customer_id == customer_id,
        )
    )
    if rec is None:
        raise AppError("NOT_FOUND", "Warranty record not found", http_status=404)
    if rec.status == "expired" or rec.expires_at < now:
        raise AppError("WARRANTY_EXPIRED", "This warranty has expired.", http_status=422)

    tmpl = await db.scalar(
        select(WarrantyTemplate).where(WarrantyTemplate.department == "electronics").limit(1)
    )
    doa_days = tmpl.doa_days if tmpl else 7
    claim_type = (
        "doa_exchange" if (now - rec.purchased_at) <= timedelta(days=doa_days) else "brand_service"
    )
    claim_code = await next_business_code(db, "WCL", pad=5)
    claim = WarrantyClaim(
        claim_code=claim_code,
        warranty_id=rec.id,
        customer_id=customer_id,
        issue_summary=issue_summary.strip(),
        photo_keys=photo_keys,
        claim_type=claim_type,
        status="opened",
    )
    db.add(claim)
    await db.flush()
    db.add(
        WarrantyClaimEvent(
            claim_id=claim.id,
            status="opened",
            note=f"Opened ({claim_type}): {issue_summary.strip()}",
            actor_id=str(customer_id),
            created_at=now,
        )
    )
    await enqueue_event(
        db,
        event_type="warranty.claim_opened",
        recipient_type="role",
        target_role="support_agent",
        warehouse_code="wh-cbe-01",
        entity_code=claim_code,
        link="/portal/warranty-repair",
        data={"claimCode": claim_code, "claimType": claim_type, "productName": rec.product_name},
        channels=("in_app",),
        dedupe_key=f"warranty.claim:{claim_code}",
        at=now,
    )
    await db.flush()
    return {
        "claimCode": claim_code,
        "claimType": claim_type,
        "status": "opened",
        "warrantyCode": rec.warranty_code,
    }


def render_claim_pack_pdf(
    *,
    claim: WarrantyClaim,
    warranty: WarrantyRecord,
    customer_name: str,
    template: WarrantyTemplate | None,
) -> bytes:
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    y = 800
    c.setFont("Helvetica-Bold", 15)
    c.drawString(48, y, f"HyperMart Warranty Claim Pack - {claim.claim_code}")
    y -= 24
    c.setFont("Helvetica", 10)
    rows = [
        f"Customer: {customer_name}",
        f"Order / Invoice Reference: {warranty.order_code}",
        f"Product: {warranty.product_name} ({warranty.product_code})",
        f"Serial / IMEI: {warranty.serial_number or 'N/A'}",
        f"Purchase Date: {warranty.purchased_at.date().isoformat()}",
        f"Warranty Expiry: {warranty.expires_at.date().isoformat()}",
        f"Claim Type: {claim.claim_type}",
        f"Issue Summary: {claim.issue_summary}",
        f"Service Center: "
        f"{template.service_center_address if template else 'Coimbatore Service Desk'}",
        f"Service Phone: {template.service_center_phone if template else '+91 422 254 8800'}",
    ]
    for line in rows:
        c.drawString(48, y, line[:100])
        y -= 18
    c.showPage()
    c.save()
    return buf.getvalue()


async def get_claim_pack_pdf_bytes(
    db: AsyncSession, *, customer_id: UUID, claim_code: str, customer_name: str
) -> bytes:
    claim = await db.scalar(
        select(WarrantyClaim).where(
            WarrantyClaim.claim_code == claim_code,
            WarrantyClaim.customer_id == customer_id,
        )
    )
    if claim is None:
        raise AppError("NOT_FOUND", "Warranty claim not found", http_status=404)
    warranty = await db.scalar(
        select(WarrantyRecord).where(WarrantyRecord.id == claim.warranty_id)
    )
    if warranty is None:
        raise AppError("NOT_FOUND", "Warranty record not found", http_status=404)
    tmpl = await db.scalar(
        select(WarrantyTemplate).where(WarrantyTemplate.department == "electronics").limit(1)
    )
    return render_claim_pack_pdf(
        claim=claim, warranty=warranty, customer_name=customer_name, template=tmpl
    )


async def daily_warranty_reminders_in_session(
    db: AsyncSession, *, at: datetime | None = None
) -> int:
    now = at or datetime.now(UTC)
    records = list(
        (
            await db.scalars(
                select(WarrantyRecord).where(WarrantyRecord.status.in_(("active", "expiring_soon")))
            )
        ).all()
    )
    notified = 0
    for rec in records:
        if rec.expires_at <= now:
            rec.status = "expired"
            continue
        days_left = (rec.expires_at - now).days
        if days_left <= 30 and rec.status == "active":
            rec.status = "expiring_soon"
            cust = await db.scalar(select(Customer).where(Customer.id == rec.customer_id))
            if cust is not None:
                await enqueue_event(
                    db,
                    event_type="warranty.expiring_soon",
                    recipient_type="customer",
                    recipient_id=notification_target_for_customer(cust),
                    entity_code=rec.warranty_code,
                    link="/account/devices",
                    data={
                        "warrantyCode": rec.warranty_code,
                        "productName": rec.product_name,
                        "daysLeft": days_left,
                    },
                    channels=("in_app",),
                    dedupe_key=f"warranty.exp30:{rec.warranty_code}",
                    at=now,
                )
                notified += 1
    await db.flush()
    return notified


async def support_list_warranty_claims(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(WarrantyClaim, WarrantyRecord, Customer)
            .join(WarrantyRecord, WarrantyRecord.id == WarrantyClaim.warranty_id)
            .join(Customer, Customer.id == WarrantyClaim.customer_id)
            .order_by(WarrantyClaim.created_at.desc())
            .limit(100)
        )
    ).all()
    return [
        {
            "claimCode": cl.claim_code,
            "warrantyCode": wr.warranty_code,
            "orderCode": wr.order_code,
            "productName": wr.product_name,
            "serialNumber": wr.serial_number,
            "customerName": cust.full_name,
            "issueSummary": cl.issue_summary,
            "claimType": cl.claim_type,
            "status": cl.status,
            "brandTicketNo": cl.brand_ticket_no,
            "createdAt": cl.created_at.isoformat(),
        }
        for cl, wr, cust in rows
    ]


async def support_update_warranty_claim(
    db: AsyncSession,
    *,
    claim_code: str,
    status: str,
    brand_ticket_no: str | None,
    note: str | None,
    actor_id: str,
    at: datetime | None = None,
) -> dict[str, Any]:
    now = at or datetime.now(UTC)
    claim = await db.scalar(
        select(WarrantyClaim).where(WarrantyClaim.claim_code == claim_code).with_for_update()
    )
    if claim is None:
        raise AppError("NOT_FOUND", "Warranty claim not found", http_status=404)
    claim.status = status
    if brand_ticket_no is not None:
        claim.brand_ticket_no = brand_ticket_no
    if note is not None:
        claim.notes = note
    db.add(
        WarrantyClaimEvent(
            claim_id=claim.id,
            status=status,
            note=note or f"Updated to {status}",
            actor_id=actor_id,
            created_at=now,
        )
    )
    cust = await db.scalar(select(Customer).where(Customer.id == claim.customer_id))
    if cust is not None:
        await enqueue_event(
            db,
            event_type="warranty.claim_updated",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(cust),
            entity_code=claim.claim_code,
            link="/account/devices",
            data={"claimCode": claim.claim_code, "status": status},
            channels=("in_app",),
            dedupe_key=f"warranty.upd:{claim.claim_code}:{status}",
            at=now,
        )
    await db.flush()
    return {"claimCode": claim.claim_code, "status": claim.status}


async def admin_list_warranty_templates(db: AsyncSession) -> list[dict[str, Any]]:
    rows = list(
        (
            await db.scalars(
                select(WarrantyTemplate).order_by(WarrantyTemplate.created_at.desc())
            )
        ).all()
    )
    return [
        {
            "templateCode": r.template_code,
            "brandCode": r.brand_code,
            "categoryCode": r.category_code,
            "department": r.department,
            "months": r.months,
            "doaDays": r.doa_days,
            "serviceCenterPhone": r.service_center_phone,
            "serviceCenterAddress": r.service_center_address,
            "active": r.active,
        }
        for r in rows
    ]


async def admin_create_warranty_template(
    db: AsyncSession, *, data: dict[str, Any]
) -> dict[str, Any]:
    code = str(data.get("templateCode") or await next_business_code(db, "WT", pad=4))
    row = WarrantyTemplate(
        template_code=code,
        brand_code=data.get("brandCode"),
        category_code=data.get("categoryCode"),
        department=str(data.get("department") or "electronics"),
        months=int(data.get("months") or 12),
        doa_days=int(data.get("doaDays") or 7),
        coverage_text=str(data.get("coverageText") or "Standard manufacturer warranty"),
        exclusions_text=str(data.get("exclusionsText") or "Physical/liquid damage excluded"),
        service_center_phone=str(data.get("serviceCenterPhone") or "+91 422 254 8800"),
        service_center_address=str(
            data.get("serviceCenterAddress") or "Coimbatore Authorized Service Desk"
        ),
    )
    db.add(row)
    await db.flush()
    return {"templateCode": row.template_code, "months": row.months}
