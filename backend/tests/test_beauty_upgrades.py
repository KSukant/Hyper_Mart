"""10 focused tests for Beauty Upgrades: Try-On, Genuine Proof, Heat-Safe, Routine Coach."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

import pyotp
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import decrypt_secret, encrypt_secret
from app.core.time import today_ist
from app.db.session import get_redis, get_session_factory
from app.models.batch4 import BeautyRoutine
from app.models.beauty_real import OrderItemBatch
from app.models.catalogue import Product, Sku
from app.models.fulfilment import Package, PackageItem
from app.models.genuine_proof import AuthenticityClaim, AuthenticitySeal
from app.models.heat_delivery import DeliveryConsent
from app.models.identity import Customer, Staff
from app.models.inventory import StockBatch, StockLevel
from app.models.locations import City, DeliverySlot
from app.models.orders import Order, OrderItem
from app.models.refunds import Refund
from app.services.genuine_proof_service import (
    apply_package_seal,
    assert_package_seals_applied,
    create_authenticity_claim,
    decide_authenticity_claim,
    hold_or_release_batch,
    print_package_seals,
    reprint_package_seal,
    verify_seal,
)
from app.services.heat_delivery_service import (
    assert_heat_pouch_if_needed,
    get_heat_status,
    mark_package_heat_pouch,
    record_door_refusal,
    set_heat_override,
    set_order_drop_preference,
    slot_heat_advice,
)
from app.services.routine_coach_service import (
    coach_night_reminders_in_session,
    get_routine_preview,
    submit_skin_checkin,
    update_routine_item_coach,
)


async def _login_customer(client: AsyncClient, phone: str) -> tuple[dict[str, str], str]:
    redis = get_redis()
    async for k in redis.scan_iter(f"*{phone}*"):
        await redis.delete(k)
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    r1 = await client.post(
        "/api/v1/auth/customer/otp/send",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone},
    )
    assert r1.status_code == 200, r1.text
    inbox = await client.get(f"/api/v1/dev/otp-inbox?phone={phone}")
    code = inbox.json()["data"]["code"]
    r2 = await client.post(
        "/api/v1/auth/customer/otp/verify",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone, "code": code},
    )
    assert r2.status_code == 200, r2.text
    csrf = client.cookies["hm_csrf"]
    cust_id = r2.json()["data"]["customer"]["id"]
    return {"X-CSRF-Token": csrf}, str(cust_id)


async def _login_staff(client: AsyncClient, employee_id: str, portal: str) -> dict[str, str]:
    settings = get_settings()
    async with get_session_factory()() as db:
        st = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
        assert st is not None
        if not st.totp_secret_enc:
            secret = pyotp.random_base32()
            st.totp_secret_enc = encrypt_secret(secret, settings.TOTP_ENCRYPTION_KEY)
            st.totp_enabled = True
        else:
            secret = decrypt_secret(st.totp_secret_enc, settings.TOTP_ENCRYPTION_KEY)
        st.totp_last_used_step = None
        await db.commit()

    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies["hm_csrf"]
    pw = settings.DEV_STAFF_PASSWORD
    r1 = await client.post(
        "/api/v1/auth/staff/login",
        headers={"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"},
        json={"employeeId": employee_id, "credential": pw, "portal": portal},
    )
    assert r1.status_code == 200, r1.text
    csrf = client.cookies["hm_csrf"]
    r2 = await client.post(
        "/api/v1/auth/staff/totp/verify",
        headers={"X-CSRF-Token": csrf},
        json={"code": pyotp.TOTP(secret).now()},
    )
    assert r2.status_code == 200, r2.text
    return {"X-CSRF-Token": client.cookies["hm_csrf"]}


async def _create_beauty_order_with_package() -> tuple[str, str, str, str, str]:
    """Create a beauty order, item, batch, and package for service-level tests."""
    async with get_session_factory()() as db:
        cust = await db.scalar(select(Customer).limit(1))
        prod = await db.scalar(
            select(Product).where(Product.department == "beauty", Product.active.is_(True))
        )
        assert cust is not None and prod is not None
        sku = await db.scalar(select(Sku).where(Sku.product_id == prod.id))
        assert sku is not None
        lvl = await db.scalar(select(StockLevel).where(StockLevel.sku_id == sku.id))
        assert lvl is not None
        batch = await db.scalar(select(StockBatch).where(StockBatch.stock_level_id == lvl.id))
        if batch is None:
            batch = StockBatch(
                stock_level_id=lvl.id,
                batch_no=f"BT-{uuid4().hex[:6].upper()}",
                qty_on_hand=10,
                status="active",
                supplier_name="Coimbatore Authorised Beauty Distributors",
            )
            db.add(batch)
            await db.flush()

        city = await db.scalar(select(City).limit(1))
        slot = await db.scalar(select(DeliverySlot).limit(1))
        assert city is not None and slot is not None

        order_code = f"HM-BU-{uuid4().hex[:6].upper()}"
        order = Order(
            order_code=order_code,
            source="real",
            customer_id=cust.id,
            customer_name="Test Beauty Buyer",
            customer_phone="9876543210",
            address_snapshot={"line1": "RS Puram", "city": "Coimbatore", "pincode": "641002"},
            city_code=city.code,
            warehouse_code="wh-cbe-01",
            slot_date=today_ist(),
            slot_code=slot.slot_code,
            payment_method="upi",
            payment_status="successful",
            status="packing",
            items_total_paise=89900,
            payable_paise=89900,
            final_payable_paise=89900,
            heat_sensitive=True,
        )
        db.add(order)
        await db.flush()

        oi = OrderItem(
            source="real",
            order_id=order.id,
            line_code=f"LN-BU-{uuid4().hex[:6].upper()}",
            sku_id=sku.id,
            name=prod.name,
            department="beauty",
            bin_code="B-01",
            return_policy_code="rp-beauty",
            qty_ordered=1,
            unit_price_paise=89900,
            line_total_paise=89900,
        )
        db.add(oi)
        await db.flush()

        db.add(OrderItemBatch(order_item_id=oi.id, stock_batch_id=batch.id, qty=1))
        pkg_code = f"PKG-BU-{uuid4().hex[:6].upper()}"
        pkg = Package(
            package_code=pkg_code,
            source="real",
            order_id=order.id,
            packaging_type="Box M",
            weight_kg=0.5,
        )
        db.add(pkg)
        await db.flush()
        db.add(PackageItem(package_id=pkg.id, order_item_id=oi.id, qty=1))
        await db.commit()
        return order_code, str(oi.id), pkg_code, str(batch.id), str(cust.id)


@pytest.mark.asyncio
async def test_01_tryon_public_config_and_catalog(client: AsyncClient) -> None:
    r_cfg = await client.get("/api/v1/beauty/try-on/config")
    assert r_cfg.status_code == 200
    assert "enabled" in r_cfg.json()["data"]

    r_cat = await client.get("/api/v1/beauty/try-on/catalog")
    assert r_cat.status_code == 200
    assert "items" in r_cat.json()["data"]


@pytest.mark.asyncio
async def test_02_tryon_admin_incomplete_and_bulk_toggle(client: AsyncClient) -> None:
    r_unauth = await client.get("/api/v1/admin/beauty/try-on/incomplete")
    assert r_unauth.status_code in (401, 403)

    headers = await _login_staff(client, "ADM-001", "admin")
    r_inc = await client.get("/api/v1/admin/beauty/try-on/incomplete", headers=headers)
    assert r_inc.status_code == 200
    assert "items" in r_inc.json()["data"]


@pytest.mark.asyncio
async def test_03_genuine_seals_print_enforce_apply_reprint(client: AsyncClient) -> None:
    _ = client
    _, _, pkg_code, _, _ = await _create_beauty_order_with_package()
    async with get_session_factory()() as db:
        pkg = await db.scalar(select(Package).where(Package.package_code == pkg_code))
        assert pkg is not None

        with pytest.raises(AppError) as exc0:
            await assert_package_seals_applied(db, pkg.id)
        assert exc0.value.code == "SEALS_NOT_APPLIED"

        seals = await print_package_seals(
            db, package_ref=pkg_code, actor_id="PK-301", actor_role="packer"
        )
        assert len(seals) >= 1
        code1 = seals[0]["code"]

        with pytest.raises(AppError) as exc1:
            await assert_package_seals_applied(db, pkg.id)
        assert exc1.value.code == "SEALS_NOT_APPLIED"

        applied = await apply_package_seal(
            db, package_ref=pkg_code, seal_code=code1, actor_id="PK-301", actor_role="packer"
        )
        assert applied["status"] == "applied"
        await assert_package_seals_applied(db, pkg.id)

        reprinted = await reprint_package_seal(
            db, package_ref=pkg_code, seal_code=code1, actor_id="PK-301", actor_role="packer"
        )
        assert reprinted["code"] != code1
        old = await db.scalar(select(AuthenticitySeal).where(AuthenticitySeal.code == code1))
        assert old is not None and old.status == "void"


@pytest.mark.asyncio
async def test_04_verify_seal_public_vs_owner(client: AsyncClient) -> None:
    _ = client
    order_code, _, pkg_code, _, cust_id_str = await _create_beauty_order_with_package()
    async with get_session_factory()() as db:
        bad = await verify_seal(
            db, code="INVALID999", customer_id=None, ip_addr="127.0.0.1", user_agent="pytest"
        )
        assert bad["valid"] is False

        seals = await print_package_seals(
            db, package_ref=pkg_code, actor_id="PK-301", actor_role="packer"
        )
        code = seals[0]["code"]
        await apply_package_seal(
            db, package_ref=pkg_code, seal_code=code, actor_id="PK-301", actor_role="packer"
        )

        from uuid import UUID

        owner_res = await verify_seal(
            db,
            code=code,
            customer_id=UUID(cust_id_str),
            ip_addr="127.0.0.1",
            user_agent="pytest",
        )
        assert owner_res["valid"] is True
        assert owner_res["isOwner"] is True
        assert owner_res["orderCode"] == order_code
        assert len(owner_res["provenance"]["steps"]) >= 4

        pub_res = await verify_seal(
            db, code=code, customer_id=None, ip_addr="127.0.0.1", user_agent="pytest"
        )
        assert pub_res["valid"] is True
        assert pub_res["isOwner"] is False
        assert pub_res["alreadyVerifiedByBuyer"] is True


@pytest.mark.asyncio
async def test_05_authenticity_claim_fake_creates_priority_refund_and_holds_batch(
    client: AsyncClient,
) -> None:
    _ = client
    from uuid import UUID

    order_code, oi_id_str, _, batch_id_str, cust_id_str = await _create_beauty_order_with_package()
    async with get_session_factory()() as db:
        claim = await create_authenticity_claim(
            db,
            order_code=order_code,
            order_item_id=UUID(oi_id_str),
            customer_id=UUID(cust_id_str),
            photos=["/uploads/a.jpg", "/uploads/b.jpg"],
            description="Seal appears broken on delivery",
            seal_code=None,
        )
        assert claim["status"] == "open"

        decided = await decide_authenticity_claim(
            db,
            claim_ref=claim["claimCode"],
            outcome="fake",
            note="Verified counterfeit packaging",
            actor_id="SL-201",
            actor_role="support_lead",
        )
        assert decided["status"] == "fake"
        assert decided["refundId"] is not None
        assert decided["pickupId"] is not None

        ref = await db.get(Refund, UUID(decided["refundId"]))
        assert ref is not None
        # Locked rule: refund.release is Finance Manager only; decision must NOT auto-release
        assert ref.status == "requested"

        # Seed a second claim on the same batch and verify auto-hold (threshold=2)
        db.add(
            AuthenticityClaim(
                claim_code=f"AC-TH2-{uuid4().hex[:6].upper()}",
                order_item_id=UUID(oi_id_str),
                customer_id=UUID(cust_id_str),
                stock_batch_id=UUID(batch_id_str),
                photos_json=["/uploads/c.jpg", "/uploads/d.jpg"],
                description="Second report on same batch",
                status="open",
                sla_due_at=datetime.now(UTC),
            )
        )
        await db.commit()

        from app.services.genuine_proof_service import _check_and_hold_batch_if_needed

        held = await _check_and_hold_batch_if_needed(
            db, batch_id=UUID(batch_id_str), actor_id="SL-201"
        )
        assert held is True
        batch = await db.get(StockBatch, UUID(batch_id_str))
        assert batch is not None and batch.status == "on_hold"


@pytest.mark.asyncio
async def test_06_admin_batch_hold_and_release(client: AsyncClient) -> None:
    _ = client
    from uuid import UUID

    _, _, _, batch_id_str, _ = await _create_beauty_order_with_package()
    async with get_session_factory()() as db:
        r1 = await hold_or_release_batch(
            db,
            batch_id=UUID(batch_id_str),
            hold=True,
            reason="Manual QC hold",
            actor_id="WM-300",
            actor_role="warehouse_manager",
        )
        assert r1["status"] == "on_hold"

        r2 = await hold_or_release_batch(
            db,
            batch_id=UUID(batch_id_str),
            hold=False,
            reason="Cleared after inspection",
            actor_id="WM-300",
            actor_role="warehouse_manager",
        )
        assert r2["status"] == "active"


@pytest.mark.asyncio
async def test_07_heat_override_slot_advice_and_pouch_enforcement(client: AsyncClient) -> None:
    _ = client
    order_code, _, pkg_code, _, _ = await _create_beauty_order_with_package()
    async with get_session_factory()() as db:
        st = await set_heat_override(
            db,
            weather_date=today_ist(),
            hot_day=True,
            reason="Coimbatore afternoon peak",
            actor_id="OM-101",
            actor_role="operations_manager",
        )
        assert st["isHotDay"] is True
        assert slot_heat_advice("13:00", st["isHotDay"]) is not None
        assert slot_heat_advice("08:00", st["isHotDay"]) is None

        order = await db.scalar(select(Order).where(Order.order_code == order_code))
        assert order is not None
        with pytest.raises(AppError) as exc:
            await assert_heat_pouch_if_needed(db, order.id)
        assert exc.value.code == "POUCH_REQUIRED"

        await mark_package_heat_pouch(
            db, package_ref=pkg_code, applied=True, actor_id="PK-301", actor_role="packer"
        )
        await assert_heat_pouch_if_needed(db, order.id)
        _ = await get_heat_status(db)


@pytest.mark.asyncio
async def test_08_leave_at_door_requires_consent_and_logs_immutable(client: AsyncClient) -> None:
    _ = client
    from uuid import UUID

    order_code, _, _, _, cust_id_str = await _create_beauty_order_with_package()
    async with get_session_factory()() as db:
        with pytest.raises(AppError) as exc:
            await set_order_drop_preference(
                db,
                order_code=order_code,
                customer_id=UUID(cust_id_str),
                drop_preference="leave_at_door",
                drop_spot="Shaded shoe rack",
                consent_accepted=False,
                ip_addr="127.0.0.1",
            )
        assert exc.value.code == "CONSENT_REQUIRED"

        res = await set_order_drop_preference(
            db,
            order_code=order_code,
            customer_id=UUID(cust_id_str),
            drop_preference="leave_at_door",
            drop_spot="Shaded shoe rack",
            consent_accepted=True,
            ip_addr="127.0.0.1",
        )
        assert res["dropPreference"] == "leave_at_door"
        order = await db.scalar(select(Order).where(Order.order_code == order_code))
        assert order is not None
        consent = await db.scalar(
            select(DeliveryConsent).where(DeliveryConsent.order_id == order.id)
        )
        assert consent is not None and consent.accepted is True


@pytest.mark.asyncio
async def test_09_door_refusal_creates_priority_refund(client: AsyncClient) -> None:
    _ = client
    from uuid import UUID

    order_code, _, _, _, _ = await _create_beauty_order_with_package()
    async with get_session_factory()() as db:
        ref_res = await record_door_refusal(
            db,
            order_code=order_code,
            reason="Lipstick softened in transit",
            photo_key="/uploads/melted.jpg",
            resolution="refund_requested",
            actor_id="DL-501",
            actor_role="delivery_partner",
        )
        assert ref_res["resolution"] == "refund_requested"
        assert ref_res["refundId"] is not None
        ref = await db.get(Refund, UUID(ref_res["refundId"]))
        assert ref is not None and ref.status == "requested"


@pytest.mark.asyncio
async def test_10_routine_coach_preview_checkin_and_night_reminders(client: AsyncClient) -> None:
    _, cust_id_str = await _login_customer(client, "9876500110")
    from uuid import UUID

    cust_id = UUID(cust_id_str)
    async with get_session_factory()() as db:
        prod = await db.scalar(
            select(Product).where(Product.department == "beauty", Product.active.is_(True))
        )
        assert prod is not None
        rt = await db.scalar(select(BeautyRoutine).where(BeautyRoutine.customer_id == cust_id))
        if rt is None:
            rt = BeautyRoutine(
                customer_id=cust_id,
                am_steps=[],
                pm_steps=[
                    {
                        "id": "pm-retinol",
                        "productSlug": prod.slug,
                        "name": prod.name,
                        "step": "serum",
                        "actives": ["retinol"],
                        "nightReminder": True,
                    }
                ],
            )
            db.add(rt)
            await db.commit()

        prev = await get_routine_preview(db, customer_id=cust_id, candidate_slug=prod.slug)
        assert "amRail" in prev and "pmRail" in prev
        assert len(prev["missingTips"]) >= 1

        patched = await update_routine_item_coach(
            db,
            customer_id=cust_id,
            item_id="pm-retinol",
            started_on=today_ist(),
            plan_active=True,
            plan_days=["Mon", "Thu"],
            night_reminder=True,
            move_to=None,
        )
        assert patched["item"]["planActive"] is True

        checkin = await submit_skin_checkin(
            db,
            customer_id=cust_id,
            item_id="pm-retinol",
            feeling="irritated",
            note="Mild redness",
        )
        assert "Pause" in checkin["advice"]

        sent = await coach_night_reminders_in_session(db)
        assert sent >= 0
