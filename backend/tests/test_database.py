import asyncio
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, date, datetime
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import asyncpg
import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError, ProgrammingError
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

import app.models  # noqa: F401
from app.core.config import get_settings
from app.core.ids import next_business_code, next_order_code
from app.db.base import Base
from app.models import (
    AuditLog,
    Customer,
    Order,
    OrderStatusHistory,
    Price,
    Product,
    Sku,
    Staff,
    StockLevel,
    StockMovement,
    WalletLedger,
)
from app.repositories.base import BaseRepository
from app.seed.dev_credentials import run_dev_credentials
from app.seed.load_master import load_master_data, run_load_master, to_paise, verify_master_data

_BACKEND_DIR = Path(__file__).resolve().parents[1]


def _replace_db(dsn: str, db_name: str) -> str:
    parts = urlsplit(dsn)
    return urlunsplit((parts.scheme, parts.netloc, f"/{db_name}", parts.query, parts.fragment))


def _asyncpg_dsn(dsn: str) -> str:
    return dsn.replace("postgresql+asyncpg://", "postgresql://", 1)


async def _ensure_test_db() -> tuple[str, str]:
    settings = get_settings()
    owner_test_url = _replace_db(settings.migration_database_url, "hypermart_test")
    app_test_url = _replace_db(settings.DATABASE_URL, "hypermart_test")
    admin_url = _asyncpg_dsn(_replace_db(settings.migration_database_url, "postgres"))

    conn = await asyncpg.connect(admin_url)
    try:
        exists = await conn.fetchval("SELECT 1 FROM pg_database WHERE datname = 'hypermart_test'")
        if not exists:
            await conn.execute("CREATE DATABASE hypermart_test OWNER hypermart")
    finally:
        await conn.close()
    return owner_test_url, app_test_url


