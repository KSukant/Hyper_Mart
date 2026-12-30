import asyncio
from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import delete, select, update

from app.auth.sessions import STAFF_COOKIE_NAME, create_session
from app.core.config import get_settings
from app.core.errors import AppError
from app.db.session import close_connections, get_redis, get_session_factory
from app.models.catalogue import Sku
from app.models.identity import Session, Staff
from app.models.inventory import (
    StockAdjustment,
    StockBatch,
    StockLevel,
    StockReservation,
)
from app.services.inventory_service import (
    complete_sale,
    move_picked_to_packed,
    move_reserved_to_picked,
    release_reservation,
    reserve_stock,
    restock_return,
)


async def _staff_cookie(employee_id: str) -> tuple[str, Session]:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()
    async with factory() as db:
        st = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
        assert st is not None
        raw_sid, sess = await create_session(
            db,
            redis,
            subject_type="staff",
            subject_id=st.id,
            role_code=st.role_code,
            tier=2,
            totp_verified=True,
            ip_address="127.0.0.1",
            user_agent="pytest-inv",
            settings=settings,
        )
        await db.commit()
        row = await db.scalar(select(Session).where(Session.id == sess.id))
        assert row is not None
        return raw_sid, row


async def test_inventory_receiving_adjustments_damaged_and_scope(client: AsyncClient) -> None:
    inv_sid, inv_sess = await _staff_cookie("WH-441")  # inventory_officer (wh-cbe-01)
    wh_sid, wh_sess = await _staff_cookie("WH-401")  # warehouse_manager (wh-cbe-01)
    sup_sid, sup_sess = await _staff_cookie("SUP-102")  # support_agent (no inventory perm)
    factory = get_session_factory()

    async with factory() as db:
        st_row = await db.scalar(
            select(StockLevel).where(StockLevel.warehouse_code == "wh-cbe-01").limit(1)
        )
        assert st_row is not None
        sku = await db.scalar(select(Sku).where(Sku.id == st_row.sku_id))
        assert sku is not None
        orig_on_hand = st_row.on_hand
        orig_damaged = st_row.damaged
        sku_code = sku.sku_code

    try:
        await client.get("/api/v1/auth/csrf")
        csrf = client.cookies["hm_csrf"]

        # Support agent cannot receive goods -> 403
        forb = await client.post(
            "/api/v1/inventory/receive",
            json={
                "warehouseCode": "wh-cbe-01",
                "referenceCode": "GRN-FORB",
                "lines": [{"skuCode": sku_code, "qty": 5}],
            },
            cookies={STAFF_COOKIE_NAME: sup_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert forb.status_code == 403

        # Warehouse scope: WH-401 requesting wh-chn-01 -> 422 (single warehouse) or 404 (scope)
        oof = await client.get(
            "/api/v1/inventory?warehouse=wh-chn-01",
            cookies={STAFF_COOKIE_NAME: wh_sid},
        )
        assert oof.status_code in (404, 422)

        # Receive goods (+10)
        rec = await client.post(
            "/api/v1/inventory/receive",
            json={
                "warehouseCode": "wh-cbe-01",
                "referenceCode": "GRN-5A-1",
                "lines": [
                    {
                        "skuCode": sku_code,
                        "qty": 10,
                        "batchNo": "BATCH-5A-1",
                        "expiryDate": (date.today() + timedelta(days=90)).isoformat(),
                    }
                ],
            },
            cookies={STAFF_COOKIE_NAME: inv_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert rec.status_code == 200
        assert rec.json()["data"]["received"][0]["onHand"] == orig_on_hand + 10

        # Adjustment request (+5) by WH-441
        req_adj = await client.post(
            "/api/v1/inventory/adjustments",
            json={
                "warehouseCode": "wh-cbe-01",
                "skuCode": sku_code,
                "delta": 5,
                "reason": "Count correction",
            },
            cookies={STAFF_COOKIE_NAME: inv_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert req_adj.status_code == 201
        adj_code = req_adj.json()["data"]["adjustmentCode"]

        # Inventory officer cannot approve their own adjustment -> 403
        self_app = await client.post(
            f"/api/v1/inventory/adjustments/{adj_code}/decide",
            json={"approve": True, "note": "self-approve attempt"},
            cookies={STAFF_COOKIE_NAME: inv_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert self_app.status_code == 403

        # Warehouse manager approves -> applied (+5)
        dec = await client.post(
            f"/api/v1/inventory/adjustments/{adj_code}/decide",
            json={"approve": True, "note": "Verified bin count"},
            cookies={STAFF_COOKIE_NAME: wh_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert dec.status_code == 200
        assert dec.json()["data"]["status"] == "approved"

        # Mark damaged (+2)
        dmg = await client.post(
            "/api/v1/inventory/damaged",
            json={
                "warehouseCode": "wh-cbe-01",
                "skuCode": sku_code,
                "qty": 2,
                "reason": "Damaged in handling",
            },
            cookies={STAFF_COOKIE_NAME: inv_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert dmg.status_code == 200
        assert dmg.json()["data"]["damaged"] == orig_damaged + 2

        # Low-stock & batches endpoints
        assert (
            await client.get("/api/v1/inventory/low-stock", cookies={STAFF_COOKIE_NAME: wh_sid})
        ).status_code == 200
        assert (
            await client.get("/api/v1/inventory/batches", cookies={STAFF_COOKIE_NAME: wh_sid})
        ).status_code == 200
    finally:
        async with factory() as db:
            await db.execute(
                update(StockLevel)
                .where(StockLevel.sku_id == st_row.sku_id, StockLevel.warehouse_code == "wh-cbe-01")
                .values(on_hand=orig_on_hand, damaged=orig_damaged)
            )
            await db.execute(delete(StockBatch).where(StockBatch.batch_no == "BATCH-5A-1"))
            await db.execute(delete(StockAdjustment).where(StockAdjustment.sku_id == st_row.sku_id))
            await db.execute(
                delete(Session).where(Session.id.in_([inv_sess.id, wh_sess.id, sup_sess.id]))
            )
            await db.commit()
        await close_connections()


async def test_concurrent_last_unit_reservation_and_all_or_nothing() -> None:
    factory = get_session_factory()
    async with factory() as db:
        rows = (
            await db.scalars(
                select(StockLevel).where(StockLevel.warehouse_code == "wh-cbe-01").limit(2)
            )
        ).all()
        assert len(rows) == 2
        s1, s2 = rows[0], rows[1]
        orig1 = (s1.on_hand, s1.reserved, s1.picked, s1.packed, s1.damaged)
        orig2 = (s2.on_hand, s2.reserved, s2.picked, s2.packed, s2.damaged)
        # Set s1 to exactly 1 unit available, s2 to 0 available
        s1.on_hand, s1.reserved, s1.picked, s1.packed, s1.damaged = 1, 0, 0, 0, 0
        s2.on_hand, s2.reserved, s2.picked, s2.packed, s2.damaged = 0, 0, 0, 0, 0
        await db.commit()

    async def _try_reserve(order_code: str) -> str:
        async with factory() as db:
            try:
                await reserve_stock(
                    db,
                    order_code=order_code,
                    warehouse_code="wh-cbe-01",
                    lines=[(s1.sku_id, 1)],
                )
                await db.commit()
                return "ok"
            except AppError as exc:
                await db.rollback()
                return exc.code

    try:
        # Concurrent race for the last 1 unit
        r1, r2 = await asyncio.gather(
            _try_reserve("HM-RACE-1"),
            _try_reserve("HM-RACE-2"),
        )
        assert sorted([r1, r2]) == ["OUT_OF_STOCK", "ok"]

        # Release winning reservation
        winner = "HM-RACE-1" if r1 == "ok" else "HM-RACE-2"
        async with factory() as db:
            await release_reservation(db, order_code=winner)
            await db.commit()

        # All-or-nothing across multi-line reserve (s1=1 ok, s2=0 fails -> s1 stays unreserved)
        async with factory() as db:
            with pytest.raises(AppError) as exc:
                await reserve_stock(
                    db,
                    order_code="HM-AON-1",
                    warehouse_code="wh-cbe-01",
                    lines=[(s1.sku_id, 1), (s2.sku_id, 1)],
                )
            assert exc.value.code == "OUT_OF_STOCK"
            await db.rollback()

        async with factory() as db:
            s1_check = await db.scalar(select(StockLevel).where(StockLevel.id == s1.id))
            assert s1_check is not None
            assert s1_check.reserved == 0

            # Full lifecycle: reserve -> picked -> packed -> complete_sale -> restock_return
            await reserve_stock(
                db, order_code="HM-LIFE-1", warehouse_code="wh-cbe-01", lines=[(s1.sku_id, 1)]
            )
            await move_reserved_to_picked(
                db,
                order_code="HM-LIFE-1",
                warehouse_code="wh-cbe-01",
                sku_id=s1.sku_id,
                qty=1,
                actor_id="WH-411",
            )
            await move_picked_to_packed(
                db,
                order_code="HM-LIFE-1",
                warehouse_code="wh-cbe-01",
                sku_id=s1.sku_id,
                qty=1,
                actor_id="WH-421",
            )
            await complete_sale(
                db,
                order_code="HM-LIFE-1",
                warehouse_code="wh-cbe-01",
                sku_id=s1.sku_id,
                qty=1,
                actor_id="DL-501",
            )
            await restock_return(
                db,
                return_code="RET-LIFE-1",
                warehouse_code="wh-cbe-01",
                sku_id=s1.sku_id,
                qty=1,
                actor_id="WH-431",
            )
            await db.commit()
    finally:
        async with factory() as db:
            await db.execute(
                delete(StockReservation).where(
                    StockReservation.order_code.in_(["HM-RACE-1", "HM-RACE-2", "HM-LIFE-1"])
                )
            )
            await db.execute(
                update(StockLevel)
                .where(StockLevel.id == s1.id)
                .values(
                    on_hand=orig1[0],
                    reserved=orig1[1],
                    picked=orig1[2],
                    packed=orig1[3],
                    damaged=orig1[4],
                )
            )
            await db.execute(
                update(StockLevel)
                .where(StockLevel.id == s2.id)
                .values(
                    on_hand=orig2[0],
                    reserved=orig2[1],
                    picked=orig2[2],
                    packed=orig2[3],
                    damaged=orig2[4],
                )
            )
            await db.commit()
        await close_connections()
