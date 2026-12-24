"""Idempotent seed for Round 2 demo data (hypermart_test / hypermart_e2e only by default).

Part 1: orders inside the add window, one with a waiting substitution request.
Part 2: 4 return policies x 2 versions, an exchange-eligible fashion order, a return at QC.
Part 3: 40 device models, compatibility rows for 15 accessories, 3 requests, 2 fit devices.
"""

from __future__ import annotations

import asyncio
import sys
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from typing import Any, cast
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.config import get_settings
from app.core.ids import next_business_code
from app.db.session import close_connections, get_session_factory
from app.models.catalogue import Price, Product, ReturnPolicy, ReturnPolicyVersion, Sku
from app.models.compat import (
    AccessoryCompatibility,
    CompatRequest,
    CustomerFitDevice,
    DeviceModel,
)
from app.models.fulfilment import PickingLine, PickingTask
from app.models.identity import Customer, CustomerAddress
from app.models.inventory import StockLevel
from app.models.locations import DeliverySlot
from app.models.order_edits import SubstitutionRequest
from app.models.orders import Order, OrderItem
from app.models.returns import Return, ReturnItem, ReturnPickupCheck
from app.services import compat_service
from app.services.returns_policy_service import (
    RulesIn,
    ensure_policy_versions,
    snapshot_of,
    summary_for,
)

DEMO_PHONE = "+919876509900"
ACTOR = cast(
    PermissionActor,
    SimpleNamespace(employee_id="SEED", role_code="super_admin", staff_id=None),
)

# ── Part 3 data ─────────────────────────────────────────────────────────────

_PHONES: list[tuple[str, str, int, list[str]]] = [
    ("Samsung", "Galaxy S23", 2023, ["s23"]),
    ("Samsung", "Galaxy S23 Ultra", 2023, ["s23 ultra"]),
    ("Samsung", "Galaxy S24", 2024, ["s24"]),
    ("Samsung", "Galaxy S24 Ultra", 2024, ["s24 ultra"]),
    ("Samsung", "Galaxy A54", 2023, ["a54"]),
    ("Samsung", "Galaxy M34", 2023, ["m34"]),
    ("Samsung", "Galaxy F15", 2024, []),
    ("Apple", "iPhone 13", 2021, []),
    ("Apple", "iPhone 14", 2022, []),
    ("Apple", "iPhone 14 Pro", 2022, ["14 pro"]),
    ("Apple", "iPhone 15", 2023, []),
    ("Apple", "iPhone 15 Pro", 2023, ["15 pro"]),
    ("Apple", "iPhone 16", 2024, []),
    ("Xiaomi", "Xiaomi 13", 2023, []),
    ("Xiaomi", "Xiaomi 14", 2024, []),
    ("Redmi", "Redmi Note 12", 2023, ["note 12"]),
    ("Redmi", "Redmi Note 13", 2024, ["note 13"]),
    ("Redmi", "Redmi Note 13 Pro", 2024, ["note 13 pro"]),
    ("Redmi", "Redmi 12", 2023, []),
    ("OnePlus", "OnePlus 11", 2023, ["1+11"]),
    ("OnePlus", "OnePlus 12", 2024, []),
    ("OnePlus", "OnePlus Nord CE 3", 2023, ["nord ce3"]),
    ("OnePlus", "OnePlus Nord 4", 2024, []),
    ("Vivo", "Vivo V29", 2023, []),
    ("Vivo", "Vivo T3", 2024, []),
    ("Vivo", "Vivo Y200", 2023, []),
    ("Vivo", "Vivo X100", 2023, []),
    ("Oppo", "Oppo Reno 11", 2023, []),
    ("Oppo", "Oppo F25 Pro", 2024, []),
    ("Oppo", "Oppo A78", 2023, []),
    ("Oppo", "Oppo Find X7", 2024, []),
    ("Realme", "Realme 12 Pro", 2024, []),
    ("Realme", "Realme Narzo 60", 2023, []),
    ("Realme", "Realme GT 6", 2024, []),
    ("Realme", "Realme C67", 2023, []),
]
_LAPTOPS: list[tuple[str, str]] = [
    ("Apple", "MacBook Air 13 M2"),
    ("Dell", "Inspiron 15 3520"),
    ("HP", "Pavilion 14"),
    ("Lenovo", "IdeaPad Slim 3"),
    ("Asus", "Vivobook 15"),
]
_ACCESSORY_TYPES = [
    "phone_cover",
    "screen_guard",
    "charger",
    "cable",
    "earphones",
    "laptop_sleeve",
    "smartwatch_strap",
]


