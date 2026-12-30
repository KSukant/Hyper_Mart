from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import assert_customer_owns
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.security import normalize_indian_phone
from app.models.catalogue import Offer, Price, Product, ProductImage, Sku
from app.models.identity import CustomerAddress
from app.models.inventory import StockLevel
from app.models.locations import Pincode, Warehouse
from app.models.shopping import Wishlist
from app.schemas.customer import AddressCreateRequest, AddressUpdateRequest
from app.services.pricing_engine import compute_sku_price


async def _annotate_pincode(db: AsyncSession, pincode: str) -> dict[str, Any]:
    pin = await db.scalar(select(Pincode).where(Pincode.pincode == pincode))
    if pin is None or not pin.serviceable:
        return {
            "serviceable": False,
            "codEligible": False,
            "cityCode": pin.city_code if pin else None,
            "warehouseCode": pin.warehouse_code if pin else None,
        }
    wh = (
        await db.scalar(select(Warehouse).where(Warehouse.code == pin.warehouse_code))
        if pin.warehouse_code
        else None
    )
    active_wh = bool(wh and wh.active)
    return {
        "serviceable": bool(pin.serviceable and active_wh),
        "codEligible": bool(pin.serviceable and active_wh and pin.cod_eligible),
        "cityCode": pin.city_code,
        "warehouseCode": pin.warehouse_code,
    }


def _addr_dict(addr: CustomerAddress, svc: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(addr.id),
        "addressCode": addr.address_code,
        "label": addr.label,
        "recipientName": addr.recipient_name,
        "phone": addr.phone_e164,
        "line1": addr.line1,
        "line2": addr.line2,
        "landmark": addr.landmark,
        "area": addr.area,
        "city": addr.city,
        "state": addr.state,
        "pincode": addr.pincode,
        "access": addr.access_json,
        "lat": addr.lat,
        "lng": addr.lng,
        "distanceKm": addr.distance_km,
        "distanceSource": addr.distance_source,
        "outsideArea": addr.outside_area,
        "isDefault": addr.is_default,
        **svc,
    }


async def list_addresses(db: AsyncSession, *, customer_id: UUID) -> list[dict[str, Any]]:
    rows = (
        await db.scalars(
            select(CustomerAddress)
            .where(CustomerAddress.customer_id == customer_id)
            .order_by(CustomerAddress.is_default.desc(), CustomerAddress.created_at.asc())
        )
    ).all()
    out: list[dict[str, Any]] = []
    for row in rows:
        svc = await _annotate_pincode(db, row.pincode)
        out.append(_addr_dict(row, svc))
    return out


async def create_address(
    db: AsyncSession, *, customer_id: UUID, body: AddressCreateRequest
) -> dict[str, Any]:
    phone_e164 = normalize_indian_phone(body.phone)
    existing = (
        await db.scalars(select(CustomerAddress).where(CustomerAddress.customer_id == customer_id))
    ).all()
    make_default = body.isDefault or len(existing) == 0

    if make_default and existing:
        await db.execute(
            update(CustomerAddress)
            .where(CustomerAddress.customer_id == customer_id)
            .values(is_default=False)
        )

    addr_code = await next_business_code(db, "ADDR")
    addr = CustomerAddress(
        customer_id=customer_id,
        address_code=addr_code,
        label=body.label,
        recipient_name=body.recipientName.strip(),
        phone_e164=phone_e164,
        line1=body.line1.strip(),
        line2=body.line2.strip() if body.line2 else None,
        landmark=body.landmark.strip() if body.landmark else None,
        area=body.area.strip(),
        city=body.city.strip(),
        state=body.state.strip(),
        pincode=body.pincode,
        access_json=body.access,
        lat=body.lat,
        lng=body.lng,
        is_default=make_default,
    )
    if addr.lat is not None and addr.lng is not None:
        from app.services.distance_service import compute_and_save_address_distance

        await compute_and_save_address_distance(db, addr)
    db.add(addr)
    await db.commit()
    await db.refresh(addr)
    svc = await _annotate_pincode(db, addr.pincode)
    return _addr_dict(addr, svc)


async def update_address(
    db: AsyncSession,
    *,
    customer_id: UUID,
    address_id: UUID,
    body: AddressUpdateRequest,
) -> dict[str, Any]:
    addr = await db.scalar(select(CustomerAddress).where(CustomerAddress.id == address_id))
    if addr is None:
        raise AppError(code="NOT_FOUND", message="Address not found", http_status=404)
    assert_customer_owns(customer_id, addr.customer_id)

    if body.label is not None:
        addr.label = body.label
    if body.recipientName is not None:
        addr.recipient_name = body.recipientName.strip()
    if body.phone is not None:
        addr.phone_e164 = normalize_indian_phone(body.phone)
    if body.line1 is not None:
        addr.line1 = body.line1.strip()
    if body.line2 is not None:
        addr.line2 = body.line2.strip()
    if body.landmark is not None:
        addr.landmark = body.landmark.strip()
    if body.area is not None:
        addr.area = body.area.strip()
    if body.city is not None:
        addr.city = body.city.strip()
    if body.state is not None:
        addr.state = body.state.strip()
    if body.pincode is not None:
        addr.pincode = body.pincode
    if body.access is not None:
        addr.access_json = body.access
    if body.lat is not None:
        addr.lat = body.lat
    if body.lng is not None:
        addr.lng = body.lng
    if body.lat is not None or body.lng is not None:
        from app.services.distance_service import compute_and_save_address_distance

        await compute_and_save_address_distance(db, addr)
    if body.isDefault is True:
        await db.execute(
            update(CustomerAddress)
            .where(CustomerAddress.customer_id == customer_id, CustomerAddress.id != addr.id)
            .values(is_default=False)
        )
        addr.is_default = True
    elif body.isDefault is False:
        addr.is_default = False

    await db.commit()
    await db.refresh(addr)
    svc = await _annotate_pincode(db, addr.pincode)
    return _addr_dict(addr, svc)


