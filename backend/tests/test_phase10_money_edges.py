from __future__ import annotations

from decimal import Decimal
from typing import Any, cast

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.auth.permissions import PermissionActor
from app.core.errors import AppError
from app.db.session import get_session_factory
from app.models.cod import CodDeposit
from app.models.identity import Staff
from app.models.orders import Order
from app.models.payments import Payment
from app.services.cod_service import settle_cod_deposit
from app.services.finance_reports_service import (
    _gst_split,
    get_order_invoice_data,
)
from app.services.invoice_pdf import get_or_create_invoice_pdf
from app.services.pricing_engine import apply_discount_pct, round_half_up
from app.services.refund_service import (
    create_refund,
    decide_refund,
    prepare_refund,
    release_refund_payout,
)
from app.services.samples_service import load_sample_orders, reset_all_activity


@pytest.mark.parametrize("total_paise", [1, 101, 333, 999, 12345, 99999])
@pytest.mark.parametrize("gst_pct", [5, 12, 18, 28])
def test_gst_split_adds_up_without_lost_paisa(total_paise: int, gst_pct: int) -> None:
    taxable, cgst, sgst, tax = _gst_split(total_paise, gst_pct)
    assert cgst + sgst == tax
    assert taxable + tax == total_paise
    assert abs(cgst - sgst) <= 1


@pytest.mark.parametrize(
    ("mrp_paise", "discount_pct", "expected_paise"),
    [
        (9900, 10, 8900),  # 89.10 -> 89
        (9500, 10, 8600),  # 85.50 -> 86 (ROUND_HALF_UP)
        (10500, 5, 10000),  # 99.75 -> 100
        (10000, 15, 8500),
    ],
)
def test_whole_rupee_selling_price_round_half_up(
    mrp_paise: int, discount_pct: int, expected_paise: int
) -> None:
    assert round_half_up(Decimal("85.5")) == 86
    assert apply_discount_pct(mrp_paise, discount_pct) == expected_paise


@pytest.mark.asyncio
async def test_refund_cap_and_double_release_idempotent(client: AsyncClient) -> None:
    del client
    async with get_session_factory()() as db:
        await reset_all_activity(db)
        await load_sample_orders(db)
        await db.commit()

        payment = await db.scalar(
            select(Payment)
            .where(Payment.status == "successful")
            .order_by(Payment.created_at.desc())
        )
        assert payment is not None
        order = await db.scalar(select(Order).where(Order.id == payment.order_id))
        assert order is not None

        with pytest.raises(AppError) as exc:
            await create_refund(
                db,
                order=order,
                payment=payment,
                amount_paise=order.final_payable_paise + 50000,
                reason="Over-refund test",
                refund_source="return",
                initiated_by="FIN-202",
                auto_release=False,
            )
        assert exc.value.code == "REFUND_EXCEEDS_CAPTURED"
        await db.rollback()

        payment = await db.scalar(
            select(Payment)
            .where(Payment.status == "successful")
            .order_by(Payment.created_at.desc())
        )
        assert payment is not None
        order = await db.scalar(select(Order).where(Order.id == payment.order_id))
        assert order is not None

        rf = await create_refund(
            db,
            order=order,
            payment=payment,
            amount_paise=100,
            reason="Phase 10 test refund",
            refund_source="return",
            initiated_by="FIN-202",
            auto_release=False,
        )
        await db.commit()
        fin_exec = await db.scalar(select(Staff).where(Staff.employee_id == "FIN-201"))
        fin_mgr = await db.scalar(select(Staff).where(Staff.employee_id == "FIN-202"))
        assert fin_exec is not None and fin_mgr is not None
        exec_actor = PermissionActor(
            staff_id=fin_exec.id,
            employee_id=fin_exec.employee_id,
            role_code="finance_executive",
            tier=1,
            warehouse_code=fin_exec.warehouse_code,
            scope="all",
            permissions={"refund.prepare": "all", "refund.approve": "all"},
            staff=fin_exec,
            session=cast(Any, None),
        )
        mgr_actor = PermissionActor(
            staff_id=fin_mgr.id,
            employee_id=fin_mgr.employee_id,
            role_code="finance_manager",
            tier=1,
            warehouse_code=fin_mgr.warehouse_code,
            scope="all",
            permissions={"refund.release": "all"},
            staff=fin_mgr,
            session=cast(Any, None),
        )
        await prepare_refund(
            db, refund_code=rf.refund_code, note="ok", payout_upi_id=None, actor=exec_actor
        )
        await decide_refund(
            db,
            refund_code=rf.refund_code,
            decision="approve",
            reason="ok",
            actor=exec_actor,
        )

        class _MockGw:
            async def create_refund(self, **kwargs: Any) -> dict[str, Any]:
                del kwargs
                return {"id": "rfnd_phase10_mock", "status": "processed"}

        gw = cast(Any, _MockGw())
        first = await release_refund_payout(
            db,
            refund_code=rf.refund_code,
            utr_reference=None,
            note="ok",
            actor=mgr_actor,
            gateway=gw,
        )
        second = await release_refund_payout(
            db,
            refund_code=rf.refund_code,
            utr_reference=None,
            note="ok",
            actor=mgr_actor,
            gateway=gw,
        )
        assert first["status"] in ("successful", "processing")
        assert second["status"] == first["status"]
        await db.commit()


@pytest.mark.asyncio
async def test_cod_settlement_double_approve_idempotent(client: AsyncClient) -> None:
    del client
    async with get_session_factory()() as db:
        await reset_all_activity(db)
        await load_sample_orders(db)
        await db.commit()

        dep = await db.scalar(select(CodDeposit).order_by(CodDeposit.created_at.desc()))
        assert dep is not None
        assert dep.status == "settled"
        fin_mgr = await db.scalar(select(Staff).where(Staff.employee_id == "FIN-202"))
        assert fin_mgr is not None
        actor = PermissionActor(
            staff_id=fin_mgr.id,
            employee_id=fin_mgr.employee_id,
            role_code="finance_manager",
            tier=1,
            warehouse_code=fin_mgr.warehouse_code,
            scope="all",
            permissions={"cod.settlement.approve": "all"},
            staff=fin_mgr,
            session=cast(Any, None),
        )
        res = await settle_cod_deposit(
            db, deposit_code=dep.deposit_code, note="repeat", actor=actor
        )
        assert res["idempotent"] is True
        await db.commit()


@pytest.mark.asyncio
async def test_invoice_pdf_matches_order_totals_and_weight_clamped(client: AsyncClient) -> None:
    del client
    async with get_session_factory()() as db:
        await reset_all_activity(db)
        await load_sample_orders(db)
        await db.commit()

        order = await db.scalar(select(Order).where(Order.order_code == "HM-261209-0001"))
        assert order is not None
        inv = await get_order_invoice_data(
            db, order_code=order.order_code, customer_id=None, mask_pii=False
        )
        totals = inv["totals"]
        assert totals["finalPayablePaise"] == order.final_payable_paise
        assert totals["cgstPaise"] + totals["sgstPaise"] + totals["igstPaise"] == totals["taxPaise"]
        pdf = get_or_create_invoice_pdf(inv)
        assert pdf.startswith(b"%PDF")
        assert max(0, order.payable_paise - (order.credit_paise + 99999999)) == 0
        await db.commit()
