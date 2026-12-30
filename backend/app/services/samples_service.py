from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal, cast
from urllib.parse import urlsplit
from uuid import uuid4

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, create_async_engine

from app.auth.permissions import PermissionActor
from app.auth.sessions import ActiveSession
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.security import decrypt_secret
from app.db.session import get_redis
from app.integrations.razorpay import compute_checkout_signature, register_mock_payment
from app.models.catalogue import Sku
from app.models.cod import CodCollection, CodDeposit
from app.models.delivery import DeliveryAssignment, HandoverLedger, ProofOfDelivery
from app.models.fulfilment import Package, PackingTask, PickingTask, QcInspection
from app.models.identity import Customer, CustomerAddress, Staff
from app.models.inventory import StockMovement
from app.models.orders import DeliveryCode, Order, OrderItem, OrderStatusHistory
from app.models.payments import Payment
from app.models.refunds import Refund
from app.services.cart_service import add_cart_item, clear_cart
from app.services.checkout_service import CheckoutRequest, execute_checkout
from app.services.cod_service import create_cod_deposit, settle_cod_deposit, verify_cod_deposit
from app.services.delivery_service import (
    assign_delivery_partner,
    complete_partner_delivery,
    handover_order_packages,
    start_partner_delivery,
)
from app.services.fulfilment_service import (
    assign_pack_task,
    assign_pick_task,
    assign_qc_inspection,
    complete_pack_task,
    complete_pick_task,
    create_package_for_task,
    decide_qc_inspection,
    get_package_label,
    record_pick_weight,
    scan_pick_item,
    start_pack_task,
    start_pick_task,
)
from app.services.operations_service import release_order_to_warehouse
from app.services.payment_service import verify_browser_payment
from app.services.refund_service import decide_refund, prepare_refund, release_refund_payout

_SEED_DIR = Path(__file__).resolve().parents[3] / "seed"
_SAMPLE_FILE = _SEED_DIR / "sample-orders.json"
_MASTER_FILE = _SEED_DIR / "master-data.json"
_ALLOWED_SAMPLE_DBS = ("hypermart", "hypermart_test", "hypermart_e2e")


def _db_name(dsn: str) -> str:
    return urlsplit(dsn).path.lstrip("/").split("?")[0]


def _guard_dev_staging(settings: Settings, *, for_http: bool = True) -> None:
    if settings.APP_ENV == "production":
        if for_http:
            raise AppError(code="NOT_FOUND", message="Not found", http_status=404)
        raise RuntimeError("Sample/reset operations are disabled in production")
    db_name = _db_name(settings.DATABASE_URL)
    if db_name not in _ALLOWED_SAMPLE_DBS:
        if for_http:
            raise AppError(
                code="FORBIDDEN_DB",
                message=f"Refusing sample/reset operation on non-dev database '{db_name}'",
                http_status=403,
            )
        raise RuntimeError(f"Refusing sample/reset operation on non-dev database '{db_name}'")


def _owner_engine(settings: Settings) -> AsyncEngine:
    return create_async_engine(settings.migration_database_url, pool_pre_ping=True)


async def _staff_actor(db: AsyncSession, employee_id: str) -> PermissionActor:
    st = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
    if st is None:
        raise AppError(code="NOT_FOUND", message=f"Staff {employee_id} not found", http_status=404)
    now = datetime.now(UTC)
    fake_sess = ActiveSession(
        id=uuid4(),
        token_hash="sample-seed",
        subject_type="staff",
        subject_id=st.id,
        role_code=st.role_code,
        tier=1,
        totp_verified=True,
        last_seen_at=now,
        idle_expires_at=now + timedelta(hours=1),
        expires_at=now + timedelta(hours=8),
    )
    return PermissionActor(
        staff_id=st.id,
        employee_id=st.employee_id,
        role_code=st.role_code,
        tier=1,
        warehouse_code=st.warehouse_code,
        scope="all",
        permissions={
            "order.release": "all",
            "task.pick.assign": "all",
            "task.pick.complete": "all",
            "task.pack.complete": "all",
            "qc.decide": "all",
            "delivery.assign": "all",
            "dispatch.handover": "all",
            "delivery.complete": "all",
            "cod.deposit.submit": "all",
            "cod.deposit.verify": "all",
            "cod.settlement.approve": "all",
            "refund.prepare": "all",
            "refund.approve": "all",
            "refund.release": "all",
        },
        staff=st,
        session=fake_sess,
    )


