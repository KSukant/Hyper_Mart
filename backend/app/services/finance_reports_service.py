from __future__ import annotations

import csv
import io
from datetime import UTC, date, datetime, time, timedelta, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.masking import mask_name
from app.models.catalogue import Product, Sku
from app.models.cod import CodCollection, CodDeposit
from app.models.orders import Order, OrderItem
from app.models.payments import Payment
from app.models.refunds import Refund

_IST = timezone(timedelta(hours=5, minutes=30))


def _ist_bounds(
    date_from: date | None, date_to: date | None
) -> tuple[datetime | None, datetime | None]:
    start_utc: datetime | None = None
    end_utc: datetime | None = None
    if date_from is not None:
        start_ist = datetime.combine(date_from, time.min, tzinfo=_IST)
        start_utc = start_ist.astimezone(UTC)
    if date_to is not None:
        end_ist = datetime.combine(date_to, time.max, tzinfo=_IST)
        end_utc = end_ist.astimezone(UTC)
    return start_utc, end_utc


def _to_ist_date_str(dt: datetime) -> str:
    base = dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    return base.astimezone(_IST).date().isoformat()


def _mask_gateway_id(val: str | None) -> str | None:
    if not val:
        return None
    if len(val) <= 8:
        return "****"
    return f"{val[:4]}****{val[-4:]}"