def _models_csv() -> str:
    lines = ["type,brand,model,variant,release_year,aliases"]
    for brand, model, year, aliases in _PHONES:
        lines.append(f"phone,{brand},{model},,{year},{'|'.join(aliases)}")
    for brand, model in _LAPTOPS:
        lines.append(f"laptop,{brand},{model},,2023,")
    return "\n".join(lines)


async def _seed_compat(db: AsyncSession, cust: Customer) -> dict[str, int]:
    res = await compat_service.admin_import_models(db, actor=ACTOR, csv_text=_models_csv())

    # 15 accessory products: real electronics accessories first, then demo clones.
    prods = list(
        (
            await db.scalars(
                select(Product)
                .where(Product.department == "electronics", Product.active.is_(True))
                .order_by(Product.product_code)
            )
        ).all()
    )
    accessories = [p for p in prods if p.accessory_type]
    if len(accessories) < 15:
        accessories = [
            p for p in prods if p.accessory_type or p.category_code == "elec-accessories"
        ]
    idx = 0
    while len(accessories) < 15 and prods:
        base = prods[idx % len(prods)]
        idx += 1
        code = f"p-demo-acc-{len(accessories) + 1:02d}"
        found = await db.scalar(select(Product).where(Product.product_code == code))
        if found is None:
            found = await _clone_product(db, base, code)
        accessories.append(found)
    accessories = sorted(accessories, key=lambda p: p.product_code)[:15]
    for i, prod in enumerate(accessories):
        if not prod.accessory_type:
            prod.accessory_type = _ACCESSORY_TYPES[i % len(_ACCESSORY_TYPES)]
    await db.flush()

    models = {
        (m.brand, m.model): m
        for m in (await db.scalars(select(DeviceModel).where(DeviceModel.variant == ""))).all()
    }
    keys = sorted(models.keys())
    existing = {
        (r.product_id, r.device_model_id, r.sku_id)
        for r in (await db.scalars(select(AccessoryCompatibility))).all()
    }
    added = 0
    for i, prod in enumerate(accessories):
        sku = await db.scalar(select(Sku).where(Sku.product_id == prod.id).limit(1))
        for j in range(6):
            dm = models[keys[(i * 3 + j) % len(keys)]]
            status = "compatible" if j % 3 != 2 else "not_compatible"
            sku_id = sku.id if (j == 1 and sku is not None and i % 4 == 0) else None
            if (prod.id, dm.id, sku_id) in existing:
                continue
            db.add(
                AccessoryCompatibility(
                    product_id=prod.id,
                    sku_id=sku_id,
                    device_model_id=dm.id,
                    status=status,
                    note="Demo rule" if status == "not_compatible" else None,
                    updated_by="SEED",
                )
            )
            existing.add((prod.id, dm.id, sku_id))
            added += 1
    await db.flush()

    # 3 "ask us to confirm" requests on pairs that have no rule.
    ruled = {
        (r.product_id, r.device_model_id)
        for r in (await db.scalars(select(AccessoryCompatibility))).all()
    }
    asked = 0
    for prod in accessories:
        for k in keys[-8:]:
            dm = models[k]
            if (prod.id, dm.id) in ruled or asked >= 3:
                continue
            if await db.scalar(
                select(CompatRequest.id).where(
                    CompatRequest.customer_id == cust.id,
                    CompatRequest.product_id == prod.id,
                    CompatRequest.device_model_id == dm.id,
                )
            ):
                asked += 1
                continue
            db.add(CompatRequest(customer_id=cust.id, product_id=prod.id, device_model_id=dm.id))
            asked += 1
            break
    # Two fit devices (one main).
    have = {
        f.device_model_id
        for f in (
            await db.scalars(
                select(CustomerFitDevice).where(CustomerFitDevice.customer_id == cust.id)
            )
        ).all()
    }
    for n, key in enumerate([("Samsung", "Galaxy S23"), ("Apple", "iPhone 15")]):
        dm = models[key]
        if dm.id not in have:
            db.add(
                CustomerFitDevice(
                    customer_id=cust.id,
                    device_model_id=dm.id,
                    nickname="My phone" if n == 0 else "Work phone",
                    is_primary=(n == 0),
                )
            )
    await db.flush()
    return {
        "modelsCreated": int(res["created"]),
        "ruleRows": added,
        "accessories": len(accessories),
    }