async def delete_address(
    db: AsyncSession, *, customer_id: UUID, address_id: UUID
) -> dict[str, Any]:
    addr = await db.scalar(select(CustomerAddress).where(CustomerAddress.id == address_id))
    if addr is None:
        raise AppError(code="NOT_FOUND", message="Address not found", http_status=404)
    assert_customer_owns(customer_id, addr.customer_id)
    was_default = addr.is_default
    await db.delete(addr)
    await db.flush()

    if was_default:
        next_addr = await db.scalar(
            select(CustomerAddress)
            .where(CustomerAddress.customer_id == customer_id)
            .order_by(CustomerAddress.created_at.asc())
            .limit(1)
        )
        if next_addr is not None:
            next_addr.is_default = True

    await db.commit()
    return {"deleted": True, "id": str(address_id)}


async def set_default_address(
    db: AsyncSession, *, customer_id: UUID, address_id: UUID
) -> dict[str, Any]:
    addr = await db.scalar(select(CustomerAddress).where(CustomerAddress.id == address_id))
    if addr is None:
        raise AppError(code="NOT_FOUND", message="Address not found", http_status=404)
    assert_customer_owns(customer_id, addr.customer_id)

    await db.execute(
        update(CustomerAddress)
        .where(CustomerAddress.customer_id == customer_id)
        .values(is_default=False)
    )
    addr.is_default = True
    await db.commit()
    await db.refresh(addr)
    svc = await _annotate_pincode(db, addr.pincode)
    return _addr_dict(addr, svc)


async def list_wishlist(
    db: AsyncSession,
    _redis: Redis | None,
    *,
    customer_id: UUID,
    is_member: bool = False,
    city_code: str = "cbe",
    warehouse_code: str = "wh-cbe-01",
) -> list[dict[str, Any]]:
    now = datetime.now(UTC)
    rows = (
        await db.execute(
            select(Wishlist, Product)
            .join(Product, Product.id == Wishlist.product_id)
            .where(Wishlist.customer_id == customer_id, Product.active.is_(True))
            .order_by(Wishlist.created_at.desc())
        )
    ).all()
    if not rows:
        return []

    out: list[dict[str, Any]] = []
    for _wl, prod in rows:
        img = await db.scalar(
            select(ProductImage)
            .where(ProductImage.product_id == prod.id)
            .order_by(ProductImage.sort_order)
            .limit(1)
        )
        sku = await db.scalar(
            select(Sku)
            .where(Sku.product_id == prod.id, Sku.active.is_(True))
            .order_by(Sku.sku_code)
            .limit(1)
        )
        if sku is None:
            continue
        pr = await db.scalar(
            select(Price).where(
                Price.sku_id == sku.id,
                Price.city_code == city_code,
                Price.effective_from <= now,
                (Price.effective_to.is_(None) | (Price.effective_to > now)),
            )
        )
        st = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == sku.id, StockLevel.warehouse_code == warehouse_code
            )
        )
        avail = max(0, st.on_hand - st.reserved - st.picked - st.packed - st.damaged) if st else 0
        offers = (
            await db.scalars(
                select(Offer).where(
                    Offer.product_code == prod.product_code,
                    Offer.active.is_(True),
                    Offer.starts_at <= now,
                    Offer.ends_at > now,
                )
            )
        ).all()
        price_res = (
            compute_sku_price(
                prod, sku, pr, list(offers), city_code=city_code, is_member=is_member, at=now
            )
            if pr
            else None
        )
        out.append(
            {
                "productCode": prod.product_code,
                "slug": prod.slug,
                "name": prod.name,
                "department": prod.department,
                "defaultSkuCode": sku.sku_code,
                "primaryImage": img.src if img else None,
                "inStock": avail > 0,
                "pricePaise": price_res.final_price_paise if price_res else 0,
                "mrpPaise": price_res.mrp_paise if price_res else 0,
            }
        )
    return out


async def add_to_wishlist(
    db: AsyncSession, *, customer_id: UUID, product_code: str
) -> dict[str, Any]:
    prod = await db.scalar(
        select(Product).where(Product.product_code == product_code, Product.active.is_(True))
    )
    if prod is None:
        raise AppError(code="NOT_FOUND", message="Product not found", http_status=404)

    await db.execute(
        pg_insert(Wishlist)
        .values(customer_id=customer_id, product_id=prod.id)
        .on_conflict_do_nothing(index_elements=["customer_id", "product_id"])
    )
    await db.commit()
    return {"added": True, "productCode": prod.product_code}


async def remove_from_wishlist(
    db: AsyncSession, *, customer_id: UUID, product_code: str
) -> dict[str, Any]:
    prod = await db.scalar(select(Product).where(Product.product_code == product_code))
    if prod is not None:
        await db.execute(
            delete(Wishlist).where(
                Wishlist.customer_id == customer_id, Wishlist.product_id == prod.id
            )
        )
        await db.commit()
    return {"removed": True, "productCode": product_code}
