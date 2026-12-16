from datetime import UTC, datetime, timedelta
from uuid import uuid4

from httpx import AsyncClient
from sqlalchemy import select, update

from app.auth.sessions import create_session, load_session, rotate_session
from app.core.config import get_settings
from app.db.session import get_redis, get_session_factory
from app.models.identity import Session


async def test_csrf_required_on_state_changing_requests(client: AsyncClient) -> None:
    res = await client.post("/api/v1/auth/logout", json={"scope": "all"})
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "CSRF_FAILED"

    csrf_res = await client.get("/api/v1/auth/csrf")
    assert csrf_res.status_code == 200
    assert "hm_csrf" in csrf_res.cookies

    bad_res = await client.post(
        "/api/v1/auth/logout",
        json={"scope": "all"},
        headers={"X-CSRF-Token": "wrong-token"},
    )
    assert bad_res.status_code == 403
    assert bad_res.json()["error"]["code"] == "CSRF_FAILED"

    ok_res = await client.post(
        "/api/v1/auth/logout",
        json={"scope": "all"},
        headers={"X-CSRF-Token": client.cookies["hm_csrf"]},
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["data"]["loggedOut"] is True


async def test_session_hashing_rotation_and_idle_expiry() -> None:
    settings = get_settings()
    factory = get_session_factory()
    redis = get_redis()
    subject_id = uuid4()

    async with factory() as db:
        raw_sid, active = await create_session(
            db,
            redis,
            subject_type="customer",
            subject_id=subject_id,
            role_code=None,
            tier=None,
            totp_verified=False,
            ip_address="127.0.0.1",
            user_agent="pytest",
            settings=settings,
        )
        await db.commit()

        row = await db.scalar(select(Session).where(Session.id == active.id))
        assert row is not None
        assert row.token_hash != raw_sid
        assert len(row.token_hash) == 64

        loaded = await load_session(db, redis, raw_sid, settings)
        assert loaded is not None
        assert loaded.id == active.id

        new_sid, rotated = await rotate_session(
            db,
            redis,
            active,
            totp_verified=True,
            ip_address="127.0.0.1",
            user_agent="pytest",
            settings=settings,
        )
        await db.commit()

        assert new_sid != raw_sid
        assert await load_session(db, redis, raw_sid, settings) is None
        assert await load_session(db, redis, new_sid, settings) is not None

        # Force idle expiry in DB + clear cache to verify rejection
        past = datetime.now(UTC) - timedelta(minutes=5)
        await db.execute(
            update(Session).where(Session.id == rotated.id).values(idle_expires_at=past)
        )
        await db.commit()
        await redis.delete(f"hm:sess:{rotated.token_hash}")
        assert await load_session(db, redis, new_sid, settings) is None