@pytest.fixture(scope="module")
def test_db_urls() -> Iterator[tuple[str, str]]:
    owner_url, app_url = asyncio.run(_ensure_test_db())
    cfg = Config(str(_BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("path_separator", "os")
    cfg.set_main_option("script_location", str(_BACKEND_DIR / "migrations"))

    prev_mig = get_settings().MIGRATION_DATABASE_URL
    get_settings().MIGRATION_DATABASE_URL = owner_url
    try:
        # Prove clean downgrade + upgrade head on dedicated test database
        command.downgrade(cfg, "base")
        command.upgrade(cfg, "head")
    finally:
        get_settings().MIGRATION_DATABASE_URL = prev_mig

    yield owner_url, app_url

    async def _reseed() -> None:
        from app.db.session import close_connections

        try:
            await run_load_master()
            await run_dev_credentials()
        finally:
            await close_connections()

    asyncio.run(_reseed())


@pytest.fixture
async def owner_engine(test_db_urls: tuple[str, str]) -> AsyncIterator[AsyncEngine]:
    eng = create_async_engine(test_db_urls[0], pool_pre_ping=True)
    try:
        yield eng
    finally:
        await eng.dispose()


@pytest.fixture
async def app_engine(test_db_urls: tuple[str, str]) -> AsyncIterator[AsyncEngine]:
    eng = create_async_engine(test_db_urls[1], pool_pre_ping=True)
    try:
        yield eng
    finally:
        await eng.dispose()


async def test_models_match_migrations_no_autogenerate_diff(owner_engine: AsyncEngine) -> None:
    def _check_diff(sync_conn: object) -> list[object]:
        ctx = MigrationContext.configure(sync_conn)  # type: ignore[arg-type]
        return list(compare_metadata(ctx, Base.metadata))

    async with owner_engine.connect() as conn:
        diffs = await conn.run_sync(_check_diff)
    assert diffs == []


async def test_seed_idempotent_paise_conversion_and_repo(owner_engine: AsyncEngine) -> None:
    factory = async_sessionmaker(owner_engine, class_=AsyncSession, expire_on_commit=False)

    async with factory() as session, session.begin():
        counts_1 = await load_master_data(session)
    async with factory() as session, session.begin():
        counts_2 = await load_master_data(session)

    assert counts_1 == counts_2
    assert counts_1["products"] == 33
    assert counts_1["skus"] == 126
    assert counts_1["coimbatore_stock_rows"] == 126
    assert counts_1["opening_stock_movements"] == 126

    async with factory() as session:
        ok, report = await verify_master_data(session)
        assert ok, f"Verification failed: {report}"

        # Check rupee -> paise conversion on seeded Fresh Tomatoes & Aashirvaad Atta
        tomato_sku = (
            await session.execute(select(Sku).where(Sku.sku_code == "HM-PFOOD001-DEF"))
        ).scalar_one()
        tomato_price = (
            await session.execute(select(Price).where(Price.sku_id == tomato_sku.id))
        ).scalar_one()
        assert tomato_price.price_paise == to_paise(40) == 4000
        assert tomato_price.mrp_paise == to_paise(50) == 5000

        prod_repo = BaseRepository(session, Product)
        atta = await prod_repo.get_by_code("product_code", "p-food-004")
        assert atta is not None
        items, total = await prod_repo.list_paginated(limit=10, offset=0)
        assert total == 33
        assert len(items) == 10


async def test_constraints_enforced(app_engine: AsyncEngine) -> None:
    factory = async_sessionmaker(app_engine, class_=AsyncSession, expire_on_commit=False)

    # Ensure master data is seeded for FK tests
    async with factory() as session, session.begin():
        await load_master_data(session)

    # 1. Stock constraint: on_hand < reserved + picked + packed + damaged fails
    async with factory() as session:
        sku = (await session.execute(select(Sku).limit(1))).scalar_one()
        level = (
            await session.execute(select(StockLevel).where(StockLevel.sku_id == sku.id))
        ).scalar_one()
        with pytest.raises(IntegrityError):
            level.reserved = level.on_hand + 1
            await session.commit()
        await session.rollback()

    # 2. Duplicate employee_id fails
    async with factory() as session:
        with pytest.raises(IntegrityError):
            session.add(
                Staff(
                    employee_id="ADM-001",
                    name="Dup Admin",
                    role_code="super_admin",
                    portal="admin",
                )
            )
            await session.commit()
        await session.rollback()

    # 3. Duplicate barcode fails
    async with factory() as session:
        prod = (await session.execute(select(Product).limit(1))).scalar_one()
        with pytest.raises(IntegrityError):
            session.add(
                Sku(
                    sku_code="HM-DUP-SKU",
                    sku_key="dup:key",
                    product_id=prod.id,
                    variant_key="dup-var",
                    sku_name="Dup SKU",
                    barcode="8900000000012",
                )
            )
            await session.commit()
        await session.rollback()

    # 4. Invalid status violates CHECK constraint
    async with factory() as session:
        cust = (await session.execute(select(Customer).limit(1))).scalar_one()
        with pytest.raises(IntegrityError):
            session.add(
                Order(
                    order_code="HM-999999-9999",
                    customer_id=cust.id,
                    customer_name=cust.full_name,
                    customer_phone=cust.phone_e164,
                    address_snapshot={"pincode": "641004"},
                    city_code="cbe",
                    warehouse_code="wh-cbe-01",
                    slot_date=date(2026, 12, 15),
                    slot_code="s-09",
                    payment_method="upi",
                    payment_status="successful",
                    status="invalid_status_here",
                    items_total_paise=1000,
                    payable_paise=1000,
                    final_payable_paise=1000,
                )
            )
            await session.commit()
        await session.rollback()

    # 5. Foreign key RESTRICT blocks deleting a referenced product
    async with factory() as session:
        prod = (await session.execute(select(Product).limit(1))).scalar_one()
        with pytest.raises(IntegrityError):
            await session.delete(prod)
            await session.commit()
        await session.rollback()


async def test_append_only_tables_and_app_role_privileges(app_engine: AsyncEngine) -> None:
    factory = async_sessionmaker(app_engine, class_=AsyncSession, expire_on_commit=False)

    # Seed so customer, order, sku exist
    async with factory() as session, session.begin():
        await load_master_data(session)

    async with factory() as session, session.begin():
        cust = (await session.execute(select(Customer).limit(1))).scalar_one()
        sku = (await session.execute(select(Sku).limit(1))).scalar_one()
        ord_row = Order(
            order_code="HM-261215-7777",
            customer_id=cust.id,
            customer_name=cust.full_name,
            customer_phone=cust.phone_e164,
            address_snapshot={"pincode": "641004"},
            city_code="cbe",
            warehouse_code="wh-cbe-01",
            slot_date=date(2026, 12, 15),
            slot_code="s-09",
            payment_method="upi",
            payment_status="successful",
            status="confirmed",
            items_total_paise=1000,
            payable_paise=1000,
            final_payable_paise=1000,
        )
        session.add(ord_row)
        await session.flush()

        session.add(
            AuditLog(
                audit_code="AUD-TEST-0001",
                actor_id="ADM-001",
                actor_role="super_admin",
                action="test",
                entity="order",
                entity_code=ord_row.order_code,
            )
        )
        session.add(
            StockMovement(
                movement_code="MOV-TEST-0001",
                warehouse_code="wh-cbe-01",
                sku_id=sku.id,
                qty=1,
                from_state="available",
                to_state="reserved",
                reason="reserved",
                reference_code=ord_row.order_code,
                actor_id="SYSTEM",
            )
        )
        session.add(
            OrderStatusHistory(
                order_id=ord_row.id,
                from_status="placed",
                to_status="confirmed",
                actor_id="SYSTEM",
                actor_role="system",
            )
        )
        session.add(
            WalletLedger(
                customer_id=cust.id,
                delta_paise=500,
                reason="Test credit",
                reference_code=ord_row.order_code,
            )
        )

    # Every UPDATE and DELETE on append-only tables must fail as hypermart_app
    for stmt_sql in [
        "UPDATE audit_log SET reason = 'tampered' WHERE audit_code = 'AUD-TEST-0001'",
        "DELETE FROM audit_log WHERE audit_code = 'AUD-TEST-0001'",
        "UPDATE stock_movements SET qty = 999 WHERE movement_code = 'MOV-TEST-0001'",
        "DELETE FROM stock_movements WHERE movement_code = 'MOV-TEST-0001'",
        "UPDATE order_status_history SET note = 'tampered'",
        "DELETE FROM order_status_history",
        "UPDATE wallet_ledger SET delta_paise = 999999",
        "DELETE FROM wallet_ledger",
    ]:
        async with factory() as session:
            with pytest.raises(ProgrammingError):
                await session.execute(text(stmt_sql))
                await session.commit()
            await session.rollback()

    # hypermart_app cannot CREATE or DROP tables
    for ddl_sql in ["CREATE TABLE illegal_tbl (id int)", "DROP TABLE settings"]:
        async with factory() as session:
            with pytest.raises(ProgrammingError):
                await session.execute(text(ddl_sql))
                await session.commit()
            await session.rollback()


async def test_concurrent_business_codes_unique_and_consecutive(app_engine: AsyncEngine) -> None:
    factory = async_sessionmaker(app_engine, class_=AsyncSession, expire_on_commit=False)
    target = datetime(2026, 12, 20, tzinfo=UTC).date()

    async def _alloc_order() -> str:
        async with factory() as session, session.begin():
            return await next_order_code(session, target)

    order_codes = await asyncio.gather(*[_alloc_order() for _ in range(50)])
    assert len(set(order_codes)) == 50
    seqs = sorted(int(c.split("-")[-1]) for c in order_codes)
    assert seqs == list(range(seqs[0], seqs[0] + 50))

    async def _alloc_pref(prefix: str) -> str:
        async with factory() as session, session.begin():
            return await next_business_code(session, prefix)

    pay_codes = await asyncio.gather(*[_alloc_pref("PAY") for _ in range(10)])
    ref_codes = await asyncio.gather(*[_alloc_pref("REF") for _ in range(10)])
    assert len(set(pay_codes)) == 10
    assert len(set(ref_codes)) == 10
