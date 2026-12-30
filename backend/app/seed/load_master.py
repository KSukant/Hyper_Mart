"""Idempotent loader and verifier for seed/master-data.json into PostgreSQL."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, time
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permission_matrix import (
    LOCKED_ROLE_PAIRS,
    PERMISSION_DEFS,
    ROLE_DEFS,
    ROLE_GRANTS,
)
from app.core.config import get_settings
from app.db.session import get_session_factory
from app.models import (
    Bin,
    Brand,
    Category,
    City,
    Customer,
    CustomerAddress,
    DeliverySlot,
    Offer,
    Permission,
    Pincode,
    Price,
    Product,
    ProductImage,
    ReturnPolicy,
    Role,
    RolePermission,
    Setting,
    Sku,
    Staff,
    StockBatch,
    StockLevel,
    StockMovement,
    TaxRate,
    Warehouse,
)
from app.services.returns_policy_service import ensure_policy_versions

_REPO_ROOT = Path(__file__).resolve().parents[3]
MASTER_JSON_PATH = _REPO_ROOT / "seed" / "master-data.json"
_EFFECTIVE_EPOCH = datetime(2026, 1, 1, 0, 0, tzinfo=UTC)


def to_paise(rupees: int | float | str | None) -> int:
    """Convert rupee values to exact integer paise (×100) without binary float drift."""
    if rupees is None:
        return 0
    dec = Decimal(str(rupees)) * 100
    if dec != dec.to_integral_value():
        raise ValueError(f"Rupee value {rupees!r} produces fractional paise ({dec})")
    val = int(dec)
    if val < 0:
        raise ValueError(f"Negative monetary amount not allowed: {rupees!r}")
    return val


def is_valid_ean13(barcode: str) -> bool:
    """Validate 13-digit EAN-13 check digit."""
    if len(barcode) != 13 or not barcode.isdigit():
        return False
    digits = [int(ch) for ch in barcode]
    weighted = sum(d if idx % 2 == 0 else d * 3 for idx, d in enumerate(digits[:12]))
    check = (10 - (weighted % 10)) % 10
    return digits[12] == check


def _parse_time(hhmm: str) -> time:
    parts = hhmm.split(":")
    return time(int(parts[0]), int(parts[1]))


def _parse_date(iso_str: str | None) -> date | None:
    if not iso_str:
        return None
    return date.fromisoformat(iso_str[:10])


def _warehouse_city_code(wh: dict[str, Any]) -> str:
    wh_id = str(wh["id"])
    if "-cbe-" in wh_id:
        return "cbe"
    if "-che-" in wh_id:
        return "che"
    if "-blr-" in wh_id:
        return "blr"
    if "-kochi-" in wh_id:
        return "kochi"
    return "cbe"


async def _upsert_returning_id(
    session: AsyncSession,
    table: Any,
    values: dict[str, Any],
    conflict_cols: list[str],
    update_cols: list[str],
) -> UUID:
    stmt = (
        pg_insert(table)
        .values(**values)
        .on_conflict_do_update(
            index_elements=conflict_cols,
            set_={col: getattr(pg_insert(table).excluded, col) for col in update_cols},
        )
        .returning(table.id)
    )
    res = await session.execute(stmt)
    return UUID(str(res.scalar_one()))


async def sync_permissions(session: AsyncSession) -> dict[str, int]:
    """Upsert roles, permissions and role grants from permission_matrix.py only.

    Touches no catalogue, price, stock, order or customer data.
    """
    role_ids: dict[str, UUID] = {}
    for rdef in ROLE_DEFS:
        rid = await _upsert_returning_id(
            session,
            Role,
            {
                "code": rdef.code,
                "label": rdef.label,
                "portal": rdef.portal,
                "tier": rdef.tier,
                "description": rdef.description,
            },
            ["code"],
            ["label", "portal", "tier", "description"],
        )
        role_ids[rdef.code] = rid

    perm_ids: dict[str, UUID] = {}
    for pdef in PERMISSION_DEFS:
        pid = await _upsert_returning_id(
            session,
            Permission,
            {
                "code": pdef.code,
                "module": pdef.module,
                "description": pdef.description,
                "locked": pdef.locked,
                "locked_reason": pdef.locked_reason,
            },
            ["code"],
            ["module", "description", "locked", "locked_reason"],
        )
        perm_ids[pdef.code] = pid

    expected_pairs: set[tuple[UUID, UUID]] = set()
    for r_code, grants in ROLE_GRANTS.items():
        for p_code, scope in grants.items():
            rid = role_ids[r_code]
            pid = perm_ids[p_code]
            expected_pairs.add((rid, pid))
            is_locked = (r_code, p_code) in LOCKED_ROLE_PAIRS
            stmt = (
                pg_insert(RolePermission)
                .values(role_id=rid, permission_id=pid, scope=scope, locked=is_locked)
                .on_conflict_do_update(
                    index_elements=["role_id", "permission_id"],
                    set_={"scope": scope, "locked": is_locked},
                )
            )
            await session.execute(stmt)

    # Remove any stale grants not in ROLE_GRANTS (e.g., customer rows or old scopes)
    existing_rps = (await session.execute(select(RolePermission))).scalars().all()
    stale_ids = [
        rp.id for rp in existing_rps if (rp.role_id, rp.permission_id) not in expected_pairs
    ]
    if stale_ids:
        await session.execute(delete(RolePermission).where(RolePermission.id.in_(stale_ids)))
    return {"roles": len(role_ids), "permissions": len(perm_ids), "grants": len(expected_pairs)}


async def load_master_data(
    session: AsyncSession,
    master_path: Path = MASTER_JSON_PATH,
) -> dict[str, int]:
    """Load seed/master-data.json into PostgreSQL inside the caller's active transaction."""
    data = json.loads(master_path.read_text(encoding="utf-8"))
    cat_block = data["catalogue"]
    loc_block = data["locations"]
    acct_block = data["accounts"]
    settings_block = data["settings"]

    # 1. Roles & Permissions (from single machine-readable source permission_matrix.py)
    await sync_permissions(session)

    # 2. Cities, Warehouses, Pincodes, Delivery Slots
    for c in loc_block["cities"]:
        await _upsert_returning_id(
            session,
            City,
            {
                "code": c["id"],
                "name": c["name"],
                "state": c["state"],
                "state_code": c["stateCode"],
                "languages": c.get("languages", ["en"]),
                "launched": bool(c.get("launched", False)),
            },
            ["code"],
            ["name", "state", "state_code", "languages", "launched"],
        )

    for w in loc_block["warehouses"]:
        await _upsert_returning_id(
            session,
            Warehouse,
            {
                "code": w["id"],
                "business_code": w["code"],
                "city_code": _warehouse_city_code(w),
                "name": w["name"],
                "city_label": w["city"],
                "gstin": "DEMO-GSTIN-HYPERMART",
                "same_day_cutoff": _parse_time(w.get("sameDayCutoff", "14:00")),
                "docks": int(w.get("docks", 8)),
                "total_aisles": int(w.get("totalAisles", 24)),
                "active": bool(w.get("active", True)),
            },
            ["code"],
            ["business_code", "city_code", "name", "city_label", "docks", "total_aisles", "active"],
        )

    for pc in loc_block["pincodes"]:
        await _upsert_returning_id(
            session,
            Pincode,
            {
                "pincode": pc["pincode"],
                "area": pc["area"],
                "city_code": pc["cityId"],
                "warehouse_code": pc.get("warehouseId"),
                "serviceable": bool(pc.get("serviceable", True)),
                "distance_band": pc.get("distanceBand", "A"),
                "same_day_fresh": bool(pc.get("sameDayFresh", True)),
                "cod_eligible": bool(pc.get("codEligible", pc.get("serviceable", False))),
            },
            ["pincode"],
            [
                "area",
                "city_code",
                "warehouse_code",
                "serviceable",
                "distance_band",
                "same_day_fresh",
                "cod_eligible",
            ],
        )

    # Single-warehouse setup: prune any non-Coimbatore pincodes/warehouses left from older seeds.
    await session.execute(
        delete(Pincode).where(
            Pincode.warehouse_code.is_not(None), Pincode.warehouse_code != "wh-cbe-01"
        )
    )
    await session.execute(delete(Warehouse).where(Warehouse.code != "wh-cbe-01"))

    for slot in loc_block["deliverySlots"]:
        await _upsert_returning_id(
            session,
            DeliverySlot,
            {
                "slot_code": slot["id"],
                "label": slot["label"],
                "from_time": _parse_time(slot["from"]),
                "to_time": _parse_time(slot["to"]),
                "same_day_allowed": bool(slot.get("sameDayAllowed", True)),
                "allowed_handling": slot.get("allowedHandling", ["standard"]),
                "capacity_per_warehouse": int(slot.get("capacityPerWarehouse", 200)),
            },
            ["slot_code"],
            ["label", "from_time", "to_time", "same_day_allowed", "allowed_handling"],
        )

    for extra_slot in (
        {
            "slot_code": "s-sub-05",
            "label": "5 AM – 7 AM",
            "from_time": _parse_time("05:00"),
            "to_time": _parse_time("07:00"),
            "same_day_allowed": False,
            "allowed_handling": ["ambient", "chilled", "fresh", "fragile"],
            "capacity_per_warehouse": 200,
            "slot_type": "subscription_morning",
            "vehicle_type": "bike",
        },
        {
            "slot_code": "s-van-10",
            "label": "10 AM – 1 PM (Van)",
            "from_time": _parse_time("10:00"),
            "to_time": _parse_time("13:00"),
            "same_day_allowed": True,
            "allowed_handling": [
                "heavy",
                "two_person",
                "restricted_flammable",
                "standard",
                "fragile",
            ],
            "capacity_per_warehouse": 40,
            "slot_type": "standard",
            "vehicle_type": "van",
        },
        {
            "slot_code": "s-van-16",
            "label": "4 PM – 7 PM (Van)",
            "from_time": _parse_time("16:00"),
            "to_time": _parse_time("19:00"),
            "same_day_allowed": True,
            "allowed_handling": [
                "heavy",
                "two_person",
                "restricted_flammable",
                "standard",
                "fragile",
            ],
            "capacity_per_warehouse": 40,
            "slot_type": "standard",
            "vehicle_type": "van",
        },
    ):
        await _upsert_returning_id(
            session,
            DeliverySlot,
            extra_slot,
            ["slot_code"],
            [
                "label",
                "from_time",
                "to_time",
                "same_day_allowed",
                "allowed_handling",
                "slot_type",
                "vehicle_type",
            ],
        )

    # 3. Return Policies, Tax Rates, Categories, Brands
    for rp in cat_block["returnPolicies"]:
        await _upsert_returning_id(
            session,
            ReturnPolicy,
            {
                "policy_code": rp["id"],
                "policy_type": rp["type"],
                "window_days": int(rp["windowDays"]),
                "window_hours": int(rp.get("windowHours", int(rp["windowDays"]) * 24)),
                "label": rp["label"],
                "conditions": rp.get("conditions", []),
                "evidence_required": rp.get("evidenceRequired", []),
                "refund_method": rp["refundMethod"],
                "version": int(rp.get("version", 1)),
            },
            ["policy_code"],
            [
                "policy_type",
                "window_days",
                "window_hours",
                "label",
                "conditions",
                "evidence_required",
                "refund_method",
                "version",
            ],
        )

    await ensure_policy_versions(session)

    seen_hsn: dict[str, int] = {}
    for p in cat_block["products"]:
        hsn = str(p.get("hsn") or "0000")
        seen_hsn[hsn] = int(p.get("gstRatePct", 0))
    for hsn_code, gst_pct in seen_hsn.items():
        half = gst_pct / 2.0
        await _upsert_returning_id(
            session,
            TaxRate,
            {
                "hsn_code": hsn_code,
                "gst_rate_pct": gst_pct,
                "cgst_pct": half,
                "sgst_pct": half,
                "igst_pct": float(gst_pct),
                "verified": False,
            },
            ["hsn_code"],
            ["gst_rate_pct", "cgst_pct", "sgst_pct", "igst_pct"],
        )

    for c in cat_block["categories"]:
        await _upsert_returning_id(
            session,
            Category,
            {
                "category_code": c["id"],
                "department": c["department"],
                "parent_code": c.get("parentId"),
                "name": c["name"],
                "slug": c["slug"],
                "return_policy_code": c["returnPolicyId"],
                "sort_order": int(c.get("sortOrder", 0)),
                "icon": c.get("icon", "Package"),
            },
            ["category_code"],
            ["department", "parent_code", "name", "slug", "return_policy_code", "sort_order"],
        )

    for b in cat_block["brands"]:
        await _upsert_returning_id(
            session,
            Brand,
            {
                "brand_code": b["id"],
                "name": b["name"],
                "departments": b.get("departments", []),
                "authorised_source": b.get("authorisedSource", "own_sourcing"),
            },
            ["brand_code"],
            ["name", "departments", "authorised_source"],
        )

    # 4. Products, Product Images, SKUs, Prices, Offers
    product_ids: dict[str, UUID] = {}
    for p in cat_block["products"]:
        pid_str = p["id"]
        try:
            pid_uuid = await _upsert_returning_id(
                session,
                Product,
                {
                    "product_code": pid_str,
                    "slug": p["slug"],
                    "name": p["name"],
                    "department": p["department"],
                    "category_code": p["categoryId"],
                    "brand_code": p["brandId"],
                    "return_policy_code": p["returnPolicyId"],
                    "hsn_code": str(p.get("hsn") or "0000"),
                    "description": p["description"],
                    "highlights": p.get("highlights", []),
                    "unit": p["unit"],
                    "gst_rate_pct": int(p.get("gstRatePct", 0)),
                    "handling": p.get("handling", []),
                    "cod_allowed": bool(p.get("codAllowed", True)),
                    "subscribable": bool(
                        p.get("attrs", {}).get("subscribable", False)
                        or (
                            p.get("department") == "food"
                            and p.get("attrs", {}).get("storage") in ("ambient", "chilled")
                        )
                    ),
                    "requires_serial": bool(
                        p.get("department") == "electronics"
                        or "high_value" in (p.get("handling") or [])
                    ),
                    "open_box_required": bool(
                        p.get("department") == "electronics"
                        or "high_value" in (p.get("handling") or [])
                    ),
                    "pack_photo_required": bool(
                        p.get("department") == "electronics"
                        or "high_value" in (p.get("handling") or [])
                        or "fragile" in (p.get("handling") or [])
                        or "glass" in (p.get("handling") or [])
                    ),
                    "max_qty_per_order": int(p.get("maxQtyPerOrder", 10)),
                    "tags": p.get("tags", []),
                    "attrs_json": p.get("attrs", {}),
                    "active": True,
                },
                ["product_code"],
                [
                    "slug",
                    "name",
                    "department",
                    "category_code",
                    "brand_code",
                    "return_policy_code",
                    "hsn_code",
                    "description",
                    "highlights",
                    "unit",
                    "gst_rate_pct",
                    "handling",
                    "cod_allowed",
                    "subscribable",
                    "requires_serial",
                    "open_box_required",
                    "pack_photo_required",
                    "max_qty_per_order",
                    "tags",
                    "attrs_json",
                    "active",
                ],
            )
        except Exception as exc:
            raise RuntimeError(f"Failed loading product {pid_str}: {exc}") from exc

        product_ids[pid_str] = pid_uuid
        await session.execute(
            text("DELETE FROM product_images WHERE product_id = :pid"),
            {"pid": pid_uuid},
        )
        for idx, img in enumerate(p.get("images", [])):
            session.add(
                ProductImage(
                    product_id=pid_uuid,
                    src=img["src"],
                    alt=img.get("alt", p["name"]),
                    sort_order=idx,
                    is_primary=(idx == 0),
                )
            )

    sku_ids_by_key: dict[str, UUID] = {}
    sku_seq_by_key: dict[str, int] = {}
    sold_by_weight_keys: set[str] = set()
    for idx, s in enumerate(cat_block["skus"], start=1):
        sku_code = s["skuCode"]
        sku_key = s["skuKey"]
        if not is_valid_ean13(str(s["barcode"])):
            raise ValueError(f"Invalid EAN-13 barcode {s['barcode']!r} on SKU {sku_code}")
        est_kg = s.get("estimatedWeightKg")
        est_grams = round(float(est_kg) * 1000) if est_kg is not None else None
        sid = await _upsert_returning_id(
            session,
            Sku,
            {
                "sku_code": sku_code,
                "sku_key": sku_key,
                "product_id": product_ids[s["productId"]],
                "variant_key": s["variantKey"],
                "sku_name": s["skuName"],
                "barcode": str(s["barcode"]),
                "sold_by_weight": bool(s.get("soldByWeight", False)),
                "estimated_weight_grams": est_grams,
                "serial_tracked": bool(s.get("serialTracked", False)),
                "attrs_json": {"image": s.get("image", ""), "seq": s.get("seq")},
                "active": True,
            },
            ["sku_code"],
            [
                "sku_key",
                "sku_name",
                "barcode",
                "sold_by_weight",
                "estimated_weight_grams",
                "serial_tracked",
                "attrs_json",
            ],
        )
        sku_ids_by_key[sku_key] = sid
        sku_seq_by_key[sku_key] = int(s.get("seq") or idx)
        if s.get("soldByWeight", False):
            sold_by_weight_keys.add(sku_key)

        price_paise = to_paise(s["price"])
        mrp_paise = max(price_paise, to_paise(s["mrp"]))
        member_paise = to_paise(s["memberPrice"]) if s.get("memberPrice") is not None else None
        await _upsert_returning_id(
            session,
            Price,
            {
                "sku_id": sid,
                "city_code": "cbe",
                "price_paise": price_paise,
                "mrp_paise": mrp_paise,
                "member_price_paise": member_paise,
                "effective_from": _EFFECTIVE_EPOCH,
                "effective_to": None,
            },
            ["sku_id", "city_code", "effective_from"],
            ["price_paise", "mrp_paise", "member_price_paise"],
        )

    for of in cat_block["offers"]:
        await _upsert_returning_id(
            session,
            Offer,
            {
                "offer_code": of["id"],
                "product_code": of["productId"],
                "city_codes": of.get("cityIds", ["cbe"]),
                "offer_type": of["type"],
                "label": of["label"],
                "discount_pct": int(of["discountPct"]),
                "member_extra_pct": int(of.get("memberExtraPct", 0)),
                "starts_at": datetime.fromisoformat(of["startsAt"].replace("Z", "+00:00")),
                "ends_at": datetime.fromisoformat(of["endsAt"].replace("Z", "+00:00")),
                "stock_limit": of.get("stockLimit"),
                "claimed_count": int(of.get("claimedCount", 0)),
                "per_customer_limit": of.get("perCustomerLimit"),
            },
            ["offer_code"],
            ["label", "discount_pct", "member_extra_pct", "starts_at", "ends_at", "claimed_count"],
        )

    # 5. Starting Inventory (Bins, StockLevels, StockBatches, Opening StockMovements)
    for row in data["startingInventory"]:
        sku_key = row["sku"]
        wh_code = row["warehouseId"]
        bin_id = await _upsert_returning_id(
            session,
            Bin,
            {
                "warehouse_code": wh_code,
                "bin_code": row["bin"],
                "aisle": row["aisle"],
                "zone": row["zone"],
            },
            ["warehouse_code", "bin_code"],
            ["aisle", "zone"],
        )
        sku_uuid = sku_ids_by_key[sku_key]
        scale = 1000 if sku_key in sold_by_weight_keys else 1
        level_id = await _upsert_returning_id(
            session,
            StockLevel,
            {
                "sku_id": sku_uuid,
                "warehouse_code": wh_code,
                "bin_id": bin_id,
                "on_hand": int(row["onHand"]) * scale,
                "reserved": int(row.get("reserved", 0)) * scale,
                "picked": int(row.get("picked", 0)) * scale,
                "packed": int(row.get("packed", 0)) * scale,
                "damaged": int(row.get("damaged", 0)) * scale,
                "reorder_level": int(row.get("reorderLevel", 10)) * scale,
            },
            ["sku_id", "warehouse_code"],
            ["bin_id", "on_hand", "reserved", "picked", "packed", "damaged", "reorder_level"],
        )
        if row.get("batchNo"):
            from datetime import timedelta as _td

            from app.core.time import today_ist as _today_ist

            exp_d = _parse_date(row.get("expiryDate"))
            if exp_d is not None and exp_d < _today_ist() + _td(days=90):
                exp_d = _today_ist() + _td(days=120)
            stmt_b = (
                pg_insert(StockBatch)
                .values(
                    stock_level_id=level_id,
                    batch_no=row["batchNo"],
                    mfg_date=_parse_date(row.get("mfgDate")),
                    expiry_date=exp_d,
                    qty=int(row["onHand"]) * scale,
                )
                .on_conflict_do_update(
                    index_elements=["stock_level_id", "batch_no"],
                    set_={
                        "qty": int(row["onHand"]) * scale,
                        "expiry_date": exp_d,
                    },
                )
            )
            await session.execute(stmt_b)

        mov_code = f"MOV-OPEN-{sku_seq_by_key[sku_key]:04d}"
        mov_stmt = (
            pg_insert(StockMovement)
            .values(
                movement_code=mov_code,
                source="real",
                warehouse_code=wh_code,
                sku_id=sku_uuid,
                qty=int(row["onHand"]) * scale,
                from_state="onHand",
                to_state="available",
                reason="received",
                reference_code="OPENING",
                actor_id="SYSTEM-SEED",
            )
            .on_conflict_do_nothing(index_elements=["movement_code"])
        )
        await session.execute(mov_stmt)

    # 6. Settings (COD maxOrderValue = NULL per DECISIONS §I)
    cod_rules = dict(settings_block["codRules"])
    cod_rules["maxOrderValuePaise"] = None
    settings_entries: list[tuple[str, str, Any]] = [
        ("operational", "json", settings_block["operational"]),
        ("delivery_rules", "json", settings_block["deliveryRules"]),
        ("cod_rules", "json", cod_rules),
        ("cod_max_order_paise", "nullable_int", None),
        ("order_change_rules", "json", settings_block["orderChangeRules"]),
        (
            "feature_switches",
            "json",
            {
                "rewardsMembershipAtLaunch": True,
                "occasionRentals": False,
                "giftWrap": True,
                "installationBooking": True,
            },
        ),
        (
            "phone_orders",
            "json",
            {
                "enabled": True,
                "number": "",
                "hours": "08:00-21:00",
                "otpTtlMinutes": 10,
                "otpMaxAttempts": 3,
                "otpLockMinutes": 15,
                "draftTtlMinutes": 30,
                "paymentLinkTtlMinutes": 120,
                "duplicateWindowMinutes": 120,
                "duplicateSimilarityPct": 60,
            },
        ),
    ]
    for s_key, s_type, s_val in settings_entries:
        await _upsert_returning_id(
            session,
            Setting,
            {"key": s_key, "value_type": s_type, "value_json": s_val, "updated_by": "SYSTEM-SEED"},
            ["key"],
            ["value_type", "value_json", "updated_by"],
        )

    # 7. Staff (NO credentials in Phase 2) & Customers (NO secrets)
    for st in acct_block["staff"]:
        await _upsert_returning_id(
            session,
            Staff,
            {
                "employee_id": st["employeeId"],
                "name": st["name"],
                "role_code": st["role"],
                "portal": st["portal"],
                "warehouse_code": st.get("warehouseId"),
                "active": bool(st.get("active", True)),
            },
            ["employee_id"],
            ["name", "role_code", "portal", "warehouse_code", "active"],
        )

    for cu in acct_block["customers"]:
        cid = await _upsert_returning_id(
            session,
            Customer,
            {
                "customer_code": cu["id"],
                "full_name": cu["name"],
                "phone_e164": cu["phone"],
                "email": cu.get("email"),
                "language": cu.get("language", "en"),
                "otp_verified": True,
                "is_member": bool(cu.get("isMember", False)),
                "member_since": _parse_date(cu.get("memberSince")),
                "cod_refusals": int(cu.get("codRefusals", 0)),
            },
            ["customer_code"],
            ["full_name", "phone_e164", "email", "is_member", "cod_refusals"],
        )
        default_addr_id = cu.get("defaultAddressId")
        for addr in cu.get("addresses", []):
            await _upsert_returning_id(
                session,
                CustomerAddress,
                {
                    "customer_id": cid,
                    "address_code": addr["id"],
                    "label": addr.get("label", "Home"),
                    "recipient_name": addr["name"],
                    "phone_e164": addr["phone"],
                    "line1": addr["line1"],
                    "line2": addr.get("line2"),
                    "landmark": addr.get("landmark"),
                    "area": addr["area"],
                    "city": addr["city"],
                    "state": addr["state"],
                    "pincode": addr["pincode"],
                    "access_json": addr.get("access"),
                    "is_default": addr["id"] == default_addr_id,
                },
                ["address_code"],
                ["label", "recipient_name", "line1", "area", "pincode", "is_default"],
            )

    return await get_seed_counts(session)


