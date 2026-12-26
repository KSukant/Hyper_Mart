from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi import APIRouter
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select, update

from app.auth.permissions import (
    PermissionActor,
    apply_assigned_scope,
    apply_warehouse_scope,
    assert_all_routes_declared,
    assert_assigned_scope,
    assert_customer_owns,
    assert_warehouse_scope,
    find_undeclared_routes,
    require_permission,
)
from app.auth.sessions import STAFF_COOKIE_NAME, create_session
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.masking import mask_customer_summary
from app.db.session import close_connections, get_redis, get_session_factory
from app.main import create_app
from app.models.governance import AuditLog
from app.models.identity import (
    Customer,
    CustomerAddress,
    Permission,
    Role,
    RolePermission,
    Session,
    Staff,
)
from app.seed.load_master import verify_permissions_matrix
from app.services.staff_auth import deactivate_staff


async def _make_staff_session(
    employee_id: str, *, totp_verified: bool = True
) -> tuple[str, Staff, Session]:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()
    async with factory() as db:
        staff = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
        assert staff is not None
        tier = (
            1 if staff.role_code in ("super_admin", "finance_manager", "finance_executive") else 2
        )
        raw_sid, sess = await create_session(
            db,
            redis,
            subject_type="staff",
            subject_id=staff.id,
            role_code=staff.role_code,
            tier=tier,
            totp_verified=totp_verified,
            ip_address="127.0.0.1",
            user_agent="pytest-rbac",
            settings=settings,
        )
        await db.commit()
        row = await db.scalar(select(Session).where(Session.id == sess.id))
        assert row is not None
        return raw_sid, staff, row


async def test_scope_helpers_and_idor_404() -> None:
    factory = get_session_factory()
    async with factory() as db:
        wh_mgr = await db.scalar(select(Staff).where(Staff.employee_id == "WH-401"))
        picker_a = await db.scalar(select(Staff).where(Staff.employee_id == "WH-411"))
        picker_b = await db.scalar(select(Staff).where(Staff.employee_id == "WH-412"))
        adm = await db.scalar(select(Staff).where(Staff.employee_id == "ADM-001"))
        assert wh_mgr and picker_a and picker_b and adm

    dummy_sess = type("S", (), {})()  # lightweight placeholder for unit check
    wh_actor = PermissionActor(
        staff_id=wh_mgr.id,
        employee_id=wh_mgr.employee_id,
        role_code=wh_mgr.role_code,
        tier=2,
        warehouse_code="wh-cbe-01",
        scope="own_warehouse",
        permissions={"task.pick.assign": "own_warehouse"},
        staff=wh_mgr,
        session=dummy_sess,  # type: ignore[arg-type]
    )
    adm_actor = PermissionActor(
        staff_id=adm.id,
        employee_id=adm.employee_id,
        role_code=adm.role_code,
        tier=1,
        warehouse_code=None,
        scope="all",
        permissions={"staff.manage": "all"},
        staff=adm,
        session=dummy_sess,  # type: ignore[arg-type]
    )
    picker_actor = PermissionActor(
        staff_id=picker_a.id,
        employee_id=picker_a.employee_id,
        role_code=picker_a.role_code,
        tier=3,
        warehouse_code="wh-cbe-01",
        scope="assigned_only",
        permissions={"task.pick.complete": "assigned_only"},
        staff=picker_a,
        session=dummy_sess,  # type: ignore[arg-type]
    )

    assert_warehouse_scope(wh_actor, "wh-cbe-01")
    assert_warehouse_scope(adm_actor, "wh-chn-01")
    with pytest.raises(AppError) as exc_wh:
        assert_warehouse_scope(wh_actor, "wh-chn-01")
    assert exc_wh.value.http_status == 404

    assert_assigned_scope(picker_actor, picker_a.id)
    assert_assigned_scope(adm_actor, picker_b.id)
    with pytest.raises(AppError) as exc_asgn:
        assert_assigned_scope(picker_actor, picker_b.id)
    assert exc_asgn.value.http_status == 404

    cust_a, cust_b = uuid4(), uuid4()
    assert_customer_owns(cust_a, cust_a)
    with pytest.raises(AppError) as exc_cust:
        assert_customer_owns(cust_a, cust_b)
    assert exc_cust.value.http_status == 404

    # Query filters attach WHERE clauses for scoped actors, not for 'all'
    q_wh = str(apply_warehouse_scope(select(Staff), Staff.warehouse_code, wh_actor))
    assert "warehouse_code =" in q_wh
    q_adm = str(apply_warehouse_scope(select(Staff), Staff.warehouse_code, adm_actor))
    assert "warehouse_code =" not in q_adm
    q_asgn = str(apply_assigned_scope(select(Staff), Staff.id, picker_actor))
    assert "staff.id =" in q_asgn
    await close_connections()


