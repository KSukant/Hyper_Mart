from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field, field_validator
from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import require_customer
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.security import normalize_indian_phone
from app.db.session import get_redis, get_session
from app.models.governance import AuditLog
from app.models.identity import Customer, CustomerAddress
from app.schemas.common import StrictRequestModel, ok_response
from app.schemas.customer import AddressCreateRequest, AddressUpdateRequest
from app.services.customer_auth import customer_profile_dict
from app.services.customer_service import (
    add_to_wishlist,
    create_address,
    delete_address,
    list_addresses,
    list_wishlist,
    remove_from_wishlist,
    set_default_address,
    update_address,
)
from app.services.serviceability import require_single_warehouse

router = APIRouter(prefix="/customer", tags=["customer"])

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class CustomerProfileUpdateRequest(StrictRequestModel):
    fullName: str = Field(..., min_length=2, max_length=160)
    email: str | None = Field(default=None, max_length=255)
    phone: str | None = Field(default=None, max_length=20)
    acceptTerms: bool = False

    @field_validator("fullName")
    @classmethod
    def _clean_name(cls, v: str) -> str:
        cleaned = " ".join(v.strip().split())
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters")
        return cleaned

    @field_validator("email")
    @classmethod
    def _clean_email(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip().lower()
        if not cleaned:
            return None
        if not _EMAIL_RE.match(cleaned):
            raise ValueError("Enter a valid email address")
        return cleaned

    @field_validator("phone")
    @classmethod
    def _clean_phone(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return None
        return normalize_indian_phone(cleaned)


@router.get("/profile")
async def get_my_profile(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    addr_count = int(
        (
            await db.scalar(
                select(func.count())
                .select_from(CustomerAddress)
                .where(CustomerAddress.customer_id == actor.customer.id)
            )
        )
        or 0
    )
    return ok_response(customer_profile_dict(actor.customer, addr_count))


@router.patch("/profile")
async def update_my_profile(
    body: CustomerProfileUpdateRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    cust = actor.customer
    if cust.terms_accepted_at is None and not body.acceptTerms:
        raise AppError(
            "TERMS_REQUIRED",
            "Please accept the Terms of Service and Privacy Policy.",
            http_status=422,
        )

    if body.email and body.email != (cust.email or "").lower():
        existing_email = await db.scalar(
            select(Customer).where(
                func.lower(Customer.email) == body.email,
                Customer.id != cust.id,
            )
        )
        if existing_email is not None:
            raise AppError(
                "CONFLICT",
                "This email address is already linked to another account.",
                http_status=409,
            )

    if body.phone and body.phone != cust.phone_e164:
        existing_phone = await db.scalar(
            select(Customer).where(
                Customer.phone_e164 == body.phone,
                Customer.id != cust.id,
            )
        )
        if existing_phone is not None:
            raise AppError(
                "CONFLICT",
                "This mobile number is already linked to another account.",
                http_status=409,
            )

    now = datetime.now(UTC)
    before = {
        "fullName": cust.full_name,
        "email": cust.email,
        "phone": cust.phone_e164 is not None,
        "profileCompleted": cust.profile_completed,
    }
    cust.full_name = body.fullName
    if body.email is not None and body.email != (cust.email or "").lower():
        cust.email = body.email
        cust.email_verified = False
    if body.phone is not None and body.phone != cust.phone_e164:
        cust.phone_e164 = body.phone
    cust.profile_completed = True
    if body.acceptTerms and cust.terms_accepted_at is None:
        cust.terms_accepted_version = "2026-12"
        cust.terms_accepted_at = now

    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=cust.customer_code,
            actor_role="customer",
            action="customer.profile.update",
            entity="customer",
            entity_code=cust.customer_code,
            before_state=json.dumps(before),
            after_state=json.dumps(
                {
                    "fullName": cust.full_name,
                    "email": cust.email,
                    "profileCompleted": cust.profile_completed,
                    "termsAcceptedVersion": cust.terms_accepted_version,
                }
            ),
        )
    )
    await db.commit()
    addr_count = int(
        (
            await db.scalar(
                select(func.count())
                .select_from(CustomerAddress)
                .where(CustomerAddress.customer_id == cust.id)
            )
        )
        or 0
    )
    return ok_response(customer_profile_dict(cust, addr_count))


@router.get("/addresses")
async def get_my_addresses(
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response({"addresses": await list_addresses(db, customer_id=actor.customer.id)})


@router.post("/addresses", status_code=201)
async def add_my_address(
    body: AddressCreateRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(await create_address(db, customer_id=actor.customer.id, body=body))


@router.patch("/addresses/{address_id}")
async def patch_my_address(
    address_id: UUID,
    body: AddressUpdateRequest,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await update_address(db, customer_id=actor.customer.id, address_id=address_id, body=body)
    )


@router.delete("/addresses/{address_id}")
async def delete_my_address(
    address_id: UUID,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await delete_address(db, customer_id=actor.customer.id, address_id=address_id)
    )


@router.post("/addresses/{address_id}/default")
async def make_default_address(
    address_id: UUID,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await set_default_address(db, customer_id=actor.customer.id, address_id=address_id)
    )


@router.get("/wishlist")
async def get_my_wishlist(
    city: str = Query(default="cbe"),
    warehouse: str = Query(default="wh-cbe-01"),
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
) -> dict[str, Any]:
    items = await list_wishlist(
        db,
        redis,
        customer_id=actor.customer.id,
        is_member=actor.customer.is_member,
        city_code=city,
        warehouse_code=require_single_warehouse(warehouse),
    )
    return ok_response({"items": items})


@router.post("/wishlist/{product_code}", status_code=201)
async def add_wishlist_item(
    product_code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await add_to_wishlist(db, customer_id=actor.customer.id, product_code=product_code)
    )


@router.delete("/wishlist/{product_code}")
async def remove_wishlist_item(
    product_code: str,
    actor: CustomerActor = require_customer(),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return ok_response(
        await remove_from_wishlist(db, customer_id=actor.customer.id, product_code=product_code)
    )
