from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models.catalogue import Offer, Price, Product, Sku
from app.models.identity import Customer, CustomerAddress
from app.models.inventory import StockLevel
from app.models.locations import Pincode, Warehouse
from app.models.shopping import Cart, CartItem
from app.schemas.line_options import normalize_grade, options_key_from
from app.services.compat_service import cart_compat
from app.services.pricing_engine import (
    compute_sku_price,
    get_effective_settings,
    max_weight_grams_for_product,
    quote_cart,
    validate_weight_grams,
)

DEFAULT_MAX_CART_LINES = 50


async def _get_or_create_cart(db: AsyncSession, customer_id: UUID) -> Cart:
    cart = await db.scalar(select(Cart).where(Cart.customer_id == customer_id))
    if cart is None:
        await db.execute(
            pg_insert(Cart)
            .values(customer_id=customer_id)
            .on_conflict_do_nothing(index_elements=["customer_id"])
        )
        cart = await db.scalar(select(Cart).where(Cart.customer_id == customer_id))
    assert cart is not None
    return cart


async def _resolve_cart_context(
    db: AsyncSession, customer_id: UUID, explicit_pincode: str | None
) -> tuple[str | None, str, str, bool]:
    """Return (pincode, city_code, warehouse_code, serviceable)."""
    pin_str = explicit_pincode
    if not pin_str:
        default_addr = await db.scalar(
            select(CustomerAddress)
            .where(CustomerAddress.customer_id == customer_id)
            .order_by(CustomerAddress.is_default.desc(), CustomerAddress.created_at.asc())
            .limit(1)
        )
        pin_str = default_addr.pincode if default_addr else "641004"

    pin = await db.scalar(select(Pincode).where(Pincode.pincode == pin_str.strip()))
    if pin is None or not pin.serviceable or not pin.warehouse_code:
        return pin_str, "cbe", "wh-cbe-01", False

    wh = await db.scalar(select(Warehouse).where(Warehouse.code == pin.warehouse_code))
    if wh is None or not wh.active:
        return pin_str, pin.city_code or "cbe", pin.warehouse_code, False

    return pin.pincode, pin.city_code or "cbe", pin.warehouse_code, True


