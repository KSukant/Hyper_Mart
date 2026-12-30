"""Report-only script to detect historical double credits on order items (never mutates DB)."""

from __future__ import annotations

import asyncio
import csv
from pathlib import Path

from sqlalchemy import func, select

from app.db.session import get_session_factory
from app.models.order_edits import OrderPaymentAdjustment
from app.models.orders import Order, OrderItem


async def scan_double_credits() -> tuple[int, int]:
    reports_dir = Path(__file__).resolve().parents[1] / "reports"
    reports_dir.mkdir(parents=True, exist_ok=True)
    out_path = reports_dir / "double_credit_audit.csv"

    findings: list[dict[str, object]] = []
    total_over_paise = 0

    async with get_session_factory()() as db:
        orders = (
            await db.scalars(
                select(Order).where(
                    (Order.credit_paise > 0) | (Order.payable_paise < Order.items_total_paise)
                )
            )
        ).all()
        for o in orders:
            items = (await db.scalars(select(OrderItem).where(OrderItem.order_id == o.id))).all()
            item_paid_sum = sum(int(oi.unit_price_paise * oi.qty_ordered) for oi in items)
            adj_sum = int(
                (
                    await db.scalar(
                        select(
                            func.coalesce(func.sum(OrderPaymentAdjustment.amount_paise), 0)
                        ).where(
                            OrderPaymentAdjustment.order_id == o.id,
                            OrderPaymentAdjustment.direction == "refund",
                        )
                    )
                )
                or 0
            )
            if int(o.credit_paise) + adj_sum > item_paid_sum and item_paid_sum > 0:
                over = int(o.credit_paise) + adj_sum - item_paid_sum
                total_over_paise += over
                findings.append(
                    {
                        "order_code": o.order_code,
                        "source": o.source,
                        "item_paid_paise": item_paid_sum,
                        "credit_paise": o.credit_paise,
                        "adj_sum_paise": adj_sum,
                        "over_credit_paise": over,
                    }
                )

    with out_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(
            fh,
            fieldnames=[
                "order_code",
                "source",
                "item_paid_paise",
                "credit_paise",
                "adj_sum_paise",
                "over_credit_paise",
            ],
        )
        writer.writeheader()
        writer.writerows(findings)

    print(
        f"Double-credit audit: {len(findings)} order(s), "
        f"total_over_paise={total_over_paise} -> {out_path}"
    )
    return len(findings), total_over_paise


if __name__ == "__main__":
    asyncio.run(scan_double_credits())
