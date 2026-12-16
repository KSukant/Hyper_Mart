from fastapi import APIRouter
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select

from app.auth.permission_matrix import PERMISSION_DEFS, ROLE_GRANTS, STAFF_ROLES
from app.auth.permissions import PermissionActor, require_permission
from app.auth.sessions import CUSTOMER_COOKIE_NAME, STAFF_COOKIE_NAME, create_session
from app.core.config import get_settings
from app.db.session import close_connections, get_redis, get_session_factory
from app.main import create_app
from app.models.identity import Customer, Session, Staff


async def test_full_permission_matrix_across_all_roles() -> None:
    """For every permission x every role, verify exact 200 vs 403/401 enforcement."""
    settings = get_settings()
    app = create_app()
    test_router = APIRouter(prefix="/_rbac_test")

    for pdef in PERMISSION_DEFS:
        perm_code = pdef.code

        async def _probe(
            actor: PermissionActor = require_permission(perm_code),
            _p: str = perm_code,
        ) -> dict[str, str]:
            return {"permission": _p, "scope": actor.scope}

        test_router.add_api_route(f"/{perm_code}", _probe, methods=["GET"])

    app.include_router(test_router, prefix="/api/v1")

    factory = get_session_factory()
    redis = get_redis()
    created_session_ids = []
    role_cookies: dict[str, str] = {}
    customer_cookie = ""

    try:
        async with factory() as db:
            for role_code in sorted(STAFF_ROLES):
                staff = await db.scalar(
                    select(Staff)
                    .where(Staff.role_code == role_code, Staff.active.is_(True))
                    .limit(1)
                )
                assert staff is not None, f"Missing active staff for role {role_code}"
                raw_sid, sess = await create_session(
                    db,
                    redis,
                    subject_type="staff",
                    subject_id=staff.id,
                    role_code=staff.role_code,
                    tier=1
                    if role_code in ("super_admin", "finance_manager", "finance_executive")
                    else 2,
                    totp_verified=True,
                    ip_address="127.0.0.1",
                    user_agent="pytest-matrix",
                    settings=settings,
                )
                role_cookies[role_code] = raw_sid
                created_session_ids.append(sess.id)

            cust = await db.scalar(select(Customer).limit(1))
            assert cust is not None
            cust_sid, cust_sess = await create_session(
                db,
                redis,
                subject_type="customer",
                subject_id=cust.id,
                role_code=None,
                tier=None,
                totp_verified=False,
                ip_address="127.0.0.1",
                user_agent="pytest-matrix",
                settings=settings,
            )
            customer_cookie = cust_sid
            created_session_ids.append(cust_sess.id)
            await db.commit()

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
            # 1. All 13 staff roles x 42 permissions = 546 checks
            for role_code, raw_sid in role_cookies.items():
                allowed_perms = ROLE_GRANTS[role_code]
                for pdef in PERMISSION_DEFS:
                    res = await ac.get(
                        f"/api/v1/_rbac_test/{pdef.code}",
                        cookies={STAFF_COOKIE_NAME: raw_sid},
                    )
                    if pdef.code in allowed_perms:
                        assert res.status_code == 200, (
                            f"Expected 200 for {role_code} on {pdef.code}, got {res.status_code}"
                        )
                    else:
                        assert res.status_code == 403, (
                            f"Expected 403 for {role_code} on {pdef.code}, got {res.status_code}"
                        )

            # 2. Customer gets 403 on all 42 staff permissions
            for pdef in PERMISSION_DEFS:
                res = await ac.get(
                    f"/api/v1/_rbac_test/{pdef.code}",
                    cookies={CUSTOMER_COOKIE_NAME: customer_cookie},
                )
                assert res.status_code == 403

            # 3. Anonymous gets 401 on all 42 staff permissions
            for pdef in PERMISSION_DEFS:
                res = await ac.get(f"/api/v1/_rbac_test/{pdef.code}")
                assert res.status_code == 401
    finally:
        async with factory() as db:
            if created_session_ids:
                await db.execute(delete(Session).where(Session.id.in_(created_session_ids)))
                await db.commit()
        async for k in redis.scan_iter("hm:rbac:eff:*"):
            await redis.delete(k)
        await close_connections()
