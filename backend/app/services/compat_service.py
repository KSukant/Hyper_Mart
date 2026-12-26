"""Round 2 Part 3: "Fits your phone" — device models, fit devices and the compatibility matrix.

Rules: a row for the SKU beats a row for the product; no row means *unknown* (never inferred).
"""

from __future__ import annotations

import csv
import io
import json
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.catalogue import Product, Sku
from app.models.compat import (
    DEVICE_TYPES,
    AccessoryCompatibility,
    CompatRequest,
    CustomerFitDevice,
    DeviceModel,
)
from app.models.governance import AuditLog
from app.models.identity import Customer
from app.services.notification_service import enqueue_event, notification_target_for_customer
from app.services.pricing_engine import get_effective_settings

DEFAULTS: dict[str, Any] = {
    "categories": [
        "phone_cover",
        "screen_guard",
        "charger",
        "cable",
        "earphones",
        "laptop_sleeve",
        "smartwatch_strap",
    ],
    "maxDevicesPerCustomer": 5,
}
STATUSES = ("compatible", "not_compatible")


async def compat_settings(db: AsyncSession, redis: Redis | None = None) -> dict[str, Any]:
    eff = await get_effective_settings(db, redis)
    return {**DEFAULTS, **(eff.get("compat") or {})}


def model_label(dm: DeviceModel) -> str:
    return f"{dm.model} {dm.variant}".strip()


def model_json(dm: DeviceModel) -> dict[str, Any]:
    return {
        "id": dm.device_code,
        "brand": dm.brand,
        "model": dm.model,
        "variant": dm.variant or None,
        "type": dm.type,
        "label": model_label(dm),
    }


async def _audit(
    db: AsyncSession, actor: PermissionActor, action: str, entity: str, code: str, after: Any
) -> None:
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD"),
            source="real",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action=action,
            entity=entity,
            entity_code=code,
            after_state=json.dumps(after, default=str),
        )
    )


async def _device_by_code(db: AsyncSession, code: str) -> DeviceModel:
    dm = await db.scalar(select(DeviceModel).where(DeviceModel.device_code == code))
    if dm is None:
        raise AppError("NOT_FOUND", "That device isn't in our list", http_status=404)
    return dm


# ── public search ───────────────────────────────────────────────────────────


async def search_models(
    db: AsyncSession, *, q: str | None, type_: str | None, limit: int = 20
) -> list[dict[str, Any]]:
    stmt = select(DeviceModel).where(DeviceModel.active.is_(True))
    if type_:
        stmt = stmt.where(DeviceModel.type == type_)
    for word in (q or "").lower().split()[:5]:
        like = f"%{word}%"
        stmt = stmt.where(
            or_(
                func.lower(DeviceModel.brand).like(like),
                func.lower(DeviceModel.model).like(like),
                func.lower(DeviceModel.variant).like(like),
                DeviceModel.id.in_(
                    select(DeviceModel.id).where(
                        func.lower(func.array_to_string(DeviceModel.aliases, " ")).like(like)
                    )
                ),
            )
        )
    rows = (
        await db.scalars(
            stmt.order_by(
                DeviceModel.brand, DeviceModel.release_year.desc().nulls_last(), DeviceModel.model
            ).limit(min(limit, 20))
        )
    ).all()
    return [model_json(r) for r in rows]


# ── my fit devices ──────────────────────────────────────────────────────────


def _fit_json(fd: CustomerFitDevice, dm: DeviceModel) -> dict[str, Any]:
    return {
        "id": str(fd.id),
        "device": model_json(dm),
        "nickname": fd.nickname,
        "isPrimary": fd.is_primary,
    }


async def list_fit_devices(db: AsyncSession, customer_id: UUID) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(CustomerFitDevice, DeviceModel)
            .join(DeviceModel, DeviceModel.id == CustomerFitDevice.device_model_id)
            .where(CustomerFitDevice.customer_id == customer_id)
            .order_by(CustomerFitDevice.is_primary.desc(), CustomerFitDevice.created_at)
        )
    ).all()
    return [_fit_json(f, d) for f, d in rows]


