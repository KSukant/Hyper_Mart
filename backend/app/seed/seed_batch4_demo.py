"""Idempotent Batch 4 demo seeder (Makers, Q&A, sample profiles/feedback)."""

from __future__ import annotations

import asyncio

from sqlalchemy import select

from app.db.session import get_session_factory
from app.models.batch4 import Maker, ProductQuestion
from app.models.catalogue import Product


async def seed_batch4_demo() -> dict[str, int]:
    factory = get_session_factory()
    async with factory() as db:
        makers_created = 0
        qa_created = 0

        maker_specs = [
            {
                "code": "MK-CBE-01",
                "name": "Pollachi Sun Farms",
                "location": "Pollachi, Coimbatore",
                "story": (
                    "Single-estate cold-pressed oils and farm-fresh produce harvested within "
                    "12 hours of dispatch."
                ),
                "founded_year": 2016,
                "certs": ["FSSAI", "Organic India"],
            },
            {
                "code": "MK-CBE-02",
                "name": "Nilgiri Botanicals",
                "location": "Coonoor, Nilgiris",
                "story": (
                    "Small-batch dermatologically tested skincare crafted with Nilgiri "
                    "botanical extracts."
                ),
                "founded_year": 2019,
                "certs": ["Cruelty-Free", "Dermatologically Tested"],
            },
        ]

        first_maker: Maker | None = None
        for spec in maker_specs:
            existing = await db.scalar(select(Maker).where(Maker.code == spec["code"]))
            if existing is None:
                m = Maker(
                    code=spec["code"],
                    name=spec["name"],
                    location=spec["location"],
                    story=spec["story"],
                    founded_year=spec["founded_year"],
                    certs_json=spec["certs"],
                    active=True,
                )
                db.add(m)
                await db.flush()
                makers_created += 1
                if first_maker is None:
                    first_maker = m
            elif first_maker is None:
                first_maker = existing

        if first_maker is not None:
            food_prod = await db.scalar(
                select(Product)
                .where(Product.department == "food", Product.active.is_(True))
                .limit(1)
            )
            if food_prod is not None:
                if food_prod.maker_id is None:
                    food_prod.maker_id = first_maker.id
                existing_q = await db.scalar(
                    select(ProductQuestion)
                    .where(ProductQuestion.product_id == food_prod.id)
                    .limit(1)
                )
                if existing_q is None:
                    db.add(
                        ProductQuestion(
                            product_id=food_prod.id,
                            question="How fresh is each batch when delivered?",
                            answer=(
                                "Harvested and packed at Coimbatore DC within 24 hours with a "
                                "freshness grade photo."
                            ),
                            answered_by_staff_id="ADM-001",
                            is_public=True,
                            helpful_count=4,
                        )
                    )
                    qa_created += 1

        await db.commit()
        return {"makersCreated": makers_created, "qaCreated": qa_created}


def main() -> None:
    res = asyncio.run(seed_batch4_demo())
    print(f"Batch 4 demo seed complete: {res}")


if __name__ == "__main__":
    main()