async def _clone_product(db: AsyncSession, base: Product, code: str) -> Product:
    """A demo accessory so there are enough products to hold 15 fit rules."""
    prod = Product(
        product_code=code,
        slug=code,
        name=f"Demo accessory {code[-2:]}",
        department=base.department,
        category_code=base.category_code,
        brand_code=base.brand_code,
        return_policy_code=base.return_policy_code,
        hsn_code=base.hsn_code,
        description="Demo accessory for fit checks.",
        highlights=[],
        unit=base.unit,
        gst_rate_pct=base.gst_rate_pct,
        handling=[],
        cod_allowed=True,
        subscribable=False,
        requires_serial=False,
        open_box_required=False,
        pack_photo_required=False,
        max_qty_per_order=5,
        tags=["demo"],
        attrs_json={},
        active=True,
    )
    db.add(prod)
    await db.flush()
    base_sku = await db.scalar(select(Sku).where(Sku.product_id == base.id).limit(1))
    if base_sku is None:
        return prod
    sku = Sku(
        sku_code=f"SKU-{code}",
        sku_key=f"{code}:default",
        product_id=prod.id,
        variant_key="default",
        sku_name=prod.name,
        barcode=f"89{uuid4().int % 10**11:011d}",
        sold_by_weight=False,
        serial_tracked=False,
        attrs_json={},
        active=True,
    )
    db.add(sku)
    await db.flush()
    for pr in (await db.scalars(select(Price).where(Price.sku_id == base_sku.id))).all():
        db.add(
            Price(
                sku_id=sku.id,
                city_code=pr.city_code,
                price_paise=pr.price_paise,
                mrp_paise=pr.mrp_paise,
                member_price_paise=pr.member_price_paise,
                effective_from=pr.effective_from,
                effective_to=pr.effective_to,
            )
        )
    for st in (await db.scalars(select(StockLevel).where(StockLevel.sku_id == base_sku.id))).all():
        db.add(
            StockLevel(sku_id=sku.id, warehouse_code=st.warehouse_code, on_hand=50, reorder_level=5)
        )
    await db.flush()
    return prod


# ── Part 2 policies ─────────────────────────────────────────────────────────

_POLICIES: dict[str, list[RulesIn]] = {
    "rp-fashion": [
        RulesIn(
            type="returnable",
            windowDays=7,
            requirements=["tags_attached", "unworn"],
            exchangeAllowed=True,
        ),
        RulesIn(
            type="returnable",
            windowDays=10,
            requirements=["tags_attached", "unworn"],
            exchangeAllowed=True,
        ),
    ],
    "rp-beauty-sealed": [
        RulesIn(type="returnable", windowDays=7, openedRule="sealed_only", requirements=["sealed"]),
        RulesIn(type="returnable", windowDays=5, openedRule="sealed_only", requirements=["sealed"]),
    ],
    "rp-electronics": [
        RulesIn(
            type="returnable", windowDays=7, requirements=["box", "all_accessories", "serial_match"]
        ),
        RulesIn(
            type="returnable",
            windowDays=10,
            requirements=["box", "all_accessories", "serial_match"],
        ),
    ],
    "rp-packaged-food": [
        RulesIn(
            type="not_returnable", windowDays=0, openedRule="defective_only", defectWindowHours=48
        ),
        RulesIn(
            type="not_returnable", windowDays=0, openedRule="defective_only", defectWindowHours=72
        ),
    ],
}