async def _owned_fit(db: AsyncSession, customer_id: UUID, fit_id: str) -> CustomerFitDevice:
    try:
        key = UUID(fit_id)
    except ValueError:
        raise AppError("NOT_FOUND", "Device not found", http_status=404) from None
    fd = await db.scalar(
        select(CustomerFitDevice)
        .where(CustomerFitDevice.id == key, CustomerFitDevice.customer_id == customer_id)
        .with_for_update()
    )
    if fd is None:
        raise AppError("NOT_FOUND", "Device not found", http_status=404)
    return fd


async def _make_primary(db: AsyncSession, customer_id: UUID, fd: CustomerFitDevice) -> None:
    await db.execute(
        CustomerFitDevice.__table__.update()  # type: ignore[attr-defined]
        .where(
            CustomerFitDevice.customer_id == customer_id,
            CustomerFitDevice.is_primary.is_(True),
            CustomerFitDevice.id != fd.id,
        )
        .values(is_primary=False)
    )
    fd.is_primary = True
    await db.flush()


async def add_fit_device(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer: Customer,
    device_code: str,
    nickname: str | None,
    is_primary: bool,
) -> dict[str, Any]:
    cfg = await compat_settings(db, redis)
    dm = await _device_by_code(db, device_code)
    await db.execute(select(Customer.id).where(Customer.id == customer.id).with_for_update())
    existing = (
        await db.scalars(
            select(CustomerFitDevice).where(CustomerFitDevice.customer_id == customer.id)
        )
    ).all()
    if any(e.device_model_id == dm.id for e in existing):
        raise AppError("DEVICE_EXISTS", "You've already added this device", http_status=409)
    if len(existing) >= int(cfg["maxDevicesPerCustomer"]):
        raise AppError(
            "DEVICE_LIMIT",
            f"You can save up to {cfg['maxDevicesPerCustomer']} devices. "
            "Remove one to add another.",
            http_status=422,
        )
    fd = CustomerFitDevice(
        customer_id=customer.id,
        device_model_id=dm.id,
        nickname=(nickname or "").strip()[:30] or None,
        is_primary=False,
    )
    db.add(fd)
    await db.flush()
    if is_primary or not existing:
        await _make_primary(db, customer.id, fd)
    await db.commit()
    return _fit_json(fd, dm)


async def update_fit_device(
    db: AsyncSession,
    *,
    customer: Customer,
    fit_id: str,
    nickname: str | None,
    is_primary: bool | None,
    nickname_set: bool,
) -> dict[str, Any]:
    fd = await _owned_fit(db, customer.id, fit_id)
    if nickname_set:
        fd.nickname = (nickname or "").strip()[:30] or None
    if is_primary:
        await _make_primary(db, customer.id, fd)
    elif is_primary is False and fd.is_primary:
        raise AppError("PRIMARY_REQUIRED", "Pick another main device instead", http_status=422)
    dm = await db.scalar(select(DeviceModel).where(DeviceModel.id == fd.device_model_id))
    assert dm is not None
    await db.commit()
    return _fit_json(fd, dm)


async def delete_fit_device(db: AsyncSession, *, customer: Customer, fit_id: str) -> dict[str, Any]:
    fd = await _owned_fit(db, customer.id, fit_id)
    was_primary = fd.is_primary
    await db.delete(fd)
    await db.flush()
    if was_primary:
        nxt = await db.scalar(
            select(CustomerFitDevice)
            .where(CustomerFitDevice.customer_id == customer.id)
            .order_by(CustomerFitDevice.created_at)
            .limit(1)
        )
        if nxt is not None:
            nxt.is_primary = True
    await db.commit()
    return {"removed": True}


async def primary_device(db: AsyncSession, customer_id: UUID) -> DeviceModel | None:
    return await db.scalar(
        select(DeviceModel)
        .join(CustomerFitDevice, CustomerFitDevice.device_model_id == DeviceModel.id)
        .where(CustomerFitDevice.customer_id == customer_id, CustomerFitDevice.is_primary.is_(True))
    )