async def get_seed_counts(session: AsyncSession) -> dict[str, int]:
    """Return live database counts for verification."""
    counts: dict[str, int] = {}
    for key, model in [
        ("products", Product),
        ("skus", Sku),
        ("offers", Offer),
        ("pincodes", Pincode),
        ("staff", Staff),
        ("customers", Customer),
        ("roles", Role),
        ("permissions", Permission),
        ("prices", Price),
        ("product_images", ProductImage),
    ]:
        counts[key] = int(
            (await session.execute(select(func.count()).select_from(model))).scalar_one()
        )

    cbe_stock = await session.execute(
        select(func.count()).select_from(StockLevel).where(StockLevel.warehouse_code == "wh-cbe-01")
    )
    counts["coimbatore_stock_rows"] = int(cbe_stock.scalar_one())

    opening_movs = await session.execute(
        select(func.count())
        .select_from(StockMovement)
        .where(StockMovement.reference_code == "OPENING")
    )
    counts["opening_stock_movements"] = int(opening_movs.scalar_one())
    return counts


async def verify_master_data(
    session: AsyncSession, master_path: Path = MASTER_JSON_PATH
) -> tuple[bool, dict[str, Any]]:
    """Verify loaded PostgreSQL counts and invariants against seed/master-data.json."""
    data = json.loads(master_path.read_text(encoding="utf-8"))
    counts = await get_seed_counts(session)
    expected = {
        "products": len(data["catalogue"]["products"]),
        "skus": len(data["catalogue"]["skus"]),
        "coimbatore_stock_rows": len(data["startingInventory"]),
        "offers": len(data["catalogue"]["offers"]),
        "pincodes": len(data["locations"]["pincodes"]),
        "staff": len(data["accounts"]["staff"]),
        "customers": len(data["accounts"]["customers"]),
        "roles": len(ROLE_DEFS),
        "permissions": len(PERMISSION_DEFS),
    }

    seeded_cust_codes = [cu["id"] for cu in data["accounts"]["customers"]]
    seeded_customers = int(
        (
            await session.execute(
                select(func.count())
                .select_from(Customer)
                .where(Customer.customer_code.in_(seeded_cust_codes))
            )
        ).scalar_one()
    )
    counts["seeded_customers"] = seeded_customers

    info: dict[str, int] = {
        "dev_customers": max(0, counts.get("customers", 0) - seeded_customers),
    }
    for tbl in ("orders", "customer_addresses", "carts", "sessions"):
        cnt = await session.execute(text(f"SELECT COUNT(*) FROM {tbl}"))  # nosec B608
        info[tbl] = int(cnt.scalar_one())

    errors: list[str] = []
    for k, exp in expected.items():
        actual = seeded_customers if k == "customers" else counts.get(k)
        if actual != exp:
            errors.append(f"{k}: expected {exp}, got {actual}")

    # Invariants: every SKU has Coimbatore stock, valid barcode, price >= 0, product >= 1 image
    missing_stock = (
        (
            await session.execute(
                select(Sku.sku_code)
                .outerjoin(
                    StockLevel,
                    (StockLevel.sku_id == Sku.id) & (StockLevel.warehouse_code == "wh-cbe-01"),
                )
                .where(StockLevel.id.is_(None))
            )
        )
        .scalars()
        .all()
    )
    if missing_stock:
        errors.append(f"SKUs missing Coimbatore stock: {list(missing_stock)}")

    barcodes = (await session.execute(select(Sku.barcode))).scalars().all()
    if len(barcodes) != len(set(barcodes)) or any(not is_valid_ean13(b) for b in barcodes):
        errors.append("Invalid or duplicate EAN-13 barcode detected")

    bad_prices = (
        await session.execute(select(func.count()).select_from(Price).where(Price.price_paise < 0))
    ).scalar_one()
    if bad_prices > 0:
        errors.append(f"Negative prices found: {bad_prices}")

    prods_no_img = (
        (
            await session.execute(
                select(Product.product_code)
                .outerjoin(ProductImage, ProductImage.product_id == Product.id)
                .where(ProductImage.id.is_(None))
            )
        )
        .scalars()
        .all()
    )
    if prods_no_img:
        errors.append(f"Products missing images: {list(prods_no_img)}")

    return (
        len(errors) == 0,
        {"counts": counts, "expected": expected, "info": info, "errors": errors},
    )


