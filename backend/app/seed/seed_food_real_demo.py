"""Seed realistic 40+ food products with batches, allergens, and 3 pinned customer addresses."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.time import today_ist
from app.db.session import get_session_factory
from app.models.catalogue import Category, Price, Product, Sku
from app.models.identity import Customer, CustomerAddress
from app.models.inventory import StockBatch, StockLevel
from app.services.distance_service import compute_and_save_address_distance

FOOD_CATALOG_EXTRA: list[tuple[str, str, str, int, list[str], str, str, list[str]]] = [
    (
        "p-food-101",
        "fresh-okra-500g",
        "Fresh Tender Okra (Bhindi)",
        4500,
        [],
        "ambient",
        "fresh",
        ["c-food-veg"],
    ),
    (
        "p-food-102",
        "red-onion-1kg",
        "Coimbatore Small Red Onion",
        5800,
        [],
        "ambient",
        "fresh",
        ["c-food-veg"],
    ),
    (
        "p-food-103",
        "ooty-carrot-500g",
        "Ooty Baby Carrots",
        4900,
        [],
        "chilled",
        "fresh",
        ["c-food-veg"],
    ),
    (
        "p-food-104",
        "green-beans-500g",
        "Fresh French Green Beans",
        5200,
        [],
        "chilled",
        "fresh",
        ["c-food-veg"],
    ),
    (
        "p-food-105",
        "cauliflower-1pc",
        "Fresh Cauliflower Florets",
        5500,
        [],
        "chilled",
        "fresh",
        ["c-food-veg"],
    ),
    (
        "p-food-106",
        "coriander-bunch",
        "Fresh Coriander Bunch",
        2000,
        [],
        "chilled",
        "fresh",
        ["c-food-veg"],
    ),
    (
        "p-food-107",
        "curry-leaves-pack",
        "Aromatic Curry Leaves",
        1500,
        [],
        "chilled",
        "fresh",
        ["c-food-veg"],
    ),
    (
        "p-food-108",
        "banana-robusta-1kg",
        "Robusta Bananas",
        6000,
        [],
        "ambient",
        "fresh",
        ["c-food-fruits"],
    ),
    (
        "p-food-109",
        "pomegranate-500g",
        "Ruby Pomegranate",
        12900,
        [],
        "chilled",
        "fresh",
        ["c-food-fruits"],
    ),
    (
        "p-food-110",
        "papaya-1pc",
        "Ripe Red Lady Papaya",
        7500,
        [],
        "ambient",
        "fresh",
        ["c-food-fruits"],
    ),
    (
        "p-food-111",
        "watermelon-1pc",
        "Sweet Kiran Watermelon",
        8900,
        [],
        "ambient",
        "fresh",
        ["c-food-fruits"],
    ),
    (
        "p-food-112",
        "guava-500g",
        "Fresh White Guava",
        5900,
        [],
        "ambient",
        "fresh",
        ["c-food-fruits"],
    ),
    (
        "p-food-113",
        "aavin-curd-400g",
        "Farm Fresh Thick Curd",
        4200,
        ["milk"],
        "chilled",
        "fresh",
        ["c-food-dairy"],
    ),
    (
        "p-food-114",
        "paneer-fresh-200g",
        "Malai Fresh Paneer",
        9500,
        ["milk"],
        "chilled",
        "fresh",
        ["c-food-dairy"],
    ),
    (
        "p-food-115",
        "butter-salted-100g",
        "Creamy Salted Butter",
        5800,
        ["milk"],
        "chilled",
        "shortLife",
        ["c-food-dairy"],
    ),
    (
        "p-food-116",
        "cheddar-slice-200g",
        "Cheddar Cheese Slices",
        14500,
        ["milk"],
        "chilled",
        "shortLife",
        ["c-food-dairy"],
    ),
    (
        "p-food-117",
        "farm-eggs-6pc",
        "Free-Range Brown Eggs (6 pcs)",
        7200,
        ["egg"],
        "chilled",
        "fresh",
        ["c-food-dairy"],
    ),
    (
        "p-food-118",
        "multigrain-bread-400g",
        "Artisan Multigrain Bread",
        6500,
        ["gluten", "soy"],
        "ambient",
        "shortLife",
        ["c-food-bakery"],
    ),
    (
        "p-food-119",
        "sourdough-loaf-450g",
        "Country Sourdough Loaf",
        14900,
        ["gluten"],
        "ambient",
        "shortLife",
        ["c-food-bakery"],
    ),
    (
        "p-food-120",
        "ragi-cookies-150g",
        "Roasted Ragi Millet Cookies",
        8500,
        ["gluten", "nuts"],
        "ambient",
        "shortLife",
        ["c-food-bakery"],
    ),
    (
        "p-food-121",
        "ponni-rice-5kg",
        "Aged Boiled Ponni Rice 5 kg",
        39500,
        [],
        "ambient",
        "shortLife",
        ["c-food-staples"],
    ),
    (
        "p-food-122",
        "toor-dal-1kg",
        "Unpolished Toor Dal 1 kg",
        16800,
        [],
        "ambient",
        "shortLife",
        ["c-food-staples"],
    ),
    (
        "p-food-123",
        "moong-dal-500g",
        "Yellow Moong Dal 500 g",
        8800,
        [],
        "ambient",
        "shortLife",
        ["c-food-staples"],
    ),
    (
        "p-food-124",
        "cold-pressed-gingelly-1l",
        "Cold-Pressed Gingelly Oil 1 L",
        36500,
        ["sesame"],
        "ambient",
        "shortLife",
        ["c-food-staples"],
    ),
    (
        "p-food-125",
        "jaggery-powder-500g",
        "Organic Palm Jaggery Powder",
        9200,
        [],
        "ambient",
        "shortLife",
        ["c-food-staples"],
    ),
    (
        "p-food-126",
        "turmeric-powder-200g",
        "Erode Pure Turmeric Powder",
        6800,
        [],
        "ambient",
        "shortLife",
        ["c-food-staples"],
    ),
    (
        "p-food-127",
        "sambar-masala-200g",
        "Kovai Homestyle Sambar Powder",
        9400,
        [],
        "ambient",
        "shortLife",
        ["c-food-staples"],
    ),
    (
        "p-food-128",
        "roasted-cashews-100g",
        "Salted Roasted Cashews",
        14500,
        ["nuts"],
        "ambient",
        "shortLife",
        ["c-food-snacks"],
    ),
    (
        "p-food-129",
        "banana-chips-150g",
        "Coconut Oil Nendran Chips",
        7900,
        [],
        "ambient",
        "shortLife",
        ["c-food-snacks"],
    ),
    (
        "p-food-130",
        "peanut-chikki-200g",
        "Kovilpatti Peanut Chikki",
        6900,
        ["peanuts"],
        "ambient",
        "shortLife",
        ["c-food-snacks"],
    ),
    (
        "p-food-131",
        "filter-coffee-200g",
        "Chikmagalur Filter Coffee",
        16500,
        [],
        "ambient",
        "shortLife",
        ["c-food-bev"],
    ),
    (
        "p-food-132",
        "masala-chai-250g",
        "Nilgiri Strong Dust Tea",
        12500,
        [],
        "ambient",
        "shortLife",
        ["c-food-bev"],
    ),
    (
        "p-food-133",
        "tender-coconut-water-200ml",
        "Chilled Tender Coconut Water",
        4500,
        [],
        "chilled",
        "shortLife",
        ["c-food-bev"],
    ),
    (
        "p-food-134",
        "frozen-green-peas-500g",
        "Flash-Frozen Green Peas",
        8500,
        [],
        "frozen",
        "shortLife",
        ["c-food-frozen"],
    ),
    (
        "p-food-135",
        "frozen-sweet-corn-500g",
        "Frozen Golden Sweet Corn",
        7900,
        [],
        "frozen",
        "shortLife",
        ["c-food-frozen"],
    ),
]


async def seed_food_real_in_session(db: AsyncSession) -> dict[str, Any]:
    """Ensure 40+ food products with batches, allergens, and 3 pinned customer addresses."""
    today = today_ist()
    now = datetime.now(UTC)

    fallback_cat = await db.scalar(select(Category).where(Category.department == "food").limit(1))
    cat_code = fallback_cat.category_code if fallback_cat else "c-food-01"
    ref_prod = await db.scalar(select(Product).where(Product.department == "food").limit(1))
    ref_brand = ref_prod.brand_code if ref_prod else "b-hm-fresh"
    ref_hsn = ref_prod.hsn_code if ref_prod else "0702"
    ref_rp = ref_prod.return_policy_code if ref_prod else "rp-food-01"

    created_products = 0
    for idx, (pcode, slug, name, price_paise, allergens, storage, comp_cls, _cats) in enumerate(
        FOOD_CATALOG_EXTRA
    ):
        prod = await db.scalar(select(Product).where(Product.product_code == pcode))
        if prod is None:
            handling = [storage] if storage in ("chilled", "frozen") else []
            prod = Product(
                product_code=pcode,
                slug=slug,
                name=name,
                department="food",
                category_code=cat_code,
                brand_code=ref_brand,
                description=f"{name} sourced fresh for Coimbatore deliveries.",
                unit="1 pack",
                gst_rate_pct=ref_prod.gst_rate_pct if ref_prod else 0,
                hsn_code=ref_hsn,
                return_policy_code=ref_rp,
                handling=handling,
                cod_allowed=True,
                subscribable=storage == "chilled",
                max_qty_per_order=10,
                active=True,
                status="active",
                attrs_json={
                    "department": "food",
                    "storage": storage,
                    "allergens": allergens,
                    "food": {
                        "storage": storage,
                        "complaintClass": comp_cls,
                        "typicalShelfLifeDays": 4 if comp_cls == "fresh" else 60,
                        "allergens": allergens,
                        "requiresExpiry": True,
                    },
                },
            )
            db.add(prod)
            await db.flush()
            created_products += 1

        sku_code = f"SKU-{pcode.upper()}"
        sku = await db.scalar(select(Sku).where(Sku.sku_code == sku_code))
        if sku is None:
            sku = Sku(
                product_id=prod.id,
                sku_code=sku_code,
                sku_key=sku_code,
                variant_key="default",
                sku_name=name,
                barcode=f"890999{idx:06d}",
                sold_by_weight=False,
                active=True,
            )
            db.add(sku)
            await db.flush()

        pr = await db.scalar(select(Price).where(Price.sku_id == sku.id, Price.city_code == "cbe"))
        if pr is None:
            db.add(
                Price(
                    sku_id=sku.id,
                    city_code="cbe",
                    mrp_paise=price_paise + 500,
                    price_paise=price_paise,
                    effective_from=now - timedelta(days=1),
                )
            )

        st = await db.scalar(
            select(StockLevel).where(
                StockLevel.sku_id == sku.id, StockLevel.warehouse_code == "wh-cbe-01"
            )
        )
        if st is None:
            st = StockLevel(
                sku_id=sku.id,
                warehouse_code="wh-cbe-01",
                on_hand=40,
                reserved=0,
            )
            db.add(st)
            await db.flush()

        existing_batch = await db.scalar(
            select(StockBatch).where(StockBatch.stock_level_id == st.id)
        )
        if existing_batch is None:
            # Active batch
            db.add(
                StockBatch(
                    stock_level_id=st.id,
                    batch_no=f"FR-{idx:03d}-A",
                    mfg_date=today - timedelta(days=2),
                    expiry_date=today + timedelta(days=14 if comp_cls == "fresh" else 60),
                    qty=30,
                    status="active",
                )
            )
            # Short-dated batch on every 5th item
            if idx % 5 == 0:
                db.add(
                    StockBatch(
                        stock_level_id=st.id,
                        batch_no=f"FR-{idx:03d}-SD",
                        mfg_date=today - timedelta(days=10),
                        expiry_date=today,
                        qty=5,
                        status="short_dated",
                    )
                )
            # Expired batch on every 7th item
            if idx % 7 == 0:
                db.add(
                    StockBatch(
                        stock_level_id=st.id,
                        batch_no=f"FR-{idx:03d}-EX",
                        mfg_date=today - timedelta(days=20),
                        expiry_date=today - timedelta(days=2),
                        qty=5,
                        status="expired",
                    )
                )

    # Seed 3 pinned addresses (~3 km, ~7 km, ~13 km from hub 11.0168, 76.9558)
    cust = await db.scalar(select(Customer).limit(1))
    addresses_seeded = 0
    if cust is not None:
        pins = [
            ("ADDR-FR-3KM", "Home", "RS Puram (~3km)", "641002", 11.0080, 76.9350),
            ("ADDR-FR-7KM", "Work", "Peelamedu (~7km)", "641004", 11.0310, 77.0020),
            ("ADDR-FR-13KM", "Other", "Saravanampatti (~13km)", "641035", 11.0800, 77.0220),
        ]
        for code, lbl, area, pin, lat, lng in pins:
            addr = await db.scalar(
                select(CustomerAddress).where(CustomerAddress.address_code == code)
            )
            if addr is None:
                addr = CustomerAddress(
                    customer_id=cust.id,
                    address_code=code,
                    label=lbl,
                    recipient_name=cust.full_name,
                    phone_e164=cust.phone_e164 or "+919876543210",
                    line1=f"12 Main Road, {area}",
                    area=area,
                    city="Coimbatore",
                    state="Tamil Nadu",
                    pincode=pin,
                    lat=lat,
                    lng=lng,
                    is_default=False,
                )
                await compute_and_save_address_distance(db, addr)
                db.add(addr)
                addresses_seeded += 1

    await db.commit()
    return {"createdFoodProducts": created_products, "pinnedAddresses": addresses_seeded}


async def run_seed(*, allow_dev: bool = False) -> dict[str, Any]:
    """Run Food Real demo seed (refuses dev DB unless allow_dev=True)."""
    settings = get_settings()
    if not allow_dev and settings.DATABASE_URL.rstrip("/").endswith("/hypermart"):
        raise RuntimeError("Refusing to seed demo data into dev hypermart DB")
    session_factory = get_session_factory()
    async with session_factory() as db:
        return await seed_food_real_in_session(db)