# ── lookup ──────────────────────────────────────────────────────────────────


async def lookup_many(
    db: AsyncSession, pairs: list[tuple[UUID, UUID | None]], device_id: UUID
) -> dict[tuple[UUID, UUID | None], tuple[str, str | None]]:
    """(product, sku) -> (status, note). SKU row > product row > unknown."""
    out: dict[tuple[UUID, UUID | None], tuple[str, str | None]] = {}
    if not pairs:
        return out
    prod_ids = list({p for p, _ in pairs})
    rows = (
        await db.scalars(
            select(AccessoryCompatibility).where(
                AccessoryCompatibility.device_model_id == device_id,
                AccessoryCompatibility.product_id.in_(prod_ids),
            )
        )
    ).all()
    by_sku = {(r.product_id, r.sku_id): r for r in rows if r.sku_id is not None}
    by_prod = {r.product_id: r for r in rows if r.sku_id is None}
    for pid, sid in pairs:
        row = by_sku.get((pid, sid)) if sid is not None else None
        row = row or by_prod.get(pid)
        out[(pid, sid)] = (row.status, row.note) if row else ("unknown", None)
    return out


async def accessory_product_ids(db: AsyncSession, product_ids: list[UUID]) -> set[UUID]:
    if not product_ids:
        return set()
    return set(
        (
            await db.scalars(
                select(Product.id).where(
                    Product.id.in_(product_ids), Product.accessory_type.is_not(None)
                )
            )
        ).all()
    )


async def listing_compat(
    db: AsyncSession, products: list[tuple[UUID, UUID | None]], device_code: str | None
) -> dict[UUID, str]:
    """Listing badge per accessory product for ?device=. Non-accessories are absent."""
    if not device_code or not products:
        return {}
    dm = await db.scalar(select(DeviceModel).where(DeviceModel.device_code == device_code))
    if dm is None:
        return {}
    acc = await accessory_product_ids(db, [p for p, _ in products])
    pairs: list[tuple[UUID, UUID | None]] = [(p, s) for p, s in products if p in acc]
    res = await lookup_many(db, pairs, dm.id)
    return {p: res[(p, s)][0] for p, s in pairs}


async def product_compat(
    db: AsyncSession, *, slug: str, device_code: str, sku_code: str | None = None
) -> dict[str, Any]:
    prod = await db.scalar(select(Product).where(Product.slug == slug, Product.active.is_(True)))
    if prod is None:
        raise AppError("NOT_FOUND", "Product not found", http_status=404)
    dm = await _device_by_code(db, device_code)
    sku_id = None
    if sku_code:
        sku_id = await db.scalar(
            select(Sku.id).where(Sku.sku_code == sku_code, Sku.product_id == prod.id)
        )
    st, note = (await lookup_many(db, [(prod.id, sku_id)], dm.id))[(prod.id, sku_id)]
    return {
        "isAccessory": prod.accessory_type is not None,
        "status": st,
        "note": note,
        "device": model_json(dm),
    }


async def compatible_models(db: AsyncSession, *, slug: str) -> list[dict[str, Any]]:
    prod = await db.scalar(select(Product).where(Product.slug == slug, Product.active.is_(True)))
    if prod is None:
        raise AppError("NOT_FOUND", "Product not found", http_status=404)
    rows = (
        await db.execute(
            select(AccessoryCompatibility, DeviceModel)
            .join(DeviceModel, DeviceModel.id == AccessoryCompatibility.device_model_id)
            .where(
                AccessoryCompatibility.product_id == prod.id,
                AccessoryCompatibility.status == "compatible",
                DeviceModel.active.is_(True),
            )
            .order_by(DeviceModel.brand, DeviceModel.model, DeviceModel.variant)
        )
    ).all()
    grouped: dict[str, dict[str, dict[str, Any]]] = {}
    for ac, dm in rows:
        # A row for one variant only shows once per model.
        grouped.setdefault(dm.brand, {})[dm.device_code] = {
            "id": dm.device_code,
            "label": model_label(dm),
            "note": ac.note,
        }
    return [{"brand": b, "models": list(m.values())} for b, m in grouped.items()]


