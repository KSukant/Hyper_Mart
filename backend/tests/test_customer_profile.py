from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import get_settings
from app.db.session import get_redis, get_session_factory
from app.models.catalogue import Sku
from app.models.locations import DeliverySlot
from app.services.customer_auth import read_dev_otp_inbox


@pytest.mark.asyncio
async def test_new_customer_profile_incomplete_blocks_checkout_until_completed(
    client: AsyncClient,
) -> None:
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies.get("hm_csrf", "")
    headers = {"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"}

    phone = f"98{int(time.time() * 10) % 100000000:08d}"
    send_r = await client.post(
        "/api/v1/auth/customer/otp/send",
        headers=headers,
        json={"phone": phone},
    )
    assert send_r.status_code == 200, send_r.text

    inbox = await read_dev_otp_inbox(get_redis(), get_settings(), raw_phone=phone)
    ver_r = await client.post(
        "/api/v1/auth/customer/otp/verify",
        headers=headers,
        json={"phone": phone, "code": inbox["code"]},
    )
    assert ver_r.status_code == 200, ver_r.text
    assert ver_r.json()["data"]["customer"]["profileCompleted"] is False
    headers = {"X-CSRF-Token": client.cookies.get("hm_csrf", ""), "Origin": "http://localhost:3000"}

    # Add address & cart item, then verify checkout is blocked while profile is incomplete
    factory = get_session_factory()
    async with factory() as db:
        sku = await db.scalar(select(Sku).where(Sku.active.is_(True)).limit(1))
        slot = await db.scalar(
            select(DeliverySlot)
            .where(
                DeliverySlot.active.is_(True),
                DeliverySlot.slot_type == "standard",
                DeliverySlot.vehicle_type == "bike",
            )
            .limit(1)
        )
        assert sku is not None and slot is not None
        sku_code = sku.sku_code
        slot_code = slot.slot_code

    addr_r = await client.post(
        "/api/v1/customer/addresses",
        headers=headers,
        json={
            "label": "Home",
            "recipientName": "Temp User",
            "phone": phone,
            "line1": "10 Race Course Road",
            "area": "Race Course",
            "city": "Coimbatore",
            "pincode": "641004",
            "isDefault": True,
        },
    )
    assert addr_r.status_code == 201, addr_r.text
    addr_id = addr_r.json()["data"]["id"]

    cart_r = await client.post(
        "/api/v1/cart/items",
        headers=headers,
        json={"skuCode": sku_code, "qty": 2, "pincode": "641004"},
    )
    assert cart_r.status_code == 201, cart_r.text

    co_blocked = await client.post(
        "/api/v1/checkout",
        headers={**headers, "Idempotency-Key": "idem-prof-incomplete-1"},
        json={
            "addressId": addr_id,
            "slotDate": (datetime.now(timezone(timedelta(hours=5, minutes=30))) + timedelta(days=1))
            .date()
            .isoformat(),
            "slotCode": slot_code,
            "paymentMethod": "cod",
            "substitutionPref": "cancel_item",
        },
    )
    assert co_blocked.status_code == 400
    assert co_blocked.json()["error"]["code"] == "PROFILE_INCOMPLETE"

    # Terms required
    bad_prof = await client.patch(
        "/api/v1/customer/profile",
        headers=headers,
        json={"fullName": "Priya Nair", "email": "priya@example.com", "acceptTerms": False},
    )
    assert bad_prof.status_code == 422

    # Complete profile
    ok_prof = await client.patch(
        "/api/v1/customer/profile",
        headers=headers,
        json={"fullName": "Priya Nair", "email": "priya@example.com", "acceptTerms": True},
    )
    assert ok_prof.status_code == 200, ok_prof.text
    pdata = ok_prof.json()["data"]
    assert pdata["fullName"] == "Priya Nair"
    assert pdata["profileCompleted"] is True
    assert pdata["termsAcceptedVersion"] == "2026-12"
    assert pdata["termsAcceptedAt"] is not None

    # Now checkout succeeds
    co_ok = await client.post(
        "/api/v1/checkout",
        headers={**headers, "Idempotency-Key": "idem-prof-complete-1"},
        json={
            "addressId": addr_id,
            "slotDate": (datetime.now(timezone(timedelta(hours=5, minutes=30))) + timedelta(days=1))
            .date()
            .isoformat(),
            "slotCode": slot_code,
            "paymentMethod": "cod",
            "substitutionPref": "cancel_item",
        },
    )
    assert co_ok.status_code == 201, co_ok.text
    assert co_ok.json()["data"]["orderCode"].startswith("HM-")
