"""Tests for the final cleanup steps (payment guard, production storage, Round 2 limits, real
buttons, admin users). Kept deliberately small: one test per area, several checks inside each."""

from __future__ import annotations

import httpx
import pytest
from cryptography.fernet import Fernet
from httpx import AsyncClient
from pydantic import ValidationError

from app.core.config import Settings
from app.services.storage_service import S3Storage

_FERNET_KEY = Fernet.generate_key().decode("ascii")


def _production_settings(**overrides: object) -> Settings:
    """A complete, valid production configuration. Tests change one thing at a time."""
    values: dict[str, object] = {
        "APP_ENV": "production",
        "DATABASE_URL": "postgresql+asyncpg://hm_prod:StrongProdPass#99@127.0.0.1:5433/hypermart_test",
        "MIGRATION_DATABASE_URL": (
            "postgresql+asyncpg://hm_mig:StrongMigPass#99@127.0.0.1:5433/hypermart_test"
        ),
        "REDIS_URL": "redis://127.0.0.1:6379/0",
        "SESSION_SECRET": "x" * 64,
        "OTP_HMAC_SECRET": "y" * 40,
        "TOTP_ENCRYPTION_KEY": _FERNET_KEY,
        "OTP_DELIVERY_MODE": "msg91",
        "CORS_ALLOWED_ORIGINS": ["https://hypermart.in"],
        "ENABLE_SAMPLE_ENDPOINTS": False,
        "PAYMENT_MODE": "razorpay",
        "RAZORPAY_KEY_ID": "rzp_live_dummy_id",
        "RAZORPAY_KEY_SECRET": "dummy_key_secret_for_prod_test",
        "RAZORPAY_WEBHOOK_SECRET": "dummy_wh_secret_for_prod_test",
        "EMAIL_DELIVERY_MODE": "resend",
        "RESEND_API_KEY": "re_test_dummy_key",
        "STORAGE_BACKEND": "s3",
        "S3_BUCKET": "hm-prod",
        "S3_ACCESS_KEY_ID": "dummy_access_key",
        "S3_SECRET_ACCESS_KEY": "dummy_secret_key",
        "S3_PUBLIC_BASE_URL": "https://cdn.example.test",
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)  # type: ignore[call-arg,arg-type]


# --- Step 5: payment guard ---------------------------------------------------------------


def test_production_accepts_only_live_razorpay_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DEV_STAFF_PASSWORD", raising=False)
    monkeypatch.delenv("DEV_STAFF_PIN", raising=False)

    # A live key starts the app.
    assert _production_settings().APP_ENV == "production"

    # A test key (or anything that is not a live key) is refused in production.
    for bad_key in ("rzp_test_dummy_id", "dummy_id"):
        with pytest.raises(ValidationError, match="live key"):
            _production_settings(RAZORPAY_KEY_ID=bad_key)

    # Staging and development keep using test keys.
    for env in ("staging", "development"):
        settings = _production_settings(APP_ENV=env, RAZORPAY_KEY_ID="rzp_test_dummy_id")
        assert env == settings.APP_ENV


# --- Step 6: production file storage -------------------------------------------------------

_MINIO = "http://127.0.0.1:19000"