async def create_request(
    db: AsyncSession, *, customer: Customer, slug: str, device_code: str
) -> dict[str, Any]:
    prod = await db.scalar(select(Product).where(Product.slug == slug, Product.active.is_(True)))
    if prod is None:
        raise AppError("NOT_FOUND", "Product not found", http_status=404)
    dm = await _device_by_code(db, device_code)
    found = await db.scalar(
        select(CompatRequest.id).where(
            CompatRequest.customer_id == customer.id,
            CompatRequest.product_id == prod.id,
            CompatRequest.device_model_id == dm.id,
        )
    )
    if found is None:
        db.add(CompatRequest(customer_id=customer.id, product_id=prod.id, device_model_id=dm.id))
        await db.commit()
    return {"requested": True}


# ── cart & checkout ─────────────────────────────────────────────────────────


async def lines_compat(
    db: AsyncSession, customer_id: UUID, lines: list[tuple[str, UUID, UUID]]
) -> dict[str, dict[str, Any]]:
    """lines = (sku_code, product_id, sku_id). Returns per-SKU compat for accessory lines."""
    dm = await primary_device(db, customer_id)
    acc = await accessory_product_ids(db, [p for _, p, _ in lines])
    out: dict[str, dict[str, Any]] = {}
    pairs: list[tuple[UUID, UUID | None]] = [(p, s) for _, p, s in lines if p in acc]
    res = await lookup_many(db, pairs, dm.id) if dm is not None else {}
    for code, p, s in lines:
        if p not in acc:
            continue
        if dm is None:
            out[code] = {"status": "no_device", "note": None, "device": None}
        else:
            st, note = res[(p, s)]
            out[code] = {"status": st, "note": note, "device": model_json(dm)}
    return out


async def cart_compat(
    db: AsyncSession, customer: Customer, lines: list[dict[str, Any]], acks: set[str]
) -> dict[str, dict[str, Any]]:
    codes = [str(ln["skuCode"]) for ln in lines]
    if not codes:
        return {}
    rows = (
        await db.execute(
            select(Sku.sku_code, Sku.product_id, Sku.id).where(Sku.sku_code.in_(codes))
        )
    ).all()
    res = await lines_compat(db, customer.id, [(c, p, s) for c, p, s in rows])
    for code, v in res.items():
        v["ackOtherDevice"] = code in acks
    return res


async def checkout_compat(db: AsyncSession, sess: Any) -> dict[str, Any]:
    items = list(sess.items_json or [])
    skus = [str(i.get("skuCode")) for i in items if i.get("skuCode")]
    if not skus:
        return {"compat": {}, "compatAckRequired": False}
    rows = (
        await db.execute(select(Sku.sku_code, Sku.product_id, Sku.id).where(Sku.sku_code.in_(skus)))
    ).all()
    res = await lines_compat(db, sess.customer_id, [(c, p, s) for c, p, s in rows])
    acks = set(sess.compat_ack_skus or [])
    need = False
    for code, v in res.items():
        v["ackOtherDevice"] = code in acks
        if v["status"] == "not_compatible" and code not in acks:
            need = True
    return {"compat": res, "compatAckRequired": need}


async def not_compatible_skus(
    db: AsyncSession, customer_id: UUID, sku_codes: list[str]
) -> list[str]:
    """SKU codes (accessories) that do not fit the customer's main device."""
    if not sku_codes:
        return []
    rows = (
        await db.execute(
            select(Sku.sku_code, Sku.product_id, Sku.id).where(Sku.sku_code.in_(sku_codes))
        )
    ).all()
    res = await lines_compat(db, customer_id, [(c, p, s) for c, p, s in rows])
    return sorted(c for c, v in res.items() if v["status"] == "not_compatible")