async def load_sample_orders(
    db: AsyncSession,
    *,
    actor: PermissionActor | None = None,
    settings: Settings | None = None,
) -> dict[str, Any]:
    cfg = settings or get_settings()
    _guard_dev_staging(cfg, for_http=actor is not None)

    existing_count = int(
        (await db.scalar(select(func.count(Order.id)).where(Order.source == "sample"))) or 0
    )
    if existing_count >= 5:
        existing_codes = list(
            (
                await db.execute(
                    select(Order.order_code)
                    .where(Order.source == "sample")
                    .order_by(Order.created_at.asc())
                )
            )
            .scalars()
            .all()
        )
        return {"loaded": 0, "alreadyLoaded": True, "orderCodes": existing_codes}

    payload = json.loads(Path(_SAMPLE_FILE).read_text(encoding="utf-8"))
    master_payload = json.loads(Path(_MASTER_FILE).read_text(encoding="utf-8"))
    pricing_at = datetime.fromisoformat(str(master_payload["exportedAt"]).replace("Z", "+00:00"))
    scenarios: list[dict[str, Any]] = payload["scenarios"]
    created_codes: list[str] = []
    redis = get_redis()

    for sc in scenarios:
        cust = await db.scalar(
            select(Customer).where(Customer.customer_code == str(sc["customerId"]))
        )
        assert cust is not None, f"Customer {sc['customerId']} not found"
        addr = await db.scalar(
            select(CustomerAddress).where(
                CustomerAddress.customer_id == cust.id,
                CustomerAddress.pincode == str(sc["pincode"]),
            )
        )
        assert addr is not None, f"Address for {sc['customerId']} ({sc['pincode']}) not found"

        await clear_cart(db, customer_id=cust.id)
        for item in sc["items"]:
            sku_code = str(item["skuCode"])
            sku_obj = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
            is_w = bool(sku_obj and sku_obj.sold_by_weight)
            wg = (
                int(item["weightGrams"])
                if item.get("weightGrams") is not None
                else int(item["qty"]) * 1000
            )
            await add_cart_item(
                db,
                redis,
                customer=cust,
                sku_code=sku_code,
                qty=1 if is_w else int(item["qty"]),
                weight_grams=wg if is_w else None,
                pincode=str(sc["pincode"]),
            )

        placed_dt = datetime.fromisoformat(str(sc["timestamps"]["placedAt"]).replace("Z", "+00:00"))
        # Use today+2d slot_date for checkout validation, then align timestamps below
        _, co = await execute_checkout(
            db,
            redis,
            customer_id=cust.id,
            idempotency_key=f"sample-{sc['key']}-{placed_dt.date().isoformat()}",
            req=CheckoutRequest(
                addressId=addr.id,
                slotDate=(datetime.now(UTC) + timedelta(days=2)).date(),
                slotCode=str(sc["slotId"]),
                paymentMethod=cast(
                    Literal["upi", "card", "netbanking", "wallet", "cod"],
                    str(sc["paymentMethod"]),
                ),
                substitutionPref="cancel_item",
            ),
            at=placed_dt,
            pricing_at=pricing_at,
        )
        oc = str(co["orderCode"])
        created_codes.append(oc)

        if str(sc["paymentMethod"]) != "cod":
            pay = co["payment"]
            gw_ord = str(pay["gatewayOrderId"])
            gw_pay = f"pay_sample_{sc['key']}"
            register_mock_payment(
                gw_pay,
                {
                    "id": gw_pay,
                    "order_id": gw_ord,
                    "amount": int(pay["amountPaise"]),
                    "currency": "INR",
                    "status": "captured",
                },
            )
            sig = compute_checkout_signature(gw_ord, gw_pay, cfg.razorpay_key_secret)
            await verify_browser_payment(
                db,
                customer_id=cust.id,
                gateway_order_id=gw_ord,
                gateway_payment_id=gw_pay,
                signature=sig,
                settings=cfg,
                at=placed_dt,
            )

        actors_cfg = sc["actors"]
        ops_a = await _staff_actor(db, str(actors_cfg["operationsId"]))
        wh_a = await _staff_actor(db, str(actors_cfg["warehouseManagerId"]))
        pkr_a = await _staff_actor(db, str(actors_cfg["pickerId"]))
        pak_a = await _staff_actor(db, str(actors_cfg["packerId"]))
        qc_a = await _staff_actor(db, str(actors_cfg["qcId"]))
        dl_a = await _staff_actor(db, str(actors_cfg["deliveryPartnerId"]))
        fe_a = await _staff_actor(db, str(actors_cfg["financeExecId"]))
        fm_a = await _staff_actor(db, str(actors_cfg["financeManagerId"]))

        rel = await release_order_to_warehouse(
            db,
            order_code=oc,
            warehouse_code=None,
            note="Sample release",
            actor_id=ops_a.employee_id,
            actor_role=ops_a.role_code,
        )
        await db.commit()
        pick_code = str(rel["pickingTaskCode"])
        await assign_pick_task(
            db,
            task_code=pick_code,
            picker_employee_id=pkr_a.employee_id,
            scoped_warehouse=None,
            actor_id=wh_a.employee_id,
            actor_role=wh_a.role_code,
        )
        await db.commit()
        await start_pick_task(db, task_code=pick_code, picker_id=pkr_a.employee_id)
        await db.commit()

        order_obj = await db.scalar(select(Order).where(Order.order_code == oc))
        assert order_obj is not None
        oi_rows = list(
            (
                await db.execute(
                    select(OrderItem, Sku)
                    .join(Sku, Sku.id == OrderItem.sku_id)
                    .where(OrderItem.order_id == order_obj.id)
                    .order_by(OrderItem.line_code.asc())
                )
            ).all()
        )
        line_by_sku = {sku.sku_code: oi for oi, sku in oi_rows}

        for item in sc["items"]:
            sku_code = str(item["skuCode"])
            oi = line_by_sku[sku_code]
            await scan_pick_item(
                db,
                task_code=pick_code,
                picker_id=pkr_a.employee_id,
                code=str(item["barcode"]),
                qty=oi.qty_ordered,
            )
            if item.get("actualWeightGrams") is not None:
                await record_pick_weight(
                    db,
                    task_code=pick_code,
                    picker_id=pkr_a.employee_id,
                    line_code=oi.line_code,
                    actual_weight_grams=int(item["actualWeightGrams"]),
                )
        await db.commit()

        cp = await complete_pick_task(db, task_code=pick_code, picker_id=pkr_a.employee_id)
        await db.commit()
        pack_code = str(cp["packingTaskCode"])
        await assign_pack_task(
            db,
            task_code=pack_code,
            packer_employee_id=pak_a.employee_id,
            scoped_warehouse=None,
            actor_id=wh_a.employee_id,
            actor_role=wh_a.role_code,
        )
        await db.commit()
        await start_pack_task(db, task_code=pack_code, packer_id=pak_a.employee_id)
        await db.commit()

        pkg_items_by_idx: dict[int, list[dict[str, Any]]] = {}
        for item in sc["items"]:
            idx = int(item.get("packageIndex", 0))
            oi = line_by_sku[str(item["skuCode"])]
            pkg_items_by_idx.setdefault(idx, []).append(
                {"lineCode": oi.line_code, "qty": oi.qty_ordered}
            )
        for idx, ptype in enumerate(sc["packageTypes"]):
            pkg = await create_package_for_task(
                db,
                task_code=pack_code,
                packer_id=pak_a.employee_id,
                packaging_type=str(ptype),
                weight_kg=float(sc["packageWeightsKg"][idx]),
                items=pkg_items_by_idx.get(idx, []),
            )
            await get_package_label(
                db,
                task_code=pack_code,
                package_code=str(pkg["packageCode"]),
                packer_id=pak_a.employee_id,
            )
        await db.commit()

        cpk = await complete_pack_task(db, task_code=pack_code, packer_id=pak_a.employee_id)
        await db.commit()
        qc_code = str(cpk["qcCode"])
        await assign_qc_inspection(
            db,
            qc_code=qc_code,
            qc_employee_id=qc_a.employee_id,
            scoped_warehouse=None,
            actor_id=wh_a.employee_id,
            actor_role=wh_a.role_code,
        )
        await db.commit()
        await decide_qc_inspection(
            db,
            qc_code=qc_code,
            qc_id=qc_a.employee_id,
            decision="pass",
            checks=[{"checkKey": "seal", "passed": True}],
            reason=None,
        )
        await db.commit()

        if sc["key"] == "S4":
            for oi, _ in oi_rows:
                oi.serial_tracked = True
                oi.serial_numbers = [f"SN-{oi.line_code}-01"]
            await db.commit()

        asg = await assign_delivery_partner(
            db, order_code=oc, partner_code=dl_a.employee_id, actor=ops_a
        )
        asg_code = str(asg["assignmentCode"])
        await handover_order_packages(
            db,
            order_code=oc,
            scanned_package_codes=list(asg["packageCodes"]),
            condition_note="Sealed intact",
            actor=wh_a,
            settings=cfg,
        )
        dc = await db.scalar(select(DeliveryCode).where(DeliveryCode.order_id == order_obj.id))
        assert dc is not None and cfg.TOTP_ENCRYPTION_KEY
        plain_code = decrypt_secret(dc.code_enc, cfg.TOTP_ENCRYPTION_KEY)

        await start_partner_delivery(db, assignment_code=asg_code, actor=dl_a)
        await db.refresh(order_obj)
        await complete_partner_delivery(
            db,
            assignment_code=asg_code,
            delivery_code=plain_code,
            cod_collected_paise=order_obj.final_payable_paise
            if sc["paymentMethod"] == "cod"
            else None,
            cod_mode="cash" if sc["paymentMethod"] == "cod" else None,
            photo_object_key=f"pod/sample_{sc['key']}.jpg",
            note="Sample delivered",
            actor=dl_a,
            settings=cfg,
        )

        if sc.get("refundWeightAdjustment"):
            w_ref = await db.scalar(
                select(Refund).where(
                    Refund.order_id == order_obj.id, Refund.refund_source == "weight_adjustment"
                )
            )
            if w_ref is not None:
                await prepare_refund(
                    db,
                    refund_code=w_ref.refund_code,
                    note="Weight diff",
                    payout_upi_id=None,
                    actor=fe_a,
                )
                await decide_refund(
                    db, refund_code=w_ref.refund_code, decision="approve", reason=None, actor=fm_a
                )
                await release_refund_payout(
                    db, refund_code=w_ref.refund_code, utr_reference=None, note="Auto", actor=fm_a
                )

        if sc.get("codSettle"):
            await db.refresh(order_obj)
            dep = await create_cod_deposit(
                db,
                order_codes=[oc],
                amount_paise=order_obj.final_payable_paise,
                reference=f"DEP-SAMPLE-{sc['key']}",
                actor=dl_a,
            )
            await verify_cod_deposit(
                db,
                deposit_code=str(dep["depositCode"]),
                decision="verify",
                mismatch_type=None,
                mismatch_note=None,
                actor=fe_a,
            )
            await settle_cod_deposit(
                db,
                deposit_code=str(dep["depositCode"]),
                note="Sample settled",
                actor=fm_a,
            )

        eng = _owner_engine(cfg)
        try:
            async with eng.begin() as conn:
                for append_tbl in ("audit_log", "stock_movements", "order_status_history"):
                    await conn.execute(text(f"ALTER TABLE {append_tbl} DISABLE TRIGGER USER"))
                try:
                    oid = str(order_obj.id)
                    await conn.execute(
                        text(
                            "UPDATE orders SET source = 'sample', created_at = :dt WHERE id = :oid"
                        ),
                        {"oid": oid, "dt": placed_dt},
                    )
                    for tbl in (
                        "order_items",
                        "order_status_history",
                        "payments",
                        "refunds",
                        "picking_tasks",
                        "packing_tasks",
                        "qc_inspections",
                        "packages",
                        "delivery_assignments",
                        "handover_ledger",
                        "cod_collections",
                    ):
                        await conn.execute(
                            text(f"UPDATE {tbl} SET source = 'sample' WHERE order_id = :oid"),  # nosec B608
                            {"oid": oid},
                        )
                    await conn.execute(
                        text(
                            "UPDATE stock_movements SET source = 'sample' "
                            "WHERE reference_code = :oc"
                        ),
                        {"oc": oc},
                    )
                    await conn.execute(
                        text("UPDATE audit_log SET source = 'sample' WHERE entity_code = :oc"),
                        {"oc": oc},
                    )
                finally:
                    for append_tbl in ("audit_log", "stock_movements", "order_status_history"):
                        await conn.execute(text(f"ALTER TABLE {append_tbl} ENABLE TRIGGER USER"))
        finally:
            await eng.dispose()

    return {"loaded": len(created_codes), "alreadyLoaded": False, "orderCodes": created_codes}