async def build_cart_response(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer: Customer,
    pincode: str | None = None,
    at: datetime | None = None,
) -> dict[str, Any]:
    cart = await db.scalar(select(Cart).where(Cart.customer_id == customer.id))
    items = (
        (
            await db.scalars(
                select(CartItem).where(CartItem.cart_id == cart.id).order_by(CartItem.created_at)
            )
        ).all()
        if cart
        else []
    )
    resolved_pin, city_code, warehouse_code, serviceable = await _resolve_cart_context(
        db, customer.id, pincode
    )

    if not items:
        return {
            "pincode": resolved_pin,
            "cityCode": city_code,
            "warehouseCode": warehouse_code,
            "serviceable": serviceable,
            "lines": [],
            "summary": {
                "itemsTotalPaise": 0,
                "mrpTotalPaise": 0,
                "discountPaise": 0,
                "memberSavingPaise": 0,
                "deliveryFeePaise": 0,
                "coldChainFeePaise": 0,
                "heavyFeePaise": 0,
                "codFeePaise": 0,
                "giftWrapFeePaise": 0,
                "installationFeePaise": 0,
                "taxInclusivePaise": 0,
                "cgstPaise": 0,
                "sgstPaise": 0,
                "igstPaise": 0,
                "totalPaise": 0,
            },
            "hasIssues": False,
        }

    sku_ids = [it.sku_id for it in items]
    skus_by_id = {s.id: s for s in (await db.scalars(select(Sku).where(Sku.id.in_(sku_ids)))).all()}
    prod_ids = list({s.product_id for s in skus_by_id.values()})
    prods_by_id = {
        p.id: p for p in (await db.scalars(select(Product).where(Product.id.in_(prod_ids)))).all()
    }
    stocks = (
        await db.scalars(
            select(StockLevel).where(
                StockLevel.sku_id.in_(sku_ids),
                StockLevel.warehouse_code == warehouse_code,
            )
        )
    ).all()
    avail_by_sku = {
        st.sku_id: max(0, st.on_hand - st.reserved - st.picked - st.packed - st.damaged)
        for st in stocks
    }

    quote_lines: list[dict[str, Any]] = []
    item_by_key: dict[tuple[str, str], CartItem] = {}
    for it in items:
        sku = skus_by_id.get(it.sku_id)
        if sku is None:
            continue
        wg = (
            (it.weight_grams if it.weight_grams is not None else it.qty * 1000)
            if sku.sold_by_weight
            else None
        )
        quote_lines.append(
            {"skuCode": sku.sku_code, "qty": it.qty, "weightGrams": wg, "grade": it.grade}
        )
        item_by_key[(sku.sku_code, it.grade)] = it

    default_addr = await db.scalar(
        select(CustomerAddress)
        .where(CustomerAddress.customer_id == customer.id)
        .order_by(CustomerAddress.is_default.desc(), CustomerAddress.created_at.asc())
        .limit(1)
    )
    quoted = await quote_cart(
        db,
        redis,
        lines=quote_lines,
        pincode=resolved_pin if serviceable else None,
        city_code=city_code,
        is_member=customer.is_member,
        customer_id=customer.id,
        distance_km=default_addr.distance_km if default_addr else None,
        at=at,
    )

    has_issues = not serviceable
    enriched_lines: list[dict[str, Any]] = []
    for ql in quoted["lines"]:
        matched_item: CartItem | None = item_by_key.get((ql["skuCode"], "A"))
        if matched_item is None:
            sku_obj = next((s for s in skus_by_id.values() if s.sku_code == ql["skuCode"]), None)
            matched_item = next((x for x in items if sku_obj and x.sku_id == sku_obj.id), None)
        assert matched_item is not None
        sku = skus_by_id[matched_item.sku_id]
        prod = prods_by_id[sku.product_id]
        avail = avail_by_sku.get(sku.id, 0)
        if sku.sold_by_weight:
            wg = (
                matched_item.weight_grams
                if matched_item.weight_grams is not None
                else matched_item.qty * 1000
            )
            max_wg = max_weight_grams_for_product(prod)
            out_of_stock = avail < wg or avail == 0
            only_n_left = avail if 0 < avail <= 5000 else None
            max_qty_reached = wg >= max_wg
        else:
            max_wg = None
            out_of_stock = avail < matched_item.qty or avail == 0
            only_n_left = avail if 0 < avail <= 5 else None
            max_qty_reached = matched_item.qty >= prod.max_qty_per_order

        price_changed = (
            matched_item.added_unit_price_paise is not None
            and ql["unitFinalPricePaise"] != matched_item.added_unit_price_paise
        )
        offer_expired = (
            matched_item.added_offer_code is not None
            and ql["appliedOfferCode"] != matched_item.added_offer_code
        )

        if out_of_stock or not serviceable:
            has_issues = True

        enriched_lines.append(
            {
                **ql,
                "variantKey": sku.variant_key,
                "grade": matched_item.grade,
                "ripeness": matched_item.ripeness,
                "substitution": matched_item.substitution,
                "options": matched_item.options_json or {},
                "maxQtyPerOrder": prod.max_qty_per_order,
                "maxWeightGrams": max_wg,
                "flags": {
                    "outOfStock": out_of_stock,
                    "onlyNLeft": only_n_left,
                    "priceChanged": price_changed,
                    "offerExpired": offer_expired,
                    "maxQtyReached": max_qty_reached,
                    "notServiceable": not serviceable,
                },
            }
        )

    acks = {
        skus_by_id[i.sku_id].sku_code
        for i in items
        if i.compat_ack_other_device and i.sku_id in skus_by_id
    }
    fit = await cart_compat(db, customer, enriched_lines, acks)
    for ln in enriched_lines:
        if ln["skuCode"] in fit:
            ln["compat"] = fit[ln["skuCode"]]

    return {
        "pincode": resolved_pin,
        "cityCode": city_code,
        "warehouseCode": warehouse_code,
        "serviceable": serviceable,
        "lines": enriched_lines,
        "summary": quoted["summary"],
        "hasIssues": has_issues,
        "substitutionDefault": cart.substitution_default if cart else None,
        "preferredSlot": (
            {
                "slotCode": cart.preferred_slot_code,
                "slotDate": cart.preferred_slot_date.isoformat(),
            }
            if cart and cart.preferred_slot_code and cart.preferred_slot_date
            else None
        ),
    }