async def assert_fit_ack(
    db: AsyncSession, customer_id: UUID, sku_codes: list[str], acked: set[str]
) -> None:
    """Same rule as the cart: 422 COMPAT_ACK_REQUIRED while a new accessory does not fit the
    customer's device and the customer has not said "it's for another device"."""
    missing = [c for c in await not_compatible_skus(db, customer_id, sku_codes) if c not in acked]
    if missing:
        raise AppError(
            "COMPAT_ACK_REQUIRED",
            "Please confirm the item is for another device",
            http_status=422,
            details={"skuCodes": missing},
        )


async def set_session_acks(db: AsyncSession, sess: Any, sku_codes: list[str], value: bool) -> None:
    cur = set(sess.compat_ack_skus or [])
    cur = cur | set(sku_codes) if value else cur - set(sku_codes)
    sess.compat_ack_skus = sorted(cur)
    await db.flush()


async def assert_compat_ack(db: AsyncSession, sess: Any) -> dict[str, dict[str, Any]]:
    """422 COMPAT_ACK_REQUIRED while a not_compatible line has no 'it's for another device' ack."""
    info = await checkout_compat(db, sess)
    if info["compatAckRequired"]:
        raise AppError(
            "COMPAT_ACK_REQUIRED",
            "Please confirm the item is for another device",
            http_status=422,
            details={
                "skuCodes": [
                    c
                    for c, v in info["compat"].items()
                    if v["status"] == "not_compatible" and not v["ackOtherDevice"]
                ]
            },
        )
    return dict(info["compat"])


# ── admin: device models ────────────────────────────────────────────────────


def _clean_aliases(raw: Any) -> list[str]:
    if isinstance(raw, str):
        raw = raw.replace(";", ",").replace("|", ",").split(",")
    return sorted({str(a).strip().lower()[:64] for a in (raw or []) if str(a).strip()})


async def admin_list_models(
    db: AsyncSession,
    *,
    q: str | None,
    type_: str | None,
    brand: str | None,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    stmt = select(DeviceModel)
    if type_:
        stmt = stmt.where(DeviceModel.type == type_)
    if brand:
        stmt = stmt.where(func.lower(DeviceModel.brand) == brand.lower())
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(DeviceModel.brand).like(like),
                func.lower(DeviceModel.model).like(like),
                func.lower(func.array_to_string(DeviceModel.aliases, " ")).like(like),
            )
        )
    total = await db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = (
        await db.scalars(
            stmt.order_by(DeviceModel.brand, DeviceModel.model, DeviceModel.variant)
            .limit(limit)
            .offset(offset)
        )
    ).all()
    return {
        "total": int(total or 0),
        "items": [
            {
                **model_json(r),
                "releaseYear": r.release_year,
                "aliases": r.aliases,
                "active": r.active,
            }
            for r in rows
        ],
    }


async def admin_create_model(
    db: AsyncSession, *, actor: PermissionActor, body: dict[str, Any]
) -> dict[str, Any]:
    if body["type"] not in DEVICE_TYPES:
        raise AppError("VALIDATION_ERROR", "Unknown device type", http_status=422)
    variant = (body.get("variant") or "").strip()
    dup = await db.scalar(
        select(DeviceModel.id).where(
            func.lower(DeviceModel.brand) == body["brand"].strip().lower(),
            func.lower(DeviceModel.model) == body["model"].strip().lower(),
            func.lower(DeviceModel.variant) == variant.lower(),
        )
    )
    if dup is not None:
        raise AppError("DUPLICATE", "That model already exists", http_status=409)
    dm = DeviceModel(
        device_code=await next_business_code(db, "DM", pad=5),
        type=body["type"],
        brand=body["brand"].strip(),
        model=body["model"].strip(),
        variant=variant,
        release_year=body.get("releaseYear"),
        aliases=_clean_aliases(body.get("aliases")),
        active=bool(body.get("active", True)),
    )
    db.add(dm)
    await db.flush()
    await _audit(db, actor, "device_model.create", "device_model", dm.device_code, model_json(dm))
    await db.commit()
    return model_json(dm)


