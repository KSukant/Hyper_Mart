from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.orders import Order, OrderItem
from app.models.support import CaseMessage, SupportCase
from app.services.notification_service import (
    enqueue_event,
    resolve_customer_notification_target,
)
from app.services.storage_service import media_url


class ItemGradePhotoIn(BaseModel):
    photoKey: str = Field(..., min_length=3, max_length=500)
    packedGrade: Literal["A", "B", "C"]
    packedRipeness: str | None = Field(default=None, max_length=32)


class FreshnessClaimIn(BaseModel):
    reason: str = Field(..., min_length=5, max_length=1000)
    photoKey: str | None = Field(default=None, max_length=500)


def _grade_photo_url(object_key: str | None) -> str | None:
    if not object_key:
        return None
    if object_key.startswith("/") or object_key.startswith("http"):
        return object_key
    if object_key.startswith("grade_photo/"):
        return media_url(object_key, f"/api/v1/uploads/grade-photo/{object_key.split('/', 1)[1]}")
    return f"/api/v1/uploads/{object_key}"


async def save_item_grade_photo(
    db: AsyncSession,
    *,
    order_code: str,
    item_id: UUID,
    staff_emp_id: str,
    payload: ItemGradePhotoIn,
) -> dict[str, Any]:
    order = await db.scalar(select(Order).where(Order.order_code == order_code))
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    oi = await db.scalar(
        select(OrderItem).where(OrderItem.id == item_id, OrderItem.order_id == order.id)
    )
    if oi is None:
        raise AppError("NOT_FOUND", "Order item not found", http_status=404)

    now = datetime.now(UTC)
    oi.grade_photo_key = payload.photoKey.strip()
    oi.packed_grade = payload.packedGrade
    if payload.packedRipeness:
        rip = payload.packedRipeness.strip().lower()
        if rip not in ("raw", "ready_to_eat", "very_ripe"):
            raise AppError(
                "VALIDATION_ERROR",
                "packedRipeness must be one of raw, ready_to_eat, very_ripe",
                http_status=422,
            )
        oi.packed_ripeness = rip
    else:
        oi.packed_ripeness = None
    oi.packed_at = now

    # Credit grade downgrade at packing via order_adjustments
    grade_rank = {"A": 0, "B": 1, "C": 2}
    ordered_g = (oi.grade or "A").upper()
    packed_g = (oi.packed_grade or ordered_g).upper()
    if grade_rank.get(packed_g, 0) > grade_rank.get(ordered_g, 0):
        from app.services.order_adjustments import apply_item_adjustment

        disc_by_grade = {"A": 0, "B": 10, "C": 25}
        diff_pct = max(0, disc_by_grade.get(packed_g, 0) - disc_by_grade.get(ordered_g, 0))
        credit_paise = int(round(oi.line_total_paise * diff_pct / 100))
        if credit_paise > 0:
            _ = staff_emp_id
            await apply_item_adjustment(
                db,
                order_item_id=oi.id,
                reason="quality_claim",
                amount_paise=credit_paise,
                source_ref=f"pack-grade:{oi.id}",
            )

    cust_target = await resolve_customer_notification_target(db, order.customer_id)
    if cust_target:
        await enqueue_event(
            db,
            event_type="produce.packed",
            recipient_type="customer",
            recipient_id=cust_target,
            link=f"/orders/{order.order_code}",
            data={
                "message": (
                    f"Packed for you: {oi.name} (Grade {oi.packed_grade}) in {order.order_code}."
                ),
                "orderCode": order.order_code,
                "itemId": str(oi.id),
                "grade": oi.packed_grade,
                "photoUrl": _grade_photo_url(oi.grade_photo_key),
            },
            channels=("in_app",),
            dedupe_key=f"produce.packed:{oi.id}:{uuid4().hex[:8]}",
            source=order.source,
            notif_type="produce_packed",
        )

    await db.commit()
    return {
        "itemId": str(oi.id),
        "orderCode": order.order_code,
        "packedGrade": oi.packed_grade,
        "packedRipeness": oi.packed_ripeness,
        "packedAt": oi.packed_at.isoformat() if oi.packed_at else None,
        "gradePhotoUrl": _grade_photo_url(oi.grade_photo_key),
    }


async def list_order_freshness_items(
    db: AsyncSession, *, order_code: str, customer_id: UUID
) -> list[dict[str, Any]]:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    rows = (
        await db.scalars(
            select(OrderItem).where(
                OrderItem.order_id == order.id,
                OrderItem.department == "food",
            )
        )
    ).all()
    return [
        {
            "itemId": str(oi.id),
            "name": oi.name,
            "packedGrade": oi.packed_grade,
            "packedRipeness": oi.packed_ripeness,
            "packedAt": oi.packed_at.isoformat() if oi.packed_at else None,
            "gradePhotoUrl": _grade_photo_url(oi.grade_photo_key),
        }
        for oi in rows
        if oi.grade_photo_key or oi.packed_grade
    ]


async def submit_freshness_claim(
    db: AsyncSession,
    *,
    order_code: str,
    item_id: UUID,
    customer_id: UUID,
    payload: FreshnessClaimIn,
) -> dict[str, Any]:
    order = await db.scalar(
        select(Order).where(Order.order_code == order_code, Order.customer_id == customer_id)
    )
    if order is None:
        raise AppError("NOT_FOUND", "Order not found", http_status=404)
    if order.status != "delivered":
        raise AppError(
            "ORDER_NOT_DELIVERED",
            "Freshness claims apply only to delivered orders",
            http_status=422,
        )
    now = datetime.now(UTC)
    if order.updated_at < now - timedelta(hours=24):
        raise AppError(
            "FRESHNESS_WINDOW_EXPIRED",
            "Freshness guarantee claims must be filed within 24 hours of delivery",
            http_status=422,
        )
    oi = await db.scalar(
        select(OrderItem).where(OrderItem.id == item_id, OrderItem.order_id == order.id)
    )
    if oi is None:
        raise AppError("NOT_FOUND", "Order item not found", http_status=404)

    case_code = await next_business_code(db, "CASE", pad=4)
    sc = SupportCase(
        case_code=case_code,
        source=order.source,
        customer_id=customer_id,
        order_id=order.id,
        category="quality_complaint",
        priority="high",
        status="open",
        sla_due_at=now + timedelta(hours=4),
    )
    db.add(sc)
    await db.flush()
    photo_note = f" [Photo: {payload.photoKey}]" if payload.photoKey else ""
    db.add(
        CaseMessage(
            source=order.source,
            case_id=sc.id,
            author_id=str(customer_id),
            author_role="customer",
            internal=False,
            body=f"Freshness claim for {oi.name}: {payload.reason.strip()}{photo_note}",
        )
    )
    await db.commit()
    return {
        "caseCode": sc.case_code,
        "status": sc.status,
        "itemId": str(oi.id),
    }


async def run_weekly_freshness_spot_check(db: AsyncSession) -> int:
    """Weekly ARQ check: count produce items with grade photos in the last 7 days."""
    cutoff = datetime.now(UTC) - timedelta(days=7)
    rows = (
        await db.scalars(
            select(OrderItem).where(
                OrderItem.packed_at >= cutoff,
                OrderItem.grade_photo_key.is_not(None),
            )
        )
    ).all()
    return len(rows)