def test_s3_storage_round_trip_and_production_requires_s3(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("DEV_STAFF_PASSWORD", raising=False)
    monkeypatch.delenv("DEV_STAFF_PIN", raising=False)

    # Production refuses local storage, and s3 mode needs its settings.
    with pytest.raises(ValidationError, match="STORAGE_BACKEND must be s3"):
        _production_settings(STORAGE_BACKEND="local")
    with pytest.raises(ValidationError, match="S3_BUCKET"):
        _production_settings(S3_BUCKET=None)

    # Round trip against a local MinIO container (127.0.0.1 only; skipped when it is not running).
    try:
        httpx.get(f"{_MINIO}/minio/health/live", timeout=2).raise_for_status()
    except httpx.HTTPError:
        pytest.skip("local MinIO test container is not running")
    settings = _production_settings(
        S3_BUCKET="hm-test",
        S3_ENDPOINT_URL=_MINIO,
        S3_REGION="us-east-1",
        S3_ACCESS_KEY_ID="hmtestuser",
        S3_SECRET_ACCESS_KEY="hmtestpass123",
        S3_PUBLIC_BASE_URL="https://cdn.example.test",
    )
    storage = S3Storage(settings)
    storage.save_bytes("pod/a.webp", b"private-bytes", "image/webp")
    storage.save_bytes("product/a.webp", b"public-bytes", "image/webp")
    assert storage.read_bytes("pod/a.webp") == b"private-bytes"
    assert storage.read_bytes("pod/missing.webp") is None

    # Product media gets the CDN address; private files get a signed link that really works.
    assert storage.public_url("product/a.webp") == "https://cdn.example.test/product/a.webp"
    signed = storage.signed_url("pod/a.webp")
    assert "X-Amz-Signature" in signed
    assert httpx.get(signed).content == b"private-bytes"
    assert httpx.get(f"{_MINIO}/hm-test/pod/a.webp").status_code == 403  # bucket is not public

    storage.delete("pod/a.webp")
    storage.delete("product/a.webp")
    assert storage.read_bytes("pod/a.webp") is None


# --- Step 7: size exchange at a different price -------------------------------------------


@pytest.mark.asyncio
async def test_size_exchange_dearer_size_is_paid_online_and_returned_on_cancel(
    client: AsyncClient,
) -> None:
    from sqlalchemy import func, select, update

    from app.db.session import get_session_factory
    from app.models.catalogue import Price, Sku
    from app.models.returns import Return
    from app.models.wallet import WalletLedger
    from tests.test_round2_solutions import (
        _deliver,
        _fashion_pair,
        _paid_order,
        _request_return,
    )

    sku_a, sku_b = await _fashion_pair()
    async with get_session_factory()() as db:
        b_id = await db.scalar(select(Sku.id).where(Sku.sku_code == sku_b))
        await db.execute(
            update(Price)
            .where(Price.sku_id == b_id)
            .values(price_paise=Price.price_paise + 5000, mrp_paise=Price.mrp_paise + 5000)
        )
        await db.commit()
    try:
        code, h = await _paid_order(client, "+919876600077", sku_code=sku_a)
        await _deliver(code)
        res = await _request_return(
            client, h, code, "ex-diff", resolution="size_exchange", exchangeSkuId=sku_b,
            refundMethod=None,
        )  # fmt: skip
        assert res.status_code == 201, res.text
        data = res.json()["data"]
        assert data["needsPayment"] is True and data["payment"]["amountPaise"] == 5000
        rid = data["returnId"]

        ver = await client.post(
            f"/api/v1/me/returns/{rid}/exchange-payment/verify",
            headers=h,
            json={
                "gatewayOrderId": data["payment"]["razorpayOrderId"],
                "gatewayPaymentId": "pay_mock_1",
                "signature": "",
            },
        )
        assert ver.status_code == 200, ver.text
        assert ver.json()["data"]["exchangeDiffState"] == "paid"

        # Cancelling before pickup puts the paid extra back in the wallet.
        assert (await client.post(f"/api/v1/me/returns/{rid}/cancel", headers=h)).status_code == 200
        async with get_session_factory()() as db:
            ret = await db.scalar(select(Return).where(Return.return_code == rid))
            assert ret is not None and ret.exchange_diff_state == "returned_to_wallet"
            back = await db.scalar(
                select(func.sum(WalletLedger.delta_paise)).where(WalletLedger.reference_code == rid)
            )
            assert back == 5000
    finally:
        async with get_session_factory()() as db:
            await db.execute(
                update(Price)
                .where(Price.sku_id == b_id)
                .values(price_paise=Price.price_paise - 5000, mrp_paise=Price.mrp_paise - 5000)
            )
            await db.commit()


# --- Step 8: real waitlist and rent enquiry ------------------------------------------------


@pytest.mark.asyncio
async def test_waitlist_and_rent_enquiry_are_saved_and_waitlist_is_notified(
    client: AsyncClient,
) -> None:
    from sqlalchemy import func, select

    from app.db.session import get_session_factory
    from app.models.catalogue import Product, Sku
    from app.models.demand import RentEnquiry, StockWaitlist
    from app.services.demand_service import notify_back_in_stock
    from tests.test_round2_solutions import _fashion_pair, _paid_order

    sku_a, _ = await _fashion_pair()
    _, h = await _paid_order(client, "+919876600088", sku_code=sku_a)
    async with get_session_factory()() as db:
        slug = await db.scalar(
            select(Product.slug)
            .join(Sku, Sku.product_id == Product.id)
            .where(Sku.sku_code == sku_a)
        )
        sku_id = await db.scalar(select(Sku.id).where(Sku.sku_code == sku_a))
    assert slug is not None

    # Not signed in: refused, nothing saved.
    anon = await client.post("/api/v1/me/waitlist", json={"product": slug, "size": "M"})
    assert anon.status_code in (401, 403)

    res = await client.post("/api/v1/me/waitlist", headers=h, json={"product": slug, "size": "M"})
    assert res.status_code == 201, res.text
    again = await client.post("/api/v1/me/waitlist", headers=h, json={"product": slug, "size": "M"})
    assert again.status_code == 201  # same request twice is still one row

    rent = await client.post(
        "/api/v1/me/rent-enquiries",
        headers=h,
        json={"product": slug, "size": "M", "startDate": "2030-01-10", "returnDate": "2030-01-13"},
    )
    assert rent.status_code == 201, rent.text
    assert rent.json()["data"]["enquiryCode"].startswith("RE-")

    async with get_session_factory()() as db:
        n = await db.scalar(select(func.count()).select_from(StockWaitlist))
        assert n == 1
        assert await db.scalar(select(func.count()).select_from(RentEnquiry)) == 1
        assert await notify_back_in_stock(db, sku_id=sku_id) == 1
        w = await db.scalar(select(StockWaitlist))
        assert w is not None and w.status == "notified" and w.notified_at is not None
        await db.rollback()


# --- Step 8b: Admin Users locked rules -----------------------------------------------------


def test_finance_only_permissions_can_never_be_granted_to_another_role() -> None:
    from app.auth.permission_matrix import STAFF_ROLES, validate_override_rule, validate_role_grants
    from app.core.errors import AppError

    for perm in ("refund.release", "cod.settlement.approve"):
        for role in sorted(STAFF_ROLES - {"finance_manager"}):
            with pytest.raises(AppError) as by_role:
                validate_role_grants(role, {perm: "all"})
            assert by_role.value.code == "LOCKED_RULE"
            with pytest.raises(AppError) as by_override:
                validate_override_rule(role, perm, allow=True)
            assert by_override.value.code == "LOCKED_RULE"
        validate_override_rule("finance_manager", perm, allow=True)  # the one allowed role


@pytest.mark.asyncio
async def test_nobody_can_change_or_deactivate_themselves_and_invite_activates() -> None:
    from types import SimpleNamespace
    from typing import Any

    from sqlalchemy import select

    from app.core.errors import AppError
    from app.db.session import get_redis, get_session_factory
    from app.models.identity import Staff
    from app.services import staff_admin_service as svc
    from app.services.admin_tools_service import create_staff_member, update_staff_member

    redis = get_redis()
    async with get_session_factory()() as db:
        admin = await db.scalar(select(Staff).where(Staff.employee_id == "ADM-001"))
        assert admin is not None
        actor: Any = SimpleNamespace(employee_id=admin.employee_id, role_code=admin.role_code)
        with pytest.raises(AppError) as raised_role:
            await update_staff_member(
                db, redis, employee_id="ADM-001", role_code="picker",
                warehouse_code=None, active=None, actor=actor,
            )  # fmt: skip
        assert raised_role.value.code == "SELF_CHANGE_FORBIDDEN"
        with pytest.raises(AppError) as raised_off:
            await update_staff_member(
                db, redis, employee_id="ADM-001", role_code=None,
                warehouse_code=None, active=False, actor=actor,
            )  # fmt: skip
        assert raised_off.value.code == "LOCKED_RULE"

        # Invite without a typed password: the one-time link sets the secret, once.
        created = await create_staff_member(
            db, employee_id="TST-9001", name="Test Picker", role_code="picker", portal="warehouse",
            warehouse_code=None, initial_secret=None, actor=actor, redis=redis,
        )  # fmt: skip
        token = created["activationPath"].split("token=")[1]
        done = await svc.activate_staff(db, redis, token=token, new_secret="482915")
        assert done["activated"] is True
        with pytest.raises(AppError):
            await svc.activate_staff(db, redis, token=token, new_secret="482915")
        await update_staff_member(
            db, redis, employee_id="TST-9001", role_code=None,
            warehouse_code=None, active=False, actor=actor,
        )  # fmt: skip