async def admin_patch_model(
    db: AsyncSession, *, actor: PermissionActor, code: str, body: dict[str, Any]
) -> dict[str, Any]:
    dm = await _device_by_code(db, code)
    for key, attr in (
        ("brand", "brand"),
        ("model", "model"),
        ("releaseYear", "release_year"),
        ("active", "active"),
    ):
        if key in body and body[key] is not None:
            setattr(dm, attr, body[key].strip() if isinstance(body[key], str) else body[key])
    if "variant" in body:
        dm.variant = (body["variant"] or "").strip()
    if body.get("type"):
        if body["type"] not in DEVICE_TYPES:
            raise AppError("VALIDATION_ERROR", "Unknown device type", http_status=422)
        dm.type = body["type"]
    if "aliases" in body and body["aliases"] is not None:
        dm.aliases = _clean_aliases(body["aliases"])
    await db.flush()
    await _audit(db, actor, "device_model.update", "device_model", dm.device_code, body)
    await db.commit()
    return model_json(dm)


async def admin_import_models(
    db: AsyncSession, *, actor: PermissionActor, csv_text: str
) -> dict[str, Any]:
    created = updated = 0
    errors: list[dict[str, Any]] = []
    reader = csv.DictReader(io.StringIO(csv_text))
    for n, row in enumerate(reader, start=2):
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        typ, brand, model = row.get("type", ""), row.get("brand", ""), row.get("model", "")
        if typ not in DEVICE_TYPES or not brand or not model:
            errors.append({"row": n, "error": "Needs a valid type, brand and model"})
            continue
        variant = row.get("variant", "")
        year = int(row["release_year"]) if row.get("release_year", "").isdigit() else None
        existing = await db.scalar(
            select(DeviceModel).where(
                func.lower(DeviceModel.brand) == brand.lower(),
                func.lower(DeviceModel.model) == model.lower(),
                func.lower(DeviceModel.variant) == variant.lower(),
            )
        )
        if existing is None:
            db.add(
                DeviceModel(
                    device_code=await next_business_code(db, "DM", pad=5),
                    type=typ,
                    brand=brand,
                    model=model,
                    variant=variant,
                    release_year=year,
                    aliases=_clean_aliases(row.get("aliases")),
                )
            )
            created += 1
        else:
            existing.type = typ
            existing.release_year = year or existing.release_year
            if row.get("aliases"):
                existing.aliases = _clean_aliases(row["aliases"])
            updated += 1
        await db.flush()
    await _audit(
        db,
        actor,
        "device_model.import",
        "device_model",
        "import",
        {"created": created, "updated": updated},
    )
    await db.commit()
    return {"created": created, "updated": updated, "errors": errors}


# ── admin: compatibility ────────────────────────────────────────────────────


async def _product_by_ref(db: AsyncSession, ref: str) -> Product | None:
    return await db.scalar(
        select(Product).where(or_(Product.product_code == ref, Product.slug == ref))
    )


async def admin_get_compat(db: AsyncSession, *, product_ref: str) -> dict[str, Any]:
    prod = await _product_by_ref(db, product_ref)
    if prod is None:
        raise AppError("NOT_FOUND", "Product not found", http_status=404)
    rows = (
        await db.execute(
            select(AccessoryCompatibility, DeviceModel, Sku.sku_code)
            .join(DeviceModel, DeviceModel.id == AccessoryCompatibility.device_model_id)
            .outerjoin(Sku, Sku.id == AccessoryCompatibility.sku_id)
            .where(AccessoryCompatibility.product_id == prod.id)
            .order_by(DeviceModel.brand, DeviceModel.model)
        )
    ).all()
    return {
        "productCode": prod.product_code,
        "name": prod.name,
        "accessoryType": prod.accessory_type,
        "rows": [
            {
                "device": model_json(dm),
                "skuCode": sku_code,
                "status": ac.status,
                "note": ac.note,
                "updatedBy": ac.updated_by,
                "updatedAt": ac.updated_at.isoformat(),
            }
            for ac, dm, sku_code in rows
        ],
    }