async def remove_sample_orders(
    db: AsyncSession,
    *,
    actor: PermissionActor | None = None,
    settings: Settings | None = None,
) -> dict[str, Any]:
    del db
    cfg = settings or get_settings()
    _guard_dev_staging(cfg, for_http=actor is not None)

    eng = _owner_engine(cfg)
    try:
        async with eng.begin() as conn:
            sold_rows = (
                await conn.execute(
                    text(
                        "SELECT warehouse_code, sku_id, SUM(qty) AS sold_qty "
                        "FROM stock_movements "
                        "WHERE source = 'sample' AND reason = 'dispatched' "
                        "GROUP BY warehouse_code, sku_id"
                    )
                )
            ).all()
            for wh, sid, sqty in sold_rows:
                await conn.execute(
                    text(
                        "UPDATE stock_levels SET on_hand = on_hand + :qty, version = version + 1 "
                        "WHERE warehouse_code = :wh AND sku_id = :sid"
                    ),
                    {"qty": int(sqty), "wh": wh, "sid": sid},
                )

            for append_tbl in (
                "audit_log",
                "stock_movements",
                "order_status_history",
                "wallet_ledger",
                "payment_matches",
                "b2b_quote_events",
                "package_checklist_results",
                "installation_events",
            ):
                await conn.execute(text(f"ALTER TABLE {append_tbl} DISABLE TRIGGER USER"))

            for stmt in (
                (
                    "DELETE FROM warranty_claim_events WHERE claim_id IN "
                    "(SELECT id FROM warranty_claims WHERE warranty_id IN "
                    "(SELECT id FROM warranty_records WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')))"
                ),
                (
                    "DELETE FROM warranty_claims WHERE warranty_id IN "
                    "(SELECT id FROM warranty_records WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample'))"
                ),
                (
                    "DELETE FROM warranty_records WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM damage_cases WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM custody_checkpoints WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM order_shipments WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM cod_confirm_tokens WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "UPDATE order_edits SET payment_adjustment_id = NULL WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM ops_call_tasks WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM substitution_requests WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM order_payment_adjustments WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM order_edits WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM return_pickup_checks WHERE return_id IN "
                    "(SELECT id FROM returns WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM return_pickup_codes WHERE return_id IN "
                    "(SELECT id FROM returns WHERE source = 'sample')"
                ),
                "DELETE FROM case_messages WHERE source = 'sample'",
                "DELETE FROM support_cases WHERE source = 'sample'",
                "DELETE FROM return_inspections WHERE source = 'sample'",
                "DELETE FROM return_items WHERE source = 'sample'",
                "DELETE FROM returns WHERE source = 'sample'",
                (
                    "DELETE FROM refunds WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM payment_attempts WHERE payment_id IN "
                    "(SELECT id FROM payments WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample'))"
                ),
                (
                    "DELETE FROM payments WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM cod_deposit_orders WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM cod_deposits WHERE source = 'sample' "
                    "OR id NOT IN (SELECT deposit_id FROM cod_deposit_orders)"
                ),
                "DELETE FROM cod_collections WHERE source = 'sample'",
                (
                    "DELETE FROM proof_of_delivery WHERE assignment_id IN "
                    "(SELECT id FROM delivery_assignments WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM delivery_attempts WHERE assignment_id IN "
                    "(SELECT id FROM delivery_assignments WHERE source = 'sample')"
                ),
                "DELETE FROM handover_ledger WHERE source = 'sample'",
                "DELETE FROM delivery_assignments WHERE source = 'sample'",
                (
                    "DELETE FROM delivery_codes WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM qc_results WHERE qc_inspection_id IN "
                    "(SELECT id FROM qc_inspections WHERE source = 'sample')"
                ),
                "DELETE FROM qc_inspections WHERE source = 'sample'",
                (
                    "DELETE FROM package_items WHERE package_id IN "
                    "(SELECT id FROM packages WHERE source = 'sample')"
                ),
                "DELETE FROM packages WHERE source = 'sample'",
                "DELETE FROM packing_tasks WHERE source = 'sample'",
                (
                    "DELETE FROM picking_lines WHERE picking_task_id IN "
                    "(SELECT id FROM picking_tasks WHERE source = 'sample')"
                ),
                "DELETE FROM picking_tasks WHERE source = 'sample'",
                "DELETE FROM order_status_history WHERE source = 'sample'",
                (
                    "DELETE FROM authenticity_claims WHERE order_item_id IN "
                    "(SELECT id FROM order_items WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM seal_verifications WHERE seal_id IN "
                    "(SELECT id FROM authenticity_seals WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample'))"
                ),
                (
                    "DELETE FROM authenticity_seals WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM door_refusals WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM delivery_consents WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM order_item_batches WHERE order_item_id IN "
                    "(SELECT id FROM order_items WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM sample_credits WHERE source_order_item_id IN "
                    "(SELECT id FROM order_items WHERE source = 'sample')"
                ),
                (
                    "UPDATE sample_credits SET used_order_id = NULL WHERE used_order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                "DELETE FROM order_items WHERE source = 'sample'",
                (
                    "DELETE FROM stock_reservations WHERE order_code IN "
                    "(SELECT order_code FROM orders WHERE source = 'sample')"
                ),
                "DELETE FROM stock_movements WHERE source = 'sample'",
                (
                    "DELETE FROM partner_earning_entries WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM payment_links WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM bank_transfer_expectations WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM offer_claims WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "UPDATE b2b_quotes SET order_id = NULL WHERE order_id IN "
                    "(SELECT id FROM orders WHERE source = 'sample')"
                ),
                (
                    "DELETE FROM phone_order_otps WHERE session_id IN "
                    "(SELECT id FROM checkout_sessions WHERE order_code IN "
                    "(SELECT order_code FROM orders WHERE source = 'sample'))"
                ),
                "DELETE FROM orders WHERE source = 'sample'",
                "DELETE FROM notifications WHERE source = 'sample'",
                "DELETE FROM audit_log WHERE source = 'sample'",
            ):
                await conn.execute(text(stmt))

            for append_tbl in (
                "audit_log",
                "stock_movements",
                "order_status_history",
                "wallet_ledger",
                "payment_matches",
                "b2b_quote_events",
                "package_checklist_results",
                "installation_events",
            ):
                await conn.execute(text(f"ALTER TABLE {append_tbl} ENABLE TRIGGER USER"))
    finally:
        await eng.dispose()

    return {"removed": True}


async def reset_all_activity(
    db: AsyncSession,
    *,
    keep_session_id: str | None = None,
    actor: PermissionActor | None = None,
    settings: Settings | None = None,
) -> dict[str, Any]:
    del db
    cfg = settings or get_settings()
    _guard_dev_staging(cfg, for_http=actor is not None)

    master = json.loads(Path(_MASTER_FILE).read_text(encoding="utf-8"))
    sold_by_weight_codes = {
        str(s["skuCode"])
        for s in master.get("catalogue", {}).get("skus", [])
        if s.get("soldByWeight", False)
    }
    stock_by_sku = {
        str(s["skuCode"]): int(s.get("onHand", 50))
        * (1000 if str(s["skuCode"]) in sold_by_weight_codes else 1)
        for s in master["startingInventory"]
    }

    eng = _owner_engine(cfg)
    try:
        async with eng.begin() as conn:
            for append_tbl in (
                "audit_log",
                "stock_movements",
                "order_status_history",
                "wallet_ledger",
                "payment_matches",
                "b2b_quote_events",
                "package_checklist_results",
                "installation_events",
            ):
                await conn.execute(text(f"ALTER TABLE {append_tbl} DISABLE TRIGGER USER"))

            try:
                # order_edits <-> order_payment_adjustments reference each other.
                await conn.execute(text("UPDATE order_edits SET payment_adjustment_id = NULL"))
                for tbl in (
                    "custody_checkpoints",
                    "damage_cases",
                    "warranty_claim_events",
                    "warranty_claims",
                    "warranty_records",
                    "exchange_handover_receipts",
                    "exchange_quotes",
                    "order_shipments",
                    "cod_confirm_tokens",
                    "trust_events",
                    "customer_trust",
                    "subscription_runs",
                    "subscription_pauses",
                    "subscription_day_overrides",
                    "subscription_items",
                    "subscriptions",
                    "wallet_topups",
                    "phone_order_otps",
                    "payment_links",
                    "payment_matches",
                    "bank_statement_lines",
                    "bank_statement_imports",
                    "bank_transfer_expectations",
                    "offer_claims",
                    "reorder_suggestions",
                    "checkout_events",
                    "checkout_sessions",
                    "b2b_quote_events",
                    "b2b_quotes",
                    "business_accounts",
                    "package_checklist_results",
                    "installation_events",
                    "installation_requests",
                    "fit_check_results",
                    "refurb_units",
                    "partner_earning_entries",
                    "product_feedback",
                    "case_messages",
                    "support_cases",
                    "ops_call_tasks",
                    "substitution_requests",
                    "order_payment_adjustments",
                    "order_edits",
                    "return_pickup_checks",
                    "return_pickup_codes",
                    "compat_requests",
                    "customer_fit_devices",
                    "refunds",
                    "return_inspections",
                    "return_items",
                    "returns",
                    "webhook_events",
                    "payment_attempts",
                    "payments",
                    "cod_deposit_orders",
                    "cod_deposits",
                    "cod_collections",
                    "proof_of_delivery",
                    "delivery_attempts",
                    "handover_ledger",
                    "delivery_assignments",
                    "delivery_codes",
                    "qc_results",
                    "qc_inspections",
                    "package_items",
                    "packages",
                    "packing_tasks",
                    "picking_lines",
                    "picking_tasks",
                    "order_status_history",
                    "authenticity_claims",
                    "seal_verifications",
                    "authenticity_seals",
                    "door_refusals",
                    "delivery_consents",
                    "skin_checkins",
                    "disposal_tasks",
                    "order_item_batches",
                    "sample_credits",
                    "order_items",
                    "stock_reservations",
                    "stock_adjustments",
                    "stock_movements",
                    "wallet_ledger",
                    "orders",
                    "cart_items",
                    "carts",
                    "idempotency_keys",
                    "notifications",
                    "audit_log",
                ):
                    await conn.execute(text(f"DELETE FROM {tbl}"))  # nosec B608
            finally:
                for append_tbl in (
                    "audit_log",
                    "stock_movements",
                    "order_status_history",
                    "wallet_ledger",
                    "payment_matches",
                    "b2b_quote_events",
                ):
                    await conn.execute(text(f"ALTER TABLE {append_tbl} ENABLE TRIGGER USER"))

            if cfg.APP_ENV == "development":
                await conn.execute(
                    text(
                        "DELETE FROM id_sequences "
                        "WHERE counter_key LIKE 'HM-%' "
                        "OR counter_key LIKE 'INV-%' "
                        "OR counter_key IN ("
                        "'ASG','AUD','CASE','COD','DEP','JOB','MOV','NTF',"
                        "'PAK','PAY','PCK','PK','QC','REF','RET','ADJ','WLT'"
                        ")"
                    )
                )

            if keep_session_id:
                await conn.execute(
                    text("DELETE FROM sessions WHERE id::text != :sid"), {"sid": keep_session_id}
                )

            sku_rows = (await conn.execute(text("SELECT id, sku_code FROM skus"))).all()
            for sid, scode in sku_rows:
                target_qty = stock_by_sku.get(scode, 50)
                await conn.execute(
                    text(
                        "UPDATE stock_levels SET on_hand = :qty, reserved = 0, picked = 0, "
                        "packed = 0, damaged = 0, version = version + 1 WHERE sku_id = :sid"
                    ),
                    {"qty": target_qty, "sid": sid},
                )
    finally:
        await eng.dispose()

    return {"reset": True}


async def verify_sample_consistency(db: AsyncSession) -> dict[str, Any]:
    checks: list[dict[str, Any]] = []

    def push(group: str, cid: str, desc: str, ok: bool, detail: str) -> None:
        checks.append({"group": group, "id": cid, "description": desc, "ok": ok, "detail": detail})

    payload = json.loads(Path(_SAMPLE_FILE).read_text(encoding="utf-8"))
    scenarios: list[dict[str, Any]] = payload["scenarios"]

    sample_orders = list(
        (
            await db.execute(
                select(Order).where(Order.source == "sample").order_by(Order.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    real_order_count = int(
        (await db.scalar(select(func.count(Order.id)).where(Order.source != "sample"))) or 0
    )

    push(
        "Presence",
        "sample-count",
        "All 5 sample orders (S1-S5) present and marked source='sample'",
        len(sample_orders) == 5,
        f"Found {len(sample_orders)} sample orders",
    )

    sample_order_codes = {o.order_code for o in sample_orders}

    for idx, sc in enumerate(scenarios):
        o = sample_orders[idx] if idx < len(sample_orders) else None
        if o is None:
            continue

        ois = list(
            (await db.execute(select(OrderItem).where(OrderItem.order_id == o.id))).scalars().all()
        )
        pre_sum = sum(
            oi.line_total_paise if oi.sold_by_weight else (oi.unit_price_paise * oi.qty_ordered)
            for oi in ois
        )
        fees = o.delivery_fee_paise + o.cold_chain_fee_paise + o.heavy_fee_paise + o.cod_fee_paise
        expected_payable = pre_sum + fees
        post_sum = sum(oi.line_total_paise for oi in ois)
        weight_credit = int(
            (
                await db.scalar(
                    select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                        Refund.order_id == o.id,
                        Refund.refund_source == "weight_adjustment",
                    )
                )
            )
            or 0
        )
        expected_final = post_sum + fees - weight_credit
        push(
            "Order",
            f"{sc['key']}-order-math",
            f"{sc['key']}: itemsTotal, payable & finalPayable match",
            o.items_total_paise == pre_sum
            and o.payable_paise == expected_payable
            and o.final_payable_paise == expected_final,
            f"items={o.items_total_paise}/{pre_sum}, final={o.final_payable_paise}",
        )

        pay = await db.scalar(select(Payment).where(Payment.order_id == o.id).limit(1))
        exp_pay_st = "partially_refunded" if sc.get("refundWeightAdjustment") else "successful"
        push(
            "Payment",
            f"{sc['key']}-payment",
            f"{sc['key']}: payment matches payable & status {exp_pay_st}",
            bool(pay and pay.amount_paise == o.payable_paise and pay.status == exp_pay_st),
            pay.status if pay else "missing",
        )

        if sc.get("refundWeightAdjustment"):
            rf = await db.scalar(
                select(Refund).where(
                    Refund.order_id == o.id, Refund.refund_source == "weight_adjustment"
                )
            )
            diff = o.payable_paise - o.final_payable_paise
            push(
                "Payment",
                f"{sc['key']}-weight-refund",
                f"{sc['key']}: weight adjustment refund equals payable - finalPayable",
                bool(rf and diff > 0 and rf.amount_paise == diff and rf.status == "successful"),
                f"diff={diff}, refund={rf.amount_paise if rf else 0}",
            )

        pick = await db.scalar(select(PickingTask).where(PickingTask.order_id == o.id))
        pack = await db.scalar(select(PackingTask).where(PackingTask.order_id == o.id))
        qc = await db.scalar(select(QcInspection).where(QcInspection.order_id == o.id))
        push(
            "Tasks",
            f"{sc['key']}-tasks",
            f"{sc['key']}: pick, pack, QC tasks completed by scenario staff",
            bool(
                pick
                and pick.status == "completed"
                and pack
                and pack.status == "completed"
                and qc
                and qc.status == "passed"
            ),
            f"pick={pick.status if pick else None}, qc={qc.status if qc else None}",
        )

        pkgs = list(
            (await db.execute(select(Package).where(Package.order_id == o.id))).scalars().all()
        )
        hls = list(
            (await db.execute(select(HandoverLedger).where(HandoverLedger.order_id == o.id)))
            .scalars()
            .all()
        )
        push(
            "Packages",
            f"{sc['key']}-packages",
            f"{sc['key']}: packages sealed, labels printed, handed over",
            len(pkgs) == len(sc["packageTypes"])
            and all(p.label_printed and p.sealed for p in pkgs)
            and len(hls) == len(pkgs),
            f"pkgs={len(pkgs)}, handovers={len(hls)}",
        )

        if sc["key"] == "S4":
            push(
                "Electronics Serials",
                "S4-serials",
                "S4: electronics items have serial numbers recorded",
                all(oi.serial_tracked and len(oi.serial_numbers) > 0 for oi in ois),
                f"lines={len(ois)}",
            )

        deliv = await db.scalar(
            select(DeliveryAssignment).where(
                DeliveryAssignment.order_id == o.id, DeliveryAssignment.status == "delivered"
            )
        )
        pod = (
            await db.scalar(
                select(ProofOfDelivery).where(ProofOfDelivery.assignment_id == deliv.id)
            )
            if deliv
            else None
        )
        push(
            "Delivery",
            f"{sc['key']}-delivery",
            f"{sc['key']}: delivered with POD",
            bool(o.status == "delivered" and deliv is not None and pod is not None),
            o.status,
        )

        if sc.get("codSettle"):
            col = await db.scalar(select(CodCollection).where(CodCollection.order_id == o.id))
            dep = await db.scalar(
                select(CodDeposit).where(CodDeposit.partner_id == sc["actors"]["deliveryPartnerId"])
            )
            push(
                "COD",
                f"{sc['key']}-cod",
                "S3: COD collected and settled",
                bool(
                    col
                    and dep
                    and col.collected_paise == o.final_payable_paise
                    and dep.status == "settled"
                ),
                dep.status if dep else "missing",
            )

        hist = list(
            (
                await db.execute(
                    select(OrderStatusHistory).where(OrderStatusHistory.order_id == o.id)
                )
            )
            .scalars()
            .all()
        )
        push(
            "History & Audit",
            f"{sc['key']}-history-audit",
            f"{sc['key']}: status history >= 10 steps",
            len(hist) >= 10,
            f"history={len(hist)}",
        )

    movs_cnt = int(
        (
            await db.scalar(
                select(func.count(StockMovement.id)).where(
                    StockMovement.reference_code.in_(sample_order_codes),
                    StockMovement.reason == "dispatched",
                )
            )
        )
        or 0
    )
    push(
        "Stock",
        "stock-reconciliation",
        "Dispatched stock movements exist for sample orders",
        movs_cnt > 0,
        f"dispatched_movements={movs_cnt}",
    )

    from app.services.admin_tools_service import get_kpi_dashboard
    from app.services.finance_reports_service import get_payments_reconciliation

    rec = await get_payments_reconciliation(db)
    push(
        "Finance",
        "zero-mismatches",
        "Reconciliation report has 0 mismatches",
        rec["mismatchCount"] == 0,
        f"mismatches={rec['mismatchCount']}",
    )

    kpi = await get_kpi_dashboard(db)
    sample_ids = [o.id for o in sample_orders]
    sample_refunds = 0
    if sample_ids:
        sample_refunds = int(
            (
                await db.scalar(
                    select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                        Refund.order_id.in_(sample_ids),
                        Refund.status.in_(("successful", "processing")),
                    )
                )
            )
            or 0
        )
    sample_sum = sum(o.final_payable_paise for o in sample_orders) - sample_refunds
    kpi_ok = (
        kpi["deliveredCount"] >= 5 and kpi["netRevenuePaise"] >= sample_sum
        if real_order_count > 0
        else kpi["totalOrders"] == 5
        and kpi["deliveredCount"] == 5
        and kpi["netRevenuePaise"] == sample_sum
    )
    push(
        "Cross-Portal",
        "dashboard-metrics",
        "Dashboard KPI matches sample delivered count and net revenue",
        kpi_ok,
        f"delivered={kpi['deliveredCount']}, netRevenuePaise={kpi['netRevenuePaise']}",
    )

    failed = sum(1 for c in checks if not c["ok"])
    return {
        "passed": failed == 0,
        "total": len(checks),
        "failedCount": failed,
        "netRevenuePaise": sample_sum,
        "checks": checks,
    }