async def set_preferred_slot(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer: Customer,
    slot_code: str,
    slot_date: date,
    pincode: str | None = None,
) -> dict[str, Any]:
    cart = await _get_or_create_cart(db, customer.id)
    cart.preferred_slot_code = slot_code.strip()
    cart.preferred_slot_date = slot_date
    await db.commit()
    return await build_cart_response(db, redis, customer=customer, pincode=pincode)


async def patch_cart(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer: Customer,
    substitution_default: str | None = None,
    slot_code: str | None = None,
    slot_date: date | None = None,
    pincode: str | None = None,
) -> dict[str, Any]:
    cart = await _get_or_create_cart(db, customer.id)
    if substitution_default is not None:
        cart.substitution_default = substitution_default
    if slot_code is not None:
        cart.preferred_slot_code = slot_code.strip()
    if slot_date is not None:
        cart.preferred_slot_date = slot_date
    await db.commit()
    return await build_cart_response(db, redis, customer=customer, pincode=pincode)


async def _snapshot_unit_price(
    db: AsyncSession, *, sku: Sku, prod: Product, city_code: str, is_member: bool, grade: str
) -> tuple[int | None, str | None]:
    now = datetime.now(UTC)
    pr = await db.scalar(
        select(Price).where(
            Price.sku_id == sku.id,
            Price.city_code == city_code,
            Price.effective_from <= now,
            (Price.effective_to.is_(None) | (Price.effective_to > now)),
        )
    )
    if pr is None:
        return None, None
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
    res = compute_sku_price(
        prod, sku, pr, list(offers), city_code=city_code, is_member=is_member, at=now, grade=grade
    )
    return res.final_price_paise, (res.winning_offer.offer_code if res.winning_offer else None)


async def add_cart_item(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer: Customer,
    sku_code: str,
    qty: int = 1,
    weight_grams: int | None = None,
    grade: str = "A",
    ripeness: str | None = None,
    substitution: str | None = None,
    options: dict[str, Any] | None = None,
    pincode: str | None = None,
) -> dict[str, Any]:
    if qty <= 0:
        raise AppError(code="VALIDATION_ERROR", message="qty must be positive", http_status=422)

    norm_grade = normalize_grade(grade)
    opt_key = options_key_from(norm_grade, ripeness, substitution)

    sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code, Sku.active.is_(True)))
    if sku is None:
        raise AppError(code="NOT_FOUND", message=f"SKU '{sku_code}' not found", http_status=404)
    prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
    if prod is None or not prod.active or prod.status != "active":
        raise AppError(code="NOT_FOUND", message="Product unavailable", http_status=404)

    cart = await _get_or_create_cart(db, customer.id)
    existing_items = (await db.scalars(select(CartItem).where(CartItem.cart_id == cart.id))).all()
    existing = next(
        (x for x in existing_items if x.sku_id == sku.id and x.options_key == opt_key),
        None,
    )

    settings_map = await get_effective_settings(db, redis)
    max_lines = int(
        settings_map.get("cartRules", {}).get("maxLinesPerCart", DEFAULT_MAX_CART_LINES)
    )
    if existing is None and len(existing_items) >= max_lines:
        raise AppError(
            code="CART_LIMIT_EXCEEDED",
            message=f"Cart cannot contain more than {max_lines} distinct items",
            http_status=422,
        )

    if sku.sold_by_weight:
        add_g = weight_grams if weight_grams is not None else qty * 1000
        prev_g = (
            existing.weight_grams
            if existing and existing.weight_grams is not None
            else (existing.qty * 1000 if existing else 0)
        )
        new_wg: int | None = validate_weight_grams(prev_g + add_g, prod)
        new_qty = 1
    else:
        new_wg = None
        new_qty = (existing.qty if existing else 0) + qty
        if new_qty > prod.max_qty_per_order:
            raise AppError(
                code="CART_LIMIT_EXCEEDED",
                message=f"Maximum {prod.max_qty_per_order} units allowed per order for {prod.name}",
                http_status=422,
            )

    _, city_code, _, _ = await _resolve_cart_context(db, customer.id, pincode)
    snap_price, snap_offer = await _snapshot_unit_price(
        db,
        sku=sku,
        prod=prod,
        city_code=city_code,
        is_member=customer.is_member,
        grade=norm_grade,
    )

    if existing is None:
        db.add(
            CartItem(
                cart_id=cart.id,
                sku_id=sku.id,
                qty=new_qty,
                weight_grams=new_wg,
                grade=norm_grade,
                ripeness=ripeness,
                substitution=substitution,
                options_json=options or {},
                options_key=opt_key,
                added_unit_price_paise=snap_price,
                added_offer_code=snap_offer,
            )
        )
    else:
        existing.qty = new_qty
        existing.weight_grams = new_wg
        if existing.added_unit_price_paise is None:
            existing.added_unit_price_paise = snap_price
            existing.added_offer_code = snap_offer

    await db.commit()
    return await build_cart_response(db, redis, customer=customer, pincode=pincode)