async def admin_set_accessory_type(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    redis: Redis | None,
    product_ref: str,
    value: str | None,
) -> dict[str, Any]:
    prod = await _product_by_ref(db, product_ref)
    if prod is None:
        raise AppError("NOT_FOUND", "Product not found", http_status=404)
    cfg = await compat_settings(db, redis)
    if value and value not in cfg["categories"]:
        raise AppError("VALIDATION_ERROR", "Unknown accessory type", http_status=422)
    prod.accessory_type = value or None
    await _audit(db, actor, "compat.accessory_type", "product", prod.product_code, {"type": value})
    await db.commit()
    return {"productCode": prod.product_code, "accessoryType": prod.accessory_type}


async def _notify_requesters(db: AsyncSession, prod: Product, dm: DeviceModel, status: str) -> int:
    reqs = (
        await db.scalars(
            select(CompatRequest).where(
                CompatRequest.product_id == prod.id,
                CompatRequest.device_model_id == dm.id,
                CompatRequest.notified_at.is_(None),
            )
        )
    ).all()
    now = datetime.now(UTC)
    for r in reqs:
        cust = (
            await db.scalar(select(Customer).where(Customer.id == r.customer_id))
            if r.customer_id
            else None
        )
        r.notified_at = now
        if cust is None:
            continue
        await enqueue_event(
            db,
            event_type="compat_confirmed",
            recipient_type="customer",
            recipient_id=notification_target_for_customer(cust),
            entity_code=prod.product_code,
            link=f"/product/{prod.slug}",
            data={
                "product": prod.name,
                "fits_text": "fits" if status == "compatible" else "doesn't fit",
                "model": model_label(dm),
            },
            channels=("in_app", "email"),
            dedupe_key=f"compat_confirmed:{r.id}",
            source="real",
        )
    return len(reqs)


async def _apply_rule(
    db: AsyncSession,
    *,
    actor: PermissionActor,
    prod: Product,
    sku_id: UUID | None,
    dm: DeviceModel,
    status: str | None,
    note: str | None,
) -> str:
    cond = [
        AccessoryCompatibility.product_id == prod.id,
        AccessoryCompatibility.device_model_id == dm.id,
        AccessoryCompatibility.sku_id.is_(None)
        if sku_id is None
        else AccessoryCompatibility.sku_id == sku_id,
    ]
    row = await db.scalar(select(AccessoryCompatibility).where(and_(*cond)))
    if not status:
        if row is not None:
            await db.delete(row)
            return "deleted"
        return "noop"
    if status not in STATUSES:
        raise AppError(
            "VALIDATION_ERROR", "Status must be compatible or not_compatible", http_status=422
        )
    note = (note or "").strip()[:120] or None
    if row is None:
        db.add(
            AccessoryCompatibility(
                product_id=prod.id,
                sku_id=sku_id,
                device_model_id=dm.id,
                status=status,
                note=note,
                updated_by=actor.employee_id,
            )
        )
        result = "created"
    else:
        row.status, row.note, row.updated_by = status, note, actor.employee_id
        result = "updated"
    await db.flush()
    await _notify_requesters(db, prod, dm, status)
    return result


async def admin_put_compat(
    db: AsyncSession, *, actor: PermissionActor, rows: list[dict[str, Any]]
) -> dict[str, Any]:
    counts = {"created": 0, "updated": 0, "deleted": 0, "noop": 0}
    for r in rows:
        prod = await _product_by_ref(db, str(r["productId"]))
        if prod is None:
            raise AppError("NOT_FOUND", f"Product {r['productId']} not found", http_status=404)
        if prod.accessory_type is None:
            raise AppError(
                "NOT_ACCESSORY", "Set the accessory type for this product first", http_status=422
            )
        dm = await _device_by_code(db, str(r["deviceModelId"]))
        sku_id = None
        if r.get("skuId"):
            sku_id = await db.scalar(
                select(Sku.id).where(Sku.sku_code == r["skuId"], Sku.product_id == prod.id)
            )
            if sku_id is None:
                raise AppError("NOT_FOUND", "SKU not found for that product", http_status=404)
        out = await _apply_rule(
            db,
            actor=actor,
            prod=prod,
            sku_id=sku_id,
            dm=dm,
            status=r.get("status") or None,
            note=r.get("note"),
        )
        counts[out] += 1
    await _audit(
        db, actor, "compat.bulk_set", "compatibility", "bulk", {**counts, "rows": len(rows)}
    )
    await db.commit()
    return counts