async def _seed_policies(db: AsyncSession) -> int:
    await ensure_policy_versions(db)
    made = 0
    for code, versions in _POLICIES.items():
        pol = await db.scalar(select(ReturnPolicy).where(ReturnPolicy.policy_code == code))
        if pol is None:
            continue
        count = len(
            (
                await db.scalars(
                    select(ReturnPolicyVersion).where(ReturnPolicyVersion.policy_id == pol.id)
                )
            ).all()
        )
        # Version 1 is the first rules set, version 2 the second; add what is missing only.
        for n, rules in enumerate(versions, start=1):
            if n <= count:
                continue
            data = rules.model_dump(exclude_none=True)
            ver = ReturnPolicyVersion(
                version_code=await next_business_code(db, "RPV", pad=5),
                policy_id=pol.id,
                version=n,
                rules=data,
                summary_text=summary_for(data),
                effective_from=datetime.now(UTC),
                created_by="SEED",
            )
            db.add(ver)
            await db.flush()
            pol.current_version_id = ver.id
            pol.version = n
            made += 1
    return made


# ── Part 1 / Part 2 orders ──────────────────────────────────────────────────


async def _demo_customer(db: AsyncSession) -> tuple[Customer, CustomerAddress]:
    cust = await db.scalar(select(Customer).where(Customer.phone_e164 == DEMO_PHONE))
    if cust is None:
        cust = Customer(
            customer_code=await next_business_code(db, "CUS", pad=6),
            full_name="Round2 Demo",
            phone_e164=DEMO_PHONE,
            otp_verified=True,
        )
        db.add(cust)
        await db.flush()
    addr = await db.scalar(select(CustomerAddress).where(CustomerAddress.customer_id == cust.id))
    if addr is None:
        addr = CustomerAddress(
            customer_id=cust.id,
            address_code=f"ADDR-R2-{uuid4().hex[:8]}",
            label="Home",
            recipient_name="Round2 Demo",
            phone_e164=DEMO_PHONE,
            line1="12 Demo Street",
            area="Indiranagar",
            city="Bengaluru",
            state="Karnataka",
            pincode="560038",
            is_default=True,
        )
        db.add(addr)
        await db.flush()
    return cust, addr


async def _demo_order(
    db: AsyncSession,
    *,
    key: str,
    cust: Customer,
    addr: CustomerAddress,
    sku: Sku,
    prod: Product,
    qty: int,
    method: str,
    status: str,
    age: timedelta,
    pref: str = "cancel_item",
    slot_days: int = 1,
) -> tuple[Order, OrderItem, bool]:
    existing = await db.scalar(
        select(Order).where(Order.scenario_key == key, Order.customer_id == cust.id)
    )
    if existing is not None:
        oi = await db.scalar(select(OrderItem).where(OrderItem.order_id == existing.id))
        assert oi is not None
        return existing, oi, False
    price = await db.scalar(
        select(Price).where(Price.sku_id == sku.id).order_by(Price.effective_from.desc())
    )
    unit = int(price.price_paise) if price else 10_000
    total = unit * qty
    slot = await db.scalar(select(DeliverySlot).order_by(DeliverySlot.slot_code).limit(1))
    wh = await db.scalar(select(StockLevel.warehouse_code).where(StockLevel.sku_id == sku.id))
    created = datetime.now(UTC) - age
    order = Order(
        order_code=await next_business_code(db, "HM", pad=6),
        source="real",
        scenario_key=key,
        customer_id=cust.id,
        customer_name=cust.full_name,
        customer_phone=DEMO_PHONE,
        address_snapshot={
            "line1": addr.line1,
            "area": addr.area,
            "city": addr.city,
            "pincode": addr.pincode,
        },
        city_code=await _city_of(db, wh),
        warehouse_code=wh or "WH-BLR-01",
        slot_date=date.today() + timedelta(days=slot_days),
        slot_code=slot.slot_code if slot else "S1",
        payment_method=method,
        payment_status="successful" if method != "cod" else "pending",
        status=status,
        items_total_paise=total,
        payable_paise=total,
        final_payable_paise=total,
        substitution_pref=pref,
        return_rules_ack_at=created,
    )
    db.add(order)
    await db.flush()
    order.created_at = created
    snap = await _snapshot(db, prod)
    oi = OrderItem(
        source="real",
        order_id=order.id,
        line_code=f"{order.order_code}-L1",
        sku_id=sku.id,
        department=prod.department,
        name=prod.name,
        bin_code="A-01",
        return_policy_code=prod.return_policy_code,
        return_policy_version=int(snap.get("version", 1)),
        return_policy_version_id=snap.get("versionId"),
        return_policy_snapshot=snap.get("rules"),
        qty_ordered=qty,
        unit_price_paise=unit,
        line_total_paise=total,
    )
    db.add(oi)
    await db.flush()
    return order, oi, True


