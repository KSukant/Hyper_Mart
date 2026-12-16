from __future__ import annotations

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from fastapi.responses import PlainTextResponse
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import AuthActor, CustomerActor, StaffActor
from app.auth.permissions import (
    PermissionActor,
    compute_effective_permissions,
    require_any_permission,
    require_authenticated_actor,
)
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.schemas.common import ok_response
from app.services.finance_reports_service import (
    cod_to_csv,
    get_cod_report,
    get_gst_summary,
    get_order_invoice_data,
    get_payments_reconciliation,
    get_refunds_report,
    get_sales_summary,
    gst_to_csv,
    payments_to_csv,
    refunds_to_csv,
    sales_to_csv,
)

router = APIRouter(tags=["reports"])


def _finance_access() -> object:
    return require_any_permission(
        ["refund.prepare", "refund.approve", "refund.release", "cod.deposit.verify", "audit.view"]
    )


@router.get("/reports/sales", response_model=None)
async def sales_report_route(
    actor: Annotated[PermissionActor, _finance_access()],
    db: Annotated[AsyncSession, Depends(get_session)],
    dateFrom: date | None = Query(default=None),
    dateTo: date | None = Query(default=None),
    format: str = Query(default="json", pattern=r"^(json|csv)$"),
) -> object:
    del actor
    data = await get_sales_summary(db, date_from=dateFrom, date_to=dateTo)
    if format == "csv":
        return PlainTextResponse(
            sales_to_csv(data),
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=sales_summary.csv"},
        )
    return ok_response(data)


@router.get("/reports/gst", response_model=None)
async def gst_report_route(
    actor: Annotated[PermissionActor, _finance_access()],
    db: Annotated[AsyncSession, Depends(get_session)],
    dateFrom: date | None = Query(default=None),
    dateTo: date | None = Query(default=None),
    format: str = Query(default="json", pattern=r"^(json|csv)$"),
) -> object:
    del actor
    data = await get_gst_summary(db, date_from=dateFrom, date_to=dateTo)
    if format == "csv":
        return PlainTextResponse(
            gst_to_csv(data),
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=gstr1_register.csv"},
        )
    return ok_response(data)


@router.get("/reports/payments", response_model=None)
async def payments_report_route(
    actor: Annotated[PermissionActor, _finance_access()],
    db: Annotated[AsyncSession, Depends(get_session)],
    dateFrom: date | None = Query(default=None),
    dateTo: date | None = Query(default=None),
    format: str = Query(default="json", pattern=r"^(json|csv)$"),
) -> object:
    del actor
    data = await get_payments_reconciliation(db, date_from=dateFrom, date_to=dateTo)
    if format == "csv":
        return PlainTextResponse(
            payments_to_csv(data),
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=payments_reconciliation.csv"},
        )
    return ok_response(data)


@router.get("/reports/refunds", response_model=None)
async def refunds_report_route(
    actor: Annotated[PermissionActor, _finance_access()],
    db: Annotated[AsyncSession, Depends(get_session)],
    dateFrom: date | None = Query(default=None),
    dateTo: date | None = Query(default=None),
    format: str = Query(default="json", pattern=r"^(json|csv)$"),
) -> object:
    del actor
    data = await get_refunds_report(db, date_from=dateFrom, date_to=dateTo)
    if format == "csv":
        return PlainTextResponse(
            refunds_to_csv(data),
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=refunds_report.csv"},
        )
    return ok_response(data)


@router.get("/reports/cod", response_model=None)
async def cod_report_route(
    actor: Annotated[PermissionActor, _finance_access()],
    db: Annotated[AsyncSession, Depends(get_session)],
    dateFrom: date | None = Query(default=None),
    dateTo: date | None = Query(default=None),
    format: str = Query(default="json", pattern=r"^(json|csv)$"),
) -> object:
    del actor
    data = await get_cod_report(db, date_from=dateFrom, date_to=dateTo)
    if format == "csv":
        return PlainTextResponse(
            cod_to_csv(data),
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=cod_report.csv"},
        )
    return ok_response(data)


@router.get("/orders/{order_code}/invoice")
async def order_invoice_route(
    order_code: str,
    actor: Annotated[AuthActor, require_authenticated_actor()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, object]:
    if isinstance(actor, CustomerActor):
        data = await get_order_invoice_data(
            db, order_code=order_code, customer_id=actor.customer.id, mask_pii=False
        )
        return ok_response(data)
    assert isinstance(actor, StaffActor)
    perms = await compute_effective_permissions(db, redis, actor.staff, settings)
    if not (
        {"refund.prepare", "refund.approve", "refund.release", "audit.view", "order.view_all"}
        & set(perms.keys())
    ):
        raise AppError(code="FORBIDDEN", message="Missing permission for invoice", http_status=403)
    data = await get_order_invoice_data(db, order_code=order_code, customer_id=None, mask_pii=True)
    return ok_response(data)