async def admin_import_compat(
    db: AsyncSession, *, actor: PermissionActor, csv_text: str
) -> dict[str, Any]:
    created = updated = 0
    errors: list[dict[str, Any]] = []
    for n, row in enumerate(csv.DictReader(io.StringIO(csv_text)), start=2):
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        ref = row.get("product_sku_or_slug", "")
        sku = await db.scalar(select(Sku).where(Sku.sku_code == ref)) if ref else None
        prod = (
            await db.scalar(select(Product).where(Product.id == sku.product_id))
            if sku
            else await _product_by_ref(db, ref)
        )
        if prod is None:
            errors.append({"row": n, "error": f"Unknown product or SKU '{ref}'"})
            continue
        if prod.accessory_type is None:
            errors.append({"row": n, "error": "Product is not marked as an accessory"})
            continue
        dm = await db.scalar(
            select(DeviceModel).where(
                func.lower(DeviceModel.brand) == row.get("brand", "").lower(),
                func.lower(DeviceModel.model) == row.get("model", "").lower(),
                func.lower(DeviceModel.variant) == row.get("variant", "").lower(),
            )
        )
        if dm is None:
            errors.append({"row": n, "error": "Unknown device model"})
            continue
        status = row.get("status", "")
        if status not in STATUSES and status != "":
            errors.append({"row": n, "error": "Status must be compatible or not_compatible"})
            continue
        out = await _apply_rule(
            db,
            actor=actor,
            prod=prod,
            sku_id=sku.id if sku else None,
            dm=dm,
            status=status or None,
            note=row.get("note"),
        )
        if out == "created":
            created += 1
        elif out in ("updated", "deleted"):
            updated += 1
    await _audit(
        db,
        actor,
        "compat.import",
        "compatibility",
        "import",
        {"created": created, "updated": updated},
    )
    await db.commit()
    return {"created": created, "updated": updated, "errors": errors}


async def admin_requests(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(
                Product.product_code,
                Product.slug,
                Product.name,
                DeviceModel,
                func.count(CompatRequest.id),
                func.max(CompatRequest.created_at),
            )
            .join(Product, Product.id == CompatRequest.product_id)
            .join(DeviceModel, DeviceModel.id == CompatRequest.device_model_id)
            .where(CompatRequest.notified_at.is_(None))
            .group_by(Product.product_code, Product.slug, Product.name, DeviceModel.id)
            .order_by(func.count(CompatRequest.id).desc())
        )
    ).all()
    return [
        {
            "productCode": pc,
            "slug": slug,
            "productName": name,
            "device": model_json(dm),
            "count": int(cnt),
            "latestAt": latest.isoformat(),
        }
        for pc, slug, name, dm, cnt, latest in rows
    ]


async def cart_acked_skus(db: AsyncSession, customer_id: UUID) -> list[str]:
    """SKU codes the customer already marked as "it's for another device" in the cart."""
    from app.models.shopping import Cart, CartItem

    rows = await db.scalars(
        select(Sku.sku_code)
        .join(CartItem, CartItem.sku_id == Sku.id)
        .join(Cart, Cart.id == CartItem.cart_id)
        .where(Cart.customer_id == customer_id, CartItem.compat_ack_other_device.is_(True))
    )
    return sorted(rows.all())


def order_item_stamp(
    compat: dict[str, dict[str, Any]], sku_code: str, device_id: UUID | None
) -> dict[str, Any]:
    """Columns saved on the order item: the result at placement never changes afterwards."""
    v = compat.get(sku_code)
    if v is None or v["status"] == "no_device":
        return {
            "compat_result": None,
            "compat_device_model_id": None,
            "compat_ack_other_device": False,
        }
    return {
        "compat_result": v["status"],
        "compat_device_model_id": device_id,
        "compat_ack_other_device": bool(v.get("ackOtherDevice"))
        and v["status"] == "not_compatible",
    }