async def _city_of(db: AsyncSession, wh: str | None) -> str:
    from app.models.locations import Warehouse

    row = await db.scalar(select(Warehouse.city_code).where(Warehouse.code == wh)) if wh else None
    return str(row or "blr")


async def _snapshot(db: AsyncSession, prod: Product) -> dict[str, Any]:
    pol = await db.scalar(
        select(ReturnPolicy).where(ReturnPolicy.policy_code == prod.return_policy_code)
    )
    if pol is None or pol.current_version_id is None:
        return {}
    ver = await db.get(ReturnPolicyVersion, pol.current_version_id)
    if ver is None:
        return {}
    s = snapshot_of(pol, ver)
    return {"version": ver.version, "versionId": ver.id, "rules": s}


async def _first_sku(
    db: AsyncSession, department: str, *, exclude_accessory: bool = False
) -> tuple[Sku, Product] | None:
    q = (
        select(Sku, Product)
        .join(Product, Product.id == Sku.product_id)
        .where(Product.department == department, Product.active.is_(True), Sku.active.is_(True))
        .order_by(Product.product_code)
    )
    if exclude_accessory:
        q = q.where(Product.accessory_type.is_(None))
    row = (await db.execute(q.limit(1))).first()
    return (row[0], row[1]) if row else None