def _rows_to_csv(headers: list[str], rows: list[list[Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(headers)
    for r in rows:
        writer.writerow(r)
    return buf.getvalue()


def _gst_split(total_paise: int, rate_pct: int) -> tuple[int, int, int, int]:
    """Return (taxable_paise, cgst_paise, sgst_paise, tax_paise) for GST-inclusive total."""
    if rate_pct <= 0 or total_paise <= 0:
        return total_paise, 0, 0, 0
    tax_paise = round(total_paise * rate_pct / (100 + rate_pct))
    taxable_paise = total_paise - tax_paise
    cgst_paise = tax_paise // 2
    sgst_paise = tax_paise - cgst_paise
    return taxable_paise, cgst_paise, sgst_paise, tax_paise


async def get_sales_summary(
    db: AsyncSession, *, date_from: date | None = None, date_to: date | None = None
) -> dict[str, Any]:
    start_utc, end_utc = _ist_bounds(date_from, date_to)
    stmt = select(Order).order_by(Order.created_at.asc())
    if start_utc is not None:
        stmt = stmt.where(Order.created_at >= start_utc)
    if end_utc is not None:
        stmt = stmt.where(Order.created_at <= end_utc)
    orders = list((await db.execute(stmt)).scalars().all())
    order_ids = [o.id for o in orders]

    ref_stmt = select(Refund).where(Refund.status.in_(("successful", "processing")))
    if order_ids:
        ref_stmt = ref_stmt.where(Refund.order_id.in_(order_ids))
    else:
        ref_stmt = ref_stmt.where(Refund.id.is_(None))
    refunds = list((await db.execute(ref_stmt)).scalars().all())
    refunds_paise = sum(r.amount_paise for r in refunds)

    oi_rows: list[OrderItem] = []
    if order_ids:
        oi_rows = list(
            (await db.execute(select(OrderItem).where(OrderItem.order_id.in_(order_ids))))
            .scalars()
            .all()
        )
    oi_by_order: dict[UUID, list[OrderItem]] = {}
    for oi in oi_rows:
        oi_by_order.setdefault(oi.order_id, []).append(oi)

    active_orders = [o for o in orders if o.status not in ("cancelled", "returned_to_warehouse")]
    gross_sales = sum(o.items_total_paise for o in active_orders)
    discounts = sum(o.discount_paise for o in active_orders)
    credits = sum(max(0, o.payable_paise - o.final_payable_paise) for o in active_orders)
    active_final = sum(o.final_payable_paise for o in active_orders)
    net_after_refunds = active_final - refunds_paise

    by_day: dict[str, dict[str, int]] = {}
    by_method: dict[str, dict[str, int]] = {}
    by_domain: dict[str, dict[str, int]] = {}

    for o in active_orders:
        day = _to_ist_date_str(o.created_at)
        d_bucket = by_day.setdefault(day, {"orders": 0, "grossPaise": 0, "netPaise": 0})
        d_bucket["orders"] += 1
        d_bucket["grossPaise"] += o.items_total_paise
        d_bucket["netPaise"] += o.final_payable_paise

        m_bucket = by_method.setdefault(o.payment_method, {"orders": 0, "netPaise": 0})
        m_bucket["orders"] += 1
        m_bucket["netPaise"] += o.final_payable_paise

        seen_depts: set[str] = set()
        for oi in oi_by_order.get(o.id, []):
            dom_b = by_domain.setdefault(oi.department, {"orders": 0, "itemsTotalPaise": 0})
            dom_b["itemsTotalPaise"] += oi.line_total_paise
            if oi.department not in seen_depts:
                dom_b["orders"] += 1
                seen_depts.add(oi.department)

    return {
        "totalOrders": len(orders),
        "activeOrders": len(active_orders),
        "grossSalesPaise": gross_sales,
        "discountsPaise": discounts,
        "creditsPaise": credits,
        "refundsPaise": refunds_paise,
        "activeOrderPayablePaise": active_final,
        "netRevenuePaise": net_after_refunds,
        "byDay": [{"date": k, **v} for k, v in sorted(by_day.items())],
        "byPaymentMethod": by_method,
        "byDomain": by_domain,
    }


def sales_to_csv(data: dict[str, Any]) -> str:
    rows = [[d["date"], d["orders"], d["grossPaise"], d["netPaise"]] for d in data["byDay"]]
    return _rows_to_csv(["date_ist", "orders", "gross_paise", "net_paise"], rows)


async def get_gst_summary(
    db: AsyncSession, *, date_from: date | None = None, date_to: date | None = None
) -> dict[str, Any]:
    start_utc, end_utc = _ist_bounds(date_from, date_to)
    stmt = (
        select(Order)
        .where(Order.invoice_no.is_not(None), Order.status != "cancelled")
        .order_by(Order.created_at.asc())
    )
    if start_utc is not None:
        stmt = stmt.where(Order.created_at >= start_utc)
    if end_utc is not None:
        stmt = stmt.where(Order.created_at <= end_utc)
    orders = list((await db.execute(stmt)).scalars().all())
    order_ids = [o.id for o in orders]

    hsn_agg: dict[tuple[str, int], dict[str, Any]] = {}
    invoice_register: list[dict[str, Any]] = []

    if order_ids:
        rows = (
            await db.execute(
                select(OrderItem, Product.hsn_code, Product.gst_rate_pct)
                .join(Sku, Sku.id == OrderItem.sku_id)
                .join(Product, Product.id == Sku.product_id)
                .where(OrderItem.order_id.in_(order_ids), OrderItem.item_status != "cancelled")
            )
        ).all()
        by_order_lines: dict[UUID, list[tuple[OrderItem, str, int]]] = {}
        for oi, hsn, rate in rows:
            by_order_lines.setdefault(oi.order_id, []).append((oi, hsn, int(rate)))

        for o in orders:
            inv_taxable = 0
            inv_cgst = 0
            inv_sgst = 0
            inv_tax = 0
            inv_total = 0
            for oi, hsn, rate in by_order_lines.get(o.id, []):
                taxable, cgst, sgst, tax = _gst_split(oi.line_total_paise, rate)
                inv_taxable += taxable
                inv_cgst += cgst
                inv_sgst += sgst
                inv_tax += tax
                inv_total += oi.line_total_paise
                b = hsn_agg.setdefault(
                    (hsn, rate),
                    {
                        "hsnCode": hsn,
                        "gstRatePct": rate,
                        "taxablePaise": 0,
                        "cgstPaise": 0,
                        "sgstPaise": 0,
                        "igstPaise": 0,
                        "taxPaise": 0,
                        "totalPaise": 0,
                    },
                )
                b["taxablePaise"] += taxable
                b["cgstPaise"] += cgst
                b["sgstPaise"] += sgst
                b["taxPaise"] += tax
                b["totalPaise"] += oi.line_total_paise

            invoice_register.append(
                {
                    "invoiceNo": o.invoice_no,
                    "invoiceDateIst": _to_ist_date_str(o.created_at),
                    "orderCode": o.order_code,
                    "taxablePaise": inv_taxable,
                    "cgstPaise": inv_cgst,
                    "sgstPaise": inv_sgst,
                    "igstPaise": 0,
                    "taxPaise": inv_tax,
                    "totalPaise": inv_total,
                }
            )

    return {
        "byHsn": list(hsn_agg.values()),
        "invoiceRegister": invoice_register,
        "totals": {
            "taxablePaise": sum(i["taxablePaise"] for i in invoice_register),
            "cgstPaise": sum(i["cgstPaise"] for i in invoice_register),
            "sgstPaise": sum(i["sgstPaise"] for i in invoice_register),
            "igstPaise": 0,
            "taxPaise": sum(i["taxPaise"] for i in invoice_register),
            "totalPaise": sum(i["totalPaise"] for i in invoice_register),
        },
    }


def gst_to_csv(data: dict[str, Any]) -> str:
    rows = [
        [
            r["invoiceNo"],
            r["invoiceDateIst"],
            r["orderCode"],
            r["taxablePaise"],
            r["cgstPaise"],
            r["sgstPaise"],
            r["igstPaise"],
            r["taxPaise"],
            r["totalPaise"],
        ]
        for r in data["invoiceRegister"]
    ]
    return _rows_to_csv(
        [
            "invoice_no",
            "invoice_date_ist",
            "order_code",
            "taxable_paise",
            "cgst_paise",
            "sgst_paise",
            "igst_paise",
            "tax_paise",
            "total_paise",
        ],
        rows,
    )


async def get_payments_reconciliation(
    db: AsyncSession, *, date_from: date | None = None, date_to: date | None = None
) -> dict[str, Any]:
    start_utc, end_utc = _ist_bounds(date_from, date_to)
    p_stmt = (
        select(Payment, Order)
        .join(Order, Order.id == Payment.order_id)
        .order_by(Payment.created_at.desc())
    )
    if start_utc is not None:
        p_stmt = p_stmt.where(Payment.created_at >= start_utc)
    if end_utc is not None:
        p_stmt = p_stmt.where(Payment.created_at <= end_utc)
    p_rows = (await db.execute(p_stmt)).all()

    payments_out = [
        {
            "paymentCode": p.payment_code,
            "orderCode": o.order_code,
            "method": p.method,
            "status": p.status,
            "amountPaise": p.amount_paise,
            "gatewayOrderId": _mask_gateway_id(p.gateway_order_id),
            "gatewayPaymentId": _mask_gateway_id(p.gateway_payment_id),
            "createdAt": p.created_at.isoformat(),
        }
        for p, o in p_rows
    ]

    # Reconciliation mismatches
    mismatches: list[dict[str, Any]] = []
    cols = (
        await db.execute(
            select(CodCollection, Order.order_code).join(Order, Order.id == CodCollection.order_id)
        )
    ).all()
    for c, oc in cols:
        if c.difference_paise != 0 or c.status == "mismatch":
            mismatches.append(
                {
                    "type": "cod_collection_diff",
                    "orderCode": oc,
                    "expectedPaise": c.expected_paise,
                    "actualPaise": c.collected_paise,
                    "differencePaise": c.difference_paise,
                }
            )
    deps = list((await db.execute(select(CodDeposit))).scalars().all())
    for d in deps:
        if d.status == "mismatch":
            mismatches.append(
                {
                    "type": "cod_deposit_mismatch",
                    "depositCode": d.deposit_code,
                    "amountPaise": d.amount_paise,
                    "detail": d.mismatch_note or d.mismatch_type or "Deposit mismatch",
                }
            )

    delivered_cod = list(
        (
            await db.execute(
                select(Order).where(Order.status == "delivered", Order.payment_method == "cod")
            )
        )
        .scalars()
        .all()
    )
    col_order_ids = {c.order_id for c, _ in cols}
    for o in delivered_cod:
        if o.id not in col_order_ids:
            mismatches.append(
                {
                    "type": "missing_cod_collection",
                    "orderCode": o.order_code,
                    "expectedPaise": o.final_payable_paise,
                    "actualPaise": 0,
                    "differencePaise": o.final_payable_paise,
                }
            )

    return {
        "payments": payments_out,
        "mismatches": mismatches,
        "mismatchCount": len(mismatches),
        "totalCapturedPaise": sum(p.amount_paise for p, _ in p_rows if p.status == "successful"),
    }


def payments_to_csv(data: dict[str, Any]) -> str:
    rows = [
        [p["paymentCode"], p["orderCode"], p["method"], p["status"], p["amountPaise"]]
        for p in data["payments"]
    ]
    return _rows_to_csv(["payment_code", "order_code", "method", "status", "amount_paise"], rows)


async def get_refunds_report(
    db: AsyncSession, *, date_from: date | None = None, date_to: date | None = None
) -> dict[str, Any]:
    start_utc, end_utc = _ist_bounds(date_from, date_to)
    stmt = (
        select(Refund, Order.order_code)
        .join(Order, Order.id == Refund.order_id)
        .order_by(Refund.created_at.desc())
    )
    if start_utc is not None:
        stmt = stmt.where(Refund.created_at >= start_utc)
    if end_utc is not None:
        stmt = stmt.where(Refund.created_at <= end_utc)
    rows = (await db.execute(stmt)).all()

    now = datetime.now(UTC)
    by_source: dict[str, dict[str, int]] = {}
    by_status: dict[str, dict[str, int]] = {}
    by_method: dict[str, dict[str, int]] = {}
    ageing = {"0_24h": 0, "1_3d": 0, "3_7d": 0, "7d_plus": 0}

    for r, _ in rows:
        for grp, key in (
            (by_source, r.refund_source),
            (by_status, r.status),
            (by_method, r.method),
        ):
            b = grp.setdefault(key, {"count": 0, "amountPaise": 0})
            b["count"] += 1
            b["amountPaise"] += r.amount_paise
        if r.status in ("requested", "under_review", "approved"):
            created = r.created_at if r.created_at.tzinfo else r.created_at.replace(tzinfo=UTC)
            age_hours = (now - created).total_seconds() / 3600.0
            if age_hours <= 24:
                ageing["0_24h"] += 1
            elif age_hours <= 72:
                ageing["1_3d"] += 1
            elif age_hours <= 168:
                ageing["3_7d"] += 1
            else:
                ageing["7d_plus"] += 1

    return {
        "totalCount": len(rows),
        "totalAmountPaise": sum(r.amount_paise for r, _ in rows),
        "bySource": by_source,
        "byStatus": by_status,
        "byMethod": by_method,
        "pendingAgeing": ageing,
        "items": [
            {
                "refundCode": r.refund_code,
                "orderCode": oc,
                "refundSource": r.refund_source,
                "method": r.method,
                "status": r.status,
                "amountPaise": r.amount_paise,
                "createdAt": r.created_at.isoformat(),
            }
            for r, oc in rows
        ],
    }


def refunds_to_csv(data: dict[str, Any]) -> str:
    rows = [
        [
            i["refundCode"],
            i["orderCode"],
            i["refundSource"],
            i["method"],
            i["status"],
            i["amountPaise"],
        ]
        for i in data["items"]
    ]
    return _rows_to_csv(
        ["refund_code", "order_code", "refund_source", "method", "status", "amount_paise"], rows
    )


async def get_cod_report(
    db: AsyncSession, *, date_from: date | None = None, date_to: date | None = None
) -> dict[str, Any]:
    start_utc, end_utc = _ist_bounds(date_from, date_to)
    stmt = (
        select(CodCollection, Order.order_code)
        .join(Order, Order.id == CodCollection.order_id)
        .order_by(CodCollection.collected_at.desc())
    )
    if start_utc is not None:
        stmt = stmt.where(CodCollection.collected_at >= start_utc)
    if end_utc is not None:
        stmt = stmt.where(CodCollection.collected_at <= end_utc)
    cols = (await db.execute(stmt)).all()

    by_partner: dict[str, dict[str, int]] = {}
    by_day: dict[str, dict[str, int]] = {}
    for c, _ in cols:
        pb = by_partner.setdefault(
            c.partner_id, {"collectedPaise": 0, "cashInHandPaise": 0, "count": 0}
        )
        pb["count"] += 1
        pb["collectedPaise"] += c.collected_paise
        if c.status == "recorded":
            pb["cashInHandPaise"] += c.collected_paise

        day = _to_ist_date_str(c.collected_at)
        dbuck = by_day.setdefault(day, {"count": 0, "collectedPaise": 0})
        dbuck["count"] += 1
        dbuck["collectedPaise"] += c.collected_paise

    deps = list(
        (await db.execute(select(CodDeposit).order_by(CodDeposit.created_at.desc())))
        .scalars()
        .all()
    )
    return {
        "totalCollectedPaise": sum(c.collected_paise for c, _ in cols),
        "byPartner": [{"partnerCode": k, **v} for k, v in sorted(by_partner.items())],
        "byDay": [{"date": k, **v} for k, v in sorted(by_day.items())],
        "depositsCount": len(deps),
        "depositsTotalPaise": sum(d.amount_paise for d in deps),
    }


def cod_to_csv(data: dict[str, Any]) -> str:
    rows = [
        [p["partnerCode"], p["count"], p["collectedPaise"], p["cashInHandPaise"]]
        for p in data["byPartner"]
    ]
    return _rows_to_csv(
        ["partner_code", "collection_count", "collected_paise", "cash_in_hand_paise"], rows
    )


async def get_order_invoice_data(
    db: AsyncSession,
    *,
    order_code: str,
    customer_id: UUID | None,
    mask_pii: bool,
) -> dict[str, Any]:
    stmt = select(Order).where(Order.order_code == order_code)
    if customer_id is not None:
        stmt = stmt.where(Order.customer_id == customer_id)
    order = await db.scalar(stmt)
    if order is None:
        raise AppError(code="NOT_FOUND", message="Order not found", http_status=404)
    if not order.invoice_no:
        raise AppError(
            code="INVOICE_NOT_READY",
            message="Invoice is generated once the order passes QC",
            http_status=409,
        )

    rows = (
        await db.execute(
            select(OrderItem, Sku.sku_code, Product.hsn_code, Product.gst_rate_pct)
            .join(Sku, Sku.id == OrderItem.sku_id)
            .join(Product, Product.id == Sku.product_id)
            .where(OrderItem.order_id == order.id, OrderItem.item_status != "cancelled")
            .order_by(OrderItem.line_code.asc())
        )
    ).all()

    items_out: list[dict[str, Any]] = []
    tot_taxable = 0
    tot_cgst = 0
    tot_sgst = 0
    for oi, sku_code, hsn, rate in rows:
        taxable, cgst, sgst, tax = _gst_split(oi.line_total_paise, int(rate))
        tot_taxable += taxable
        tot_cgst += cgst
        tot_sgst += sgst
        items_out.append(
            {
                "lineCode": oi.line_code,
                "skuCode": sku_code,
                "name": oi.name,
                "hsnCode": hsn,
                "gstRatePct": int(rate),
                "qty": oi.qty_ordered,
                "taxablePaise": taxable,
                "cgstPaise": cgst,
                "sgstPaise": sgst,
                "igstPaise": 0,
                "taxPaise": tax,
                "totalPaise": oi.line_total_paise,
            }
        )

    return {
        "invoiceNo": order.invoice_no,
        "invoiceDateIst": _to_ist_date_str(order.created_at),
        "orderCode": order.order_code,
        "customerName": mask_name(order.customer_name) if mask_pii else order.customer_name,
        "items": items_out,
        "totals": {
            "taxablePaise": tot_taxable,
            "cgstPaise": tot_cgst,
            "sgstPaise": tot_sgst,
            "igstPaise": 0,
            "taxPaise": tot_cgst + tot_sgst,
            "finalPayablePaise": order.final_payable_paise,
        },
    }