async def update_cart_item(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer: Customer,
    sku_code: str,
    new_sku_code: str | None = None,
    qty: int = 1,
    weight_grams: int | None = None,
    grade: str = "A",
    ripeness: str | None = None,
    substitution: str | None = None,
    options: dict[str, Any] | None = None,
    pincode: str | None = None,
    compat_ack: bool | None = None,
    qty_given: bool = True,
) -> dict[str, Any]:
    if qty < 0 or (weight_grams is not None and weight_grams < 0):
        raise AppError(code="VALIDATION_ERROR", message="qty cannot be negative", http_status=422)
    sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
    if sku is None:
        raise AppError(code="NOT_FOUND", message="SKU not found", http_status=404)
    cart = await db.scalar(select(Cart).where(Cart.customer_id == customer.id))
    if cart is None:
        raise AppError(code="NOT_FOUND", message="Cart item not found", http_status=404)

    norm_grade = normalize_grade(grade)
    item = await db.scalar(
        select(CartItem).where(
            CartItem.cart_id == cart.id, CartItem.sku_id == sku.id, CartItem.grade == norm_grade
        )
    )
    if item is None:
        item = await db.scalar(
            select(CartItem).where(CartItem.cart_id == cart.id, CartItem.sku_id == sku.id)
        )
    if item is None:
        raise AppError(code="NOT_FOUND", message="Cart item not found", http_status=404)

    if ripeness is not None:
        item.ripeness = ripeness
    if substitution is not None:
        item.substitution = substitution
    if options is not None:
        item.options_json = options
    item.options_key = options_key_from(item.grade, item.ripeness, item.substitution)

    if compat_ack is not None:
        item.compat_ack_other_device = compat_ack

    target_sku = sku
    if new_sku_code and new_sku_code != sku_code:
        new_sku = await db.scalar(
            select(Sku).where(Sku.sku_code == new_sku_code, Sku.active.is_(True))
        )
        if new_sku is None:
            raise AppError(code="NOT_FOUND", message="New SKU not found", http_status=404)
        if new_sku.product_id != sku.product_id:
            raise AppError(
                code="VALIDATION_ERROR",
                message="New SKU must belong to the same product",
                http_status=422,
            )
        target_sku = new_sku

    if not qty_given and weight_grams is None:
        target_qty = item.qty
        target_wg = item.weight_grams
    elif qty == 0 or weight_grams == 0:
        await db.delete(item)
        await db.commit()
        return await build_cart_response(db, redis, customer=customer, pincode=pincode)
    elif target_sku.sold_by_weight:
        prod = await db.scalar(select(Product).where(Product.id == target_sku.product_id))
        assert prod is not None
        target_g = weight_grams if weight_grams is not None else qty * 1000
        target_wg = validate_weight_grams(target_g, prod)
        target_qty = 1
    else:
        prod = await db.scalar(select(Product).where(Product.id == target_sku.product_id))
        if prod and qty > prod.max_qty_per_order:
            raise AppError(
                code="CART_LIMIT_EXCEEDED",
                message=f"Maximum {prod.max_qty_per_order} units allowed per order",
                http_status=422,
            )
        target_qty = qty
        target_wg = None

    if target_sku.id != sku.id:
        prod = await db.scalar(select(Product).where(Product.id == target_sku.product_id))
        if prod is None or not prod.active or prod.status != "active":
            raise AppError(code="NOT_FOUND", message="Product unavailable", http_status=404)
        _, city_code, warehouse_code, _ = await _resolve_cart_context(db, customer.id, pincode)
        stock = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == target_sku.id,
                StockLevel.warehouse_code == warehouse_code,
            )
        )
        avail = max(0, (stock.on_hand - stock.reserved)) if stock else 0
        needed = target_wg if (target_sku.sold_by_weight and target_wg is not None) else target_qty
        if avail < needed or avail == 0:
            raise AppError(
                code="OUT_OF_STOCK",
                message="Selected variant is out of stock",
                http_status=422,
            )
        snap_price, snap_offer = await _snapshot_unit_price(
            db,
            sku=target_sku,
            prod=prod,
            city_code=city_code,
            is_member=customer.is_member,
            grade=grade,
        )
        existing_target = await db.scalar(
            select(CartItem).where(
                CartItem.cart_id == cart.id,
                CartItem.sku_id == target_sku.id,
                CartItem.grade == grade,
            )
        )
        if existing_target is not None:
            merged_qty = existing_target.qty + target_qty
            if prod and merged_qty > prod.max_qty_per_order:
                raise AppError(
                    code="CART_LIMIT_EXCEEDED",
                    message=f"Maximum {prod.max_qty_per_order} units allowed per order",
                    http_status=422,
                )
            existing_target.qty = merged_qty
            existing_target.weight_grams = target_wg
            existing_target.added_unit_price_paise = snap_price
            existing_target.added_offer_code = snap_offer
            await db.delete(item)
        else:
            item.sku_id = target_sku.id
            item.qty = target_qty
            item.weight_grams = target_wg
            item.added_unit_price_paise = snap_price
            item.added_offer_code = snap_offer
    else:
        item.qty = target_qty
        item.weight_grams = target_wg

    await db.commit()
    return await build_cart_response(db, redis, customer=customer, pincode=pincode)