async def test_locked_rules_overrides_cache_totp_and_masking(client: AsyncClient) -> None:
    factory = get_session_factory()
    redis = get_redis()
    adm_sid, adm, adm_sess = await _make_staff_session("ADM-001", totp_verified=True)
    adm_unverified_sid, _, adm_unv_sess = await _make_staff_session("ADM-001", totp_verified=False)
    ops_sid, ops, ops_sess = await _make_staff_session("OPS-301", totp_verified=True)
    sup_sid, sup, sup_sess = await _make_staff_session("SUP-101", totp_verified=True)
    created_sess_ids = [adm_sess.id, adm_unv_sess.id, ops_sess.id, sup_sess.id]

    try:
        await client.get("/api/v1/auth/csrf")
        csrf = client.cookies["hm_csrf"]

        # 1. Tier-1 without TOTP gets 403 TOTP_REQUIRED
        unv_res = await client.get(
            "/api/v1/admin/rbac/roles",
            cookies={STAFF_COOKIE_NAME: adm_unverified_sid},
        )
        assert unv_res.status_code == 403
        assert unv_res.json()["error"]["code"] == "TOTP_REQUIRED"

        # 2. Locked rules reject forbidden role grant changes with 409 LOCKED_RULE
        locked_cases = [
            ("finance_executive", [{"permission": "refund.release", "scope": "all"}]),
            ("delivery_partner", [{"permission": "cod.settlement.approve", "scope": "all"}]),
            ("support_agent", [{"permission": "stock.receive", "scope": "all"}]),
            ("super_admin", [{"permission": "rbac.manage", "scope": "all"}]),  # drops staff.manage
        ]
        for role_code, grants in locked_cases:
            res = await client.put(
                f"/api/v1/admin/rbac/roles/{role_code}/grants",
                json={"grants": grants, "reason": "attempt locked change"},
                cookies={STAFF_COOKIE_NAME: adm_sid},
                headers={"X-CSRF-Token": csrf},
            )
            assert res.status_code == 409, f"Expected 409 for {role_code}, got {res.text}"
            assert res.json()["error"]["code"] == "LOCKED_RULE"

        # Locked override rejected with 409 LOCKED_RULE
        ov_locked = await client.post(
            "/api/v1/admin/staff/FIN-202/permission-overrides",
            json={
                "permission": "refund.release",
                "allow": True,
                "scope": "all",
                "reason": "test locked override",
            },
            cookies={STAFF_COOKIE_NAME: adm_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert ov_locked.status_code == 409
        assert ov_locked.json()["error"]["code"] == "LOCKED_RULE"

        # 3. Valid override grant + immediate cache invalidation + delete
        eff_before = await client.get(
            "/api/v1/admin/staff/OPS-301/effective-permissions",
            cookies={STAFF_COOKIE_NAME: adm_sid},
        )
        assert "catalogue.edit" not in eff_before.json()["data"]["grants"]

        grant_ov = await client.post(
            "/api/v1/admin/staff/OPS-301/permission-overrides",
            json={
                "permission": "catalogue.edit",
                "allow": True,
                "scope": "all",
                "reason": "temporary ops coverage",
            },
            cookies={STAFF_COOKIE_NAME: adm_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert grant_ov.status_code == 200

        eff_after = await client.get(
            "/api/v1/admin/staff/OPS-301/effective-permissions",
            cookies={STAFF_COOKIE_NAME: adm_sid},
        )
        assert eff_after.json()["data"]["grants"]["catalogue.edit"] == "all"

        # Expired override does not apply
        past = (datetime.now(UTC) - timedelta(minutes=5)).isoformat()
        await client.post(
            "/api/v1/admin/staff/OPS-301/permission-overrides",
            json={
                "permission": "catalogue.edit",
                "allow": True,
                "scope": "all",
                "reason": "expired test",
                "expiresAt": past,
            },
            cookies={STAFF_COOKIE_NAME: adm_sid},
            headers={"X-CSRF-Token": csrf},
        )
        eff_expired = await client.get(
            "/api/v1/admin/staff/OPS-301/effective-permissions",
            cookies={STAFF_COOKIE_NAME: adm_sid},
        )
        assert "catalogue.edit" not in eff_expired.json()["data"]["grants"]

        del_ov = await client.delete(
            "/api/v1/admin/staff/OPS-301/permission-overrides/catalogue.edit?reason=cleanup",
            cookies={STAFF_COOKIE_NAME: adm_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert del_ov.status_code == 200

        # 4. Masking & Audited Reveal
        async with factory() as db:
            cust = await db.scalar(select(Customer).limit(1))
            assert cust is not None
            addr = await db.scalar(
                select(CustomerAddress).where(CustomerAddress.customer_id == cust.id).limit(1)
            )
            masked = mask_customer_summary(cust, addr)
            assert masked["masked"] is True
            assert "xxxxxx" in masked["phone"]

        # Without customer.view_contact -> 403
        no_perm_reveal = await client.post(
            f"/api/v1/support/customers/{cust.id}/reveal-contact",
            json={"reason": "need phone"},
            cookies={STAFF_COOKIE_NAME: ops_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert no_perm_reveal.status_code == 403

        # Support Lead reveals contact -> 200 + AuditLog row
        ok_reveal = await client.post(
            f"/api/v1/support/customers/{cust.id}/reveal-contact",
            json={"reason": "customer callback requested"},
            cookies={STAFF_COOKIE_NAME: sup_sid},
            headers={"X-CSRF-Token": csrf},
        )
        assert ok_reveal.status_code == 200
        assert ok_reveal.json()["data"]["masked"] is False
        assert ok_reveal.json()["data"]["phone"] == cust.phone_e164

        async with factory() as db:
            audit_row = await db.scalar(
                select(AuditLog)
                .where(
                    AuditLog.action == "customer.contact_revealed",
                    AuditLog.entity_code == cust.customer_code,
                )
                .order_by(AuditLog.created_at.desc())
                .limit(1)
            )
            assert audit_row is not None
            assert audit_row.reason == "customer callback requested"

        # 5. Deactivated staff loses access immediately (401)
        async with factory() as db:
            await deactivate_staff(db, redis, actor_staff=adm, target_employee_id="OPS-301")
        deact_me = await client.get("/api/v1/auth/me", cookies={STAFF_COOKIE_NAME: ops_sid})
        assert deact_me.status_code == 401
    finally:
        async with factory() as db:
            await db.execute(
                update(Staff).where(Staff.employee_id == "OPS-301").values(active=True)
            )
            await db.execute(delete(Session).where(Session.id.in_(created_sess_ids)))
            await db.commit()
        async for k in redis.scan_iter("hm:rbac:eff:*"):
            await redis.delete(k)
        await close_connections()


async def test_production_disables_samples_and_reset_even_for_super_admin(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from cryptography.fernet import Fernet

    adm_sid, _, adm_sess = await _make_staff_session("ADM-001", totp_verified=True)
    factory = get_session_factory()
    get_settings.cache_clear()
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv(
        "DATABASE_URL",
        "postgresql+asyncpg://hm_prod:StrongProdPass#99@127.0.0.1:5433/hypermart_test",
    )
    monkeypatch.setenv(
        "MIGRATION_DATABASE_URL",
        "postgresql+asyncpg://hm_mig:StrongMigPass#99@127.0.0.1:5433/hypermart_test",
    )
    monkeypatch.setenv("ENABLE_SAMPLE_ENDPOINTS", "false")
    monkeypatch.setenv("OTP_DELIVERY_MODE", "msg91")
    monkeypatch.setenv("PAYMENT_MODE", "razorpay")
    monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_live_dummy_id")
    monkeypatch.setenv("STORAGE_BACKEND", "s3")
    monkeypatch.setenv("S3_BUCKET", "hm-prod")
    monkeypatch.setenv("S3_ACCESS_KEY_ID", "dummy_access_key")
    monkeypatch.setenv("S3_SECRET_ACCESS_KEY", "dummy_secret_key")
    monkeypatch.setenv("S3_PUBLIC_BASE_URL", "https://cdn.example.test")
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "dummy_key_secret_for_prod_test")
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", "dummy_wh_secret_for_prod_test")
    monkeypatch.setenv("EMAIL_DELIVERY_MODE", "resend")
    monkeypatch.setenv("RESEND_API_KEY", "re_test_dummy_key")
    monkeypatch.setenv("OTP_HMAC_SECRET", "h" * 40)
    monkeypatch.setenv("TOTP_ENCRYPTION_KEY", Fernet.generate_key().decode("ascii"))
    try:
        app = create_app()
        r = APIRouter()

        @r.get("/_prod_samples")
        async def _samples(
            _: PermissionActor = require_permission("samples.manage"),
        ) -> dict[str, bool]:
            return {"ok": True}

        app.include_router(r, prefix="/api/v1")
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
            res = await ac.get("/api/v1/_prod_samples", cookies={STAFF_COOKIE_NAME: adm_sid})
            assert res.status_code == 403
    finally:
        get_settings.cache_clear()
        async with factory() as db:
            await db.execute(delete(Session).where(Session.id == adm_sess.id))
            await db.commit()
        await close_connections()


def test_deny_by_default_route_walker() -> None:
    app = create_app()
    assert find_undeclared_routes(app) == []
    assert_all_routes_declared(app)

    bad_router = APIRouter()

    @bad_router.get("/_undeclared")
    async def _bad() -> dict[str, bool]:
        return {"ok": True}

    app.include_router(bad_router, prefix="/api/v1")
    assert find_undeclared_routes(app) == ["GET /api/v1/_undeclared"]
    with pytest.raises(RuntimeError, match="Deny-by-default violation"):
        assert_all_routes_declared(app)


async def test_verify_permissions_command_detects_drift() -> None:
    factory = get_session_factory()
    async with factory() as db:
        ok, report = await verify_permissions_matrix(db)
        assert ok is True, report

        # Introduce drift: change one role_permission scope temporarily
        picker_role = await db.scalar(select(Role).where(Role.code == "picker"))
        pick_perm = await db.scalar(
            select(Permission).where(Permission.code == "task.pick.complete")
        )
        assert picker_role and pick_perm
        await db.execute(
            update(RolePermission)
            .where(
                RolePermission.role_id == picker_role.id,
                RolePermission.permission_id == pick_perm.id,
            )
            .values(scope="all")
        )
        ok_drift, drift_report = await verify_permissions_matrix(db)
        assert ok_drift is False
        assert drift_report["errors"]
        await db.rollback()
    await close_connections()