async def _seed_orders(db: AsyncSession, cust: Customer, addr: CustomerAddress) -> dict[str, int]:
    out = {"orders": 0}
    grocery = await _first_sku(db, "food")
    fashion = await _first_sku(db, "fashion")
    if grocery is None:
        return out
    gsku, gprod = grocery

    # Part 1: prepaid within 90 min, COD within 5 min, waiting substitution.
    _o, _i, new = await _demo_order(
        db,
        key="R2-ADD-PREPAID",
        cust=cust,
        addr=addr,
        sku=gsku,
        prod=gprod,
        qty=2,
        method="upi",
        status="placed",
        age=timedelta(minutes=10),
        pref="best_match",
    )
    out["orders"] += int(new)
    _o, _i, new = await _demo_order(
        db,
        key="R2-ADD-COD",
        cust=cust,
        addr=addr,
        sku=gsku,
        prod=gprod,
        qty=1,
        method="cod",
        status="placed",
        age=timedelta(minutes=1),
        pref="call_me",
    )
    out["orders"] += int(new)
    sorder, soi, new = await _demo_order(
        db,
        key="R2-SUBST",
        cust=cust,
        addr=addr,
        sku=gsku,
        prod=gprod,
        qty=2,
        method="upi",
        status="picking",
        age=timedelta(minutes=30),
        pref="best_match",
    )
    out["orders"] += int(new)
    if (
        await db.scalar(
            select(SubstitutionRequest.id).where(SubstitutionRequest.order_id == sorder.id)
        )
        is None
    ):
        task = PickingTask(
            task_code=await next_business_code(db, "PCK", pad=5),
            source="real",
            order_id=sorder.id,
            warehouse_code=sorder.warehouse_code,
            status="in_progress",
            started_at=datetime.now(UTC),
        )
        db.add(task)
        await db.flush()
        db.add(
            PickingLine(
                source="real",
                picking_task_id=task.id,
                order_item_id=soi.id,
                bin_code=soi.bin_code,
                required_qty=soi.qty_ordered,
                short_qty=1,
                short_reason="out_of_stock",
            )
        )
        cands = []
        others = (
            await db.execute(
                select(Sku, Product)
                .join(Product, Product.id == Sku.product_id)
                .where(
                    Product.category_code == gprod.category_code,
                    Sku.id != gsku.id,
                    Sku.active.is_(True),
                )
                .limit(3)
            )
        ).all()
        for osku, oprod in others:
            pr = await db.scalar(select(Price).where(Price.sku_id == osku.id))
            p_paise = int(pr.price_paise) if pr else soi.unit_price_paise
            cands.append(
                {
                    "skuId": osku.sku_code,
                    "productName": oprod.name,
                    "image": None,
                    "unit": oprod.unit,
                    "pricePaise": p_paise,
                    "diffPaise": p_paise - soi.unit_price_paise,
                    "matchReason": "Same category",
                }
            )
        db.add(
            SubstitutionRequest(
                request_code=await next_business_code(db, "SR", pad=5),
                order_id=sorder.id,
                order_item_id=soi.id,
                pick_task_id=task.id,
                short_qty=1,
                candidates=cands,
                pref="best_match",
                status="waiting",
                expires_at=datetime.now(UTC) + timedelta(minutes=10),
            )
        )

    # Part 2: delivered fashion order eligible for a size exchange + a return at QC.
    if fashion is not None:
        fsku, fprod = fashion
        _o, _i, new = await _demo_order(
            db,
            key="R2-EXCHANGE",
            cust=cust,
            addr=addr,
            sku=fsku,
            prod=fprod,
            qty=1,
            method="upi",
            status="delivered",
            age=timedelta(days=1),
            slot_days=0,
        )
        out["orders"] += int(new)
    elec = await _first_sku(db, "electronics", exclude_accessory=True)
    if elec is not None:
        esku, eprod = elec
        rorder, roi, new = await _demo_order(
            db,
            key="R2-RETURN-QC",
            cust=cust,
            addr=addr,
            sku=esku,
            prod=eprod,
            qty=1,
            method="upi",
            status="delivered",
            age=timedelta(days=2),
            slot_days=0,
        )
        out["orders"] += int(new)
        if await db.scalar(select(Return.id).where(Return.order_id == rorder.id)) is None:
            ret = Return(
                return_code=await next_business_code(db, "RET", pad=6),
                source="real",
                order_id=rorder.id,
                customer_id=cust.id,
                reason="Not as described",
                status="qc_pending",
                flow="v2",
                reason_code="not_as_described",
                resolution="refund",
                refund_method="original",
                mismatch=True,
                qc_result="pending",
                qc_due_at=datetime.now(UTC) + timedelta(hours=4),
                picked_up_at=datetime.now(UTC) - timedelta(hours=1),
            )
            db.add(ret)
            await db.flush()
            db.add(
                ReturnItem(
                    source="real",
                    return_id=ret.id,
                    order_item_id=roi.id,
                    qty=1,
                    reason_code="not_as_described",
                )
            )
            db.add(
                ReturnPickupCheck(
                    return_id=ret.id,
                    rider_id="DP-201",
                    checklist=[
                        {"key": "box", "label": "Original box", "ok": True},
                        {"key": "serial_match", "label": "Serial number matches", "ok": False},
                    ],
                    photos=["demo/return-photo-1.jpg", "demo/return-photo-2.jpg"],
                    serial_seen="DEMO-SERIAL-X",
                    serial_match=False,
                    mismatch=True,
                    mismatch_note="Serial does not match the order",
                )
            )
            out["orders"] += 0
    return out


async def seed_round2_demo(allow_dev: bool = False) -> dict[str, Any]:
    cfg = get_settings()
    db_name = cfg.DATABASE_URL.rsplit("/", 1)[-1].split("?")[0]
    if db_name not in ("hypermart_test", "hypermart_e2e") and not allow_dev:
        raise RuntimeError(
            f"Refusing to run seed_round2_demo on database '{db_name}'. "
            "Pass --allow-dev only with explicit approval."
        )
    async with get_session_factory()() as db:
        cust, addr = await _demo_customer(db)
        policies = await _seed_policies(db)
        compat = await _seed_compat(db, cust)
        orders = await _seed_orders(db, cust, addr)
        await db.commit()
    return {
        "status": "seeded",
        "database": db_name,
        "policyVersionsAdded": policies,
        **compat,
        **orders,
    }


def main() -> None:
    allow_dev = "--allow-dev" in sys.argv

    async def _run() -> dict[str, Any]:
        try:
            return await seed_round2_demo(allow_dev=allow_dev)
        finally:
            await close_connections()

    print(asyncio.run(_run()))


if __name__ == "__main__":
    main()