async def remove_cart_item(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer: Customer,
    sku_code: str,
    grade: str = "A",
    pincode: str | None = None,
) -> dict[str, Any]:
    sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
    cart = await db.scalar(select(Cart).where(Cart.customer_id == customer.id))
    if sku and cart:
        await db.execute(
            delete(CartItem).where(
                CartItem.cart_id == cart.id, CartItem.sku_id == sku.id, CartItem.grade == grade
            )
        )
        await db.commit()
    return await build_cart_response(db, redis, customer=customer, pincode=pincode)


async def clear_cart(db: AsyncSession, *, customer_id: UUID) -> dict[str, Any]:
    cart = await db.scalar(select(Cart).where(Cart.customer_id == customer_id))
    if cart:
        await db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
        await db.commit()
    return {"cleared": True}


async def merge_guest_cart(
    db: AsyncSession,
    redis: Redis | None,
    *,
    customer: Customer,
    guest_lines: list[dict[str, Any]],
    pincode: str | None = None,
) -> dict[str, Any]:
    cart = await _get_or_create_cart(db, customer.id)
    _, city_code, warehouse_code, _ = await _resolve_cart_context(db, customer.id, pincode)
    settings_map = await get_effective_settings(db, redis)
    max_lines = int(
        settings_map.get("cartRules", {}).get("maxLinesPerCart", DEFAULT_MAX_CART_LINES)
    )

    existing_items = list(
        (await db.scalars(select(CartItem).where(CartItem.cart_id == cart.id))).all()
    )
    changes: list[dict[str, Any]] = []

    for gl in guest_lines:
        sku_code = str(gl["skuCode"])
        req_qty = int(gl["qty"])
        grade = str(gl.get("grade") or "A")
        if req_qty <= 0:
            continue

        sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code, Sku.active.is_(True)))
        if sku is None:
            changes.append({"skuCode": sku_code, "action": "skipped", "reason": "not_found"})
            continue
        prod = await db.scalar(select(Product).where(Product.id == sku.product_id))
        if prod is None or not prod.active or prod.status != "active":
            changes.append({"skuCode": sku_code, "action": "skipped", "reason": "unavailable"})
            continue

        st = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == sku.id, StockLevel.warehouse_code == warehouse_code
            )
        )
        avail = max(0, st.on_hand - st.reserved - st.picked - st.packed - st.damaged) if st else 0
        existing = next(
            (x for x in existing_items if x.sku_id == sku.id and x.grade == grade), None
        )
        if existing is None and len(existing_items) >= max_lines:
            changes.append({"skuCode": sku_code, "action": "skipped", "reason": "cart_full"})
            continue

        if sku.sold_by_weight:
            req_g = int(gl["weightGrams"]) if gl.get("weightGrams") is not None else req_qty * 1000
            prev_g = (
                existing.weight_grams
                if existing and existing.weight_grams is not None
                else (existing.qty * 1000 if existing else 0)
            )
            combined_g = prev_g + req_g
            cap_g = min(max_weight_grams_for_product(prod), avail) if avail > 0 else 0
            final_g = min(combined_g, cap_g)
            final_g = (final_g // 250) * 250
            if final_g <= 0:
                changes.append({"skuCode": sku_code, "action": "skipped", "reason": "out_of_stock"})
                continue
            if final_g < combined_g:
                changes.append(
                    {
                        "skuCode": sku_code,
                        "action": "capped",
                        "requested": combined_g,
                        "applied": final_g,
                    }
                )
            else:
                changes.append({"skuCode": sku_code, "action": "merged", "applied": final_g})
            snap_price, snap_offer = await _snapshot_unit_price(
                db,
                sku=sku,
                prod=prod,
                city_code=city_code,
                is_member=customer.is_member,
                grade=grade,
            )
            if existing is None:
                new_row = CartItem(
                    cart_id=cart.id,
                    sku_id=sku.id,
                    qty=1,
                    weight_grams=final_g,
                    grade=grade,
                    added_unit_price_paise=snap_price,
                    added_offer_code=snap_offer,
                )
                db.add(new_row)
                existing_items.append(new_row)
            else:
                existing.qty = 1
                existing.weight_grams = final_g
            continue

        combined = (existing.qty if existing else 0) + req_qty
        cap = min(prod.max_qty_per_order, avail) if avail > 0 else 0
        final_qty = min(combined, cap)
        if final_qty <= 0:
            changes.append({"skuCode": sku_code, "action": "skipped", "reason": "out_of_stock"})
            continue

        if final_qty < combined:
            changes.append(
                {
                    "skuCode": sku_code,
                    "action": "capped",
                    "requested": combined,
                    "applied": final_qty,
                }
            )
        else:
            changes.append({"skuCode": sku_code, "action": "merged", "applied": final_qty})

        snap_price, snap_offer = await _snapshot_unit_price(
            db, sku=sku, prod=prod, city_code=city_code, is_member=customer.is_member, grade=grade
        )
        if existing is None:
            new_row = CartItem(
                cart_id=cart.id,
                sku_id=sku.id,
                qty=final_qty,
                grade=grade,
                added_unit_price_paise=snap_price,
                added_offer_code=snap_offer,
            )
            db.add(new_row)
            existing_items.append(new_row)
        else:
            existing.qty = final_qty

    await db.commit()
    cart_data = await build_cart_response(db, redis, customer=customer, pincode=pincode)
    return {"cart": cart_data, "changes": changes}