async def verify_permissions_matrix(session: AsyncSession) -> tuple[bool, dict[str, Any]]:
    """Compare database roles, permissions, and grants with permission_matrix.py."""
    errors: list[str] = []

    db_roles = {r.code: r for r in (await session.scalars(select(Role))).all()}
    expected_roles = {r.code: r for r in ROLE_DEFS}
    if set(db_roles) != set(expected_roles):
        errors.append(
            f"Role set mismatch: missing={sorted(set(expected_roles) - set(db_roles))}, "
            f"extra={sorted(set(db_roles) - set(expected_roles))}"
        )

    db_perms = {p.code: p for p in (await session.scalars(select(Permission))).all()}
    expected_perms = {p.code: p for p in PERMISSION_DEFS}
    if set(db_perms) != set(expected_perms):
        errors.append(
            f"Permission set mismatch: missing={sorted(set(expected_perms) - set(db_perms))}, "
            f"extra={sorted(set(db_perms) - set(expected_perms))}"
        )
    else:
        for code, pdef in expected_perms.items():
            db_p = db_perms[code]
            if db_p.module != pdef.module or db_p.locked != pdef.locked:
                errors.append(
                    f"Permission '{code}' metadata mismatch "
                    f"(db=({db_p.module},{db_p.locked}), expected=({pdef.module},{pdef.locked}))"
                )

    role_by_id = {r.id: r.code for r in db_roles.values()}
    perm_by_id = {p.id: p.code for p in db_perms.values()}
    db_grants: dict[tuple[str, str], tuple[str, bool]] = {}
    for rp in (await session.scalars(select(RolePermission))).all():
        r_code = role_by_id.get(rp.role_id, "?")
        p_code = perm_by_id.get(rp.permission_id, "?")
        db_grants[(r_code, p_code)] = (rp.scope, rp.locked)

    expected_grants: dict[tuple[str, str], tuple[str, bool]] = {
        (r_code, p_code): (scope, (r_code, p_code) in LOCKED_ROLE_PAIRS)
        for r_code, grants in ROLE_GRANTS.items()
        for p_code, scope in grants.items()
    }

    if db_grants != expected_grants:
        missing = sorted(set(expected_grants) - set(db_grants))
        extra = sorted(set(db_grants) - set(expected_grants))
        changed = sorted(
            k for k in (set(expected_grants) & set(db_grants)) if expected_grants[k] != db_grants[k]
        )
        errors.append(f"Role grants mismatch: missing={missing}, extra={extra}, changed={changed}")

    return (
        len(errors) == 0,
        {
            "roles": len(db_roles),
            "permissions": len(db_perms),
            "grants": len(db_grants),
            "errors": errors,
        },
    )


async def run_sync_permissions() -> dict[str, int]:
    async with get_session_factory()() as session, session.begin():
        return await sync_permissions(session)


async def run_load_master() -> dict[str, int]:
    _ = get_settings()
    factory = get_session_factory()
    async with factory() as session, session.begin():
        return await load_master_data(session)


async def run_verify() -> tuple[bool, dict[str, Any]]:
    _ = get_settings()
    factory = get_session_factory()
    async with factory() as session:
        return await verify_master_data(session)


async def run_verify_permissions() -> tuple[bool, dict[str, Any]]:
    _ = get_settings()
    factory = get_session_factory()
    async with factory() as session:
        return await verify_permissions_matrix(session)
