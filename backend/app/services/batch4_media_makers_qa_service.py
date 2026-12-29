from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models.batch4 import Maker, ProductMedia, ProductQuestion
from app.models.catalogue import Product
from app.models.support import SupportCase
from app.services.storage_service import media_url


class MakerIn(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)
    name: str = Field(..., min_length=2, max_length=160)
    location: str = Field(..., min_length=2, max_length=160)
    story: str = Field(default="", max_length=4000)
    foundedYear: int | None = Field(default=None, ge=1800, le=2100)
    photoKey: str | None = Field(default=None, max_length=500)
    certs: list[str] = Field(default_factory=list, max_length=12)
    active: bool = True


class MakerPatchIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    location: str | None = Field(default=None, min_length=2, max_length=160)
    story: str | None = Field(default=None, max_length=4000)
    foundedYear: int | None = Field(default=None, ge=1800, le=2100)
    photoKey: str | None = Field(default=None, max_length=500)
    certs: list[str] | None = Field(default=None, max_length=12)
    active: bool | None = None


class ProductMediaIn(BaseModel):
    kind: Literal["image", "video"]
    objectKey: str = Field(..., min_length=3, max_length=500)
    posterKey: str | None = Field(default=None, max_length=500)
    caption: str | None = Field(default=None, max_length=240)
    sortOrder: int = Field(default=0, ge=0, le=100)


class QuestionIn(BaseModel):
    question: str = Field(..., min_length=5, max_length=500)


class AnswerQuestionIn(BaseModel):
    answer: str = Field(..., min_length=2, max_length=2000)
    isPublic: bool = True


class PublishSupportQaIn(BaseModel):
    productSlug: str = Field(..., min_length=1, max_length=160)
    question: str = Field(..., min_length=5, max_length=500)
    answer: str = Field(..., min_length=2, max_length=2000)


def _media_url(object_key: str) -> str:
    if object_key.startswith("http") or object_key.startswith("/"):
        return object_key
    if object_key.startswith("product_video/"):
        fname = object_key.split("/", 1)[1]
        return media_url(object_key, f"/api/v1/uploads/product-video/{fname}")
    if object_key.startswith("product/"):
        fname = object_key.split("/", 1)[1]
        return media_url(object_key, f"/api/v1/uploads/product/{fname}")
    return f"/api/v1/uploads/{object_key}"


def _serialize_maker(m: Maker) -> dict[str, Any]:
    return {
        "id": str(m.id),
        "code": m.code,
        "name": m.name,
        "location": m.location,
        "story": m.story,
        "foundedYear": m.founded_year,
        "photoKey": m.photo_key,
        "photoUrl": _media_url(m.photo_key) if m.photo_key else None,
        "certs": m.certs_json or [],
        "active": m.active,
    }


def _serialize_media(pm: ProductMedia) -> dict[str, Any]:
    return {
        "id": str(pm.id),
        "kind": pm.kind,
        "objectKey": pm.object_key,
        "url": _media_url(pm.object_key),
        "posterKey": pm.poster_key,
        "posterUrl": _media_url(pm.poster_key) if pm.poster_key else None,
        "caption": pm.caption,
        "sortOrder": pm.sort_order,
    }


def _serialize_question(pq: ProductQuestion) -> dict[str, Any]:
    return {
        "id": str(pq.id),
        "question": pq.question,
        "answer": pq.answer,
        "answeredBy": pq.answered_by_staff_id,
        "answeredAt": pq.answered_at.isoformat() if pq.answered_at else None,
        "isPublic": pq.is_public,
        "helpfulCount": pq.helpful_count,
        "createdAt": pq.created_at.isoformat(),
    }


async def list_makers(db: AsyncSession, *, include_inactive: bool = False) -> list[dict[str, Any]]:
    stmt = select(Maker).order_by(Maker.name.asc())
    if not include_inactive:
        stmt = stmt.where(Maker.active.is_(True))
    rows = (await db.scalars(stmt)).all()
    return [_serialize_maker(m) for m in rows]


async def create_maker(db: AsyncSession, payload: MakerIn) -> dict[str, Any]:
    existing = await db.scalar(select(Maker).where(Maker.code == payload.code.strip()))
    if existing is not None:
        raise AppError("DUPLICATE_CODE", "Maker code already exists", http_status=409)
    m = Maker(
        code=payload.code.strip(),
        slug=payload.code.strip().lower(),
        name=payload.name.strip(),
        location=payload.location.strip(),
        story=payload.story.strip(),
        founded_year=payload.foundedYear,
        photo_key=payload.photoKey,
        certs_json=[c.strip() for c in payload.certs if c.strip()],
        active=payload.active,
    )
    db.add(m)
    await db.commit()
    await db.refresh(m)
    return _serialize_maker(m)


async def update_maker(
    db: AsyncSession, *, maker_id: UUID, payload: MakerPatchIn
) -> dict[str, Any]:
    m = await db.get(Maker, maker_id)
    if m is None:
        raise AppError("NOT_FOUND", "Maker not found", http_status=404)
    if payload.name is not None:
        m.name = payload.name.strip()
    if payload.location is not None:
        m.location = payload.location.strip()
    if payload.story is not None:
        m.story = payload.story.strip()
    if payload.foundedYear is not None:
        m.founded_year = payload.foundedYear
    if payload.photoKey is not None:
        m.photo_key = payload.photoKey
    if payload.certs is not None:
        m.certs_json = [c.strip() for c in payload.certs if c.strip()]
    if payload.active is not None:
        m.active = payload.active
    await db.commit()
    await db.refresh(m)
    return _serialize_maker(m)


async def delete_maker(db: AsyncSession, *, maker_id: UUID) -> dict[str, Any]:
    m = await db.get(Maker, maker_id)
    if m is None:
        raise AppError("NOT_FOUND", "Maker not found", http_status=404)
    await db.delete(m)
    await db.commit()
    return {"deleted": True, "id": str(maker_id)}


async def _get_product_by_slug(db: AsyncSession, slug: str) -> Product:
    prod = await db.scalar(select(Product).where(Product.slug == slug))
    if prod is None:
        raise AppError("NOT_FOUND", "Product not found", http_status=404)
    return prod


async def get_product_media_and_maker(db: AsyncSession, *, slug: str) -> dict[str, Any]:
    prod = await _get_product_by_slug(db, slug)
    media_rows = (
        await db.scalars(
            select(ProductMedia)
            .where(ProductMedia.product_id == prod.id)
            .order_by(ProductMedia.sort_order.asc(), ProductMedia.created_at.asc())
        )
    ).all()
    maker_obj = await db.get(Maker, prod.maker_id) if prod.maker_id else None
    return {
        "media": [_serialize_media(pm) for pm in media_rows],
        "maker": _serialize_maker(maker_obj) if maker_obj and maker_obj.active else None,
    }


async def add_product_media(
    db: AsyncSession, *, slug: str, payload: ProductMediaIn
) -> dict[str, Any]:
    prod = await _get_product_by_slug(db, slug)
    pm = ProductMedia(
        product_id=prod.id,
        kind=payload.kind,
        object_key=payload.objectKey.strip(),
        poster_key=payload.posterKey,
        caption=payload.caption.strip() if payload.caption else None,
        sort_order=payload.sortOrder,
    )
    db.add(pm)
    await db.commit()
    await db.refresh(pm)
    return _serialize_media(pm)


async def delete_product_media(db: AsyncSession, *, slug: str, media_id: UUID) -> dict[str, Any]:
    prod = await _get_product_by_slug(db, slug)
    pm = await db.scalar(
        select(ProductMedia).where(ProductMedia.id == media_id, ProductMedia.product_id == prod.id)
    )
    if pm is None:
        raise AppError("NOT_FOUND", "Media item not found", http_status=404)
    await db.delete(pm)
    await db.commit()
    return {"deleted": True, "id": str(media_id)}


async def assign_product_maker(
    db: AsyncSession, *, slug: str, maker_id: UUID | None
) -> dict[str, Any]:
    prod = await _get_product_by_slug(db, slug)
    if maker_id is not None:
        maker = await db.get(Maker, maker_id)
        if maker is None:
            raise AppError("NOT_FOUND", "Maker not found", http_status=404)
    prod.maker_id = maker_id
    await db.commit()
    return {"slug": prod.slug, "makerId": str(maker_id) if maker_id else None}


async def list_product_questions(
    db: AsyncSession, *, slug: str, q: str | None = None
) -> list[dict[str, Any]]:
    prod = await _get_product_by_slug(db, slug)
    stmt = (
        select(ProductQuestion)
        .where(ProductQuestion.product_id == prod.id, ProductQuestion.is_public.is_(True))
        .order_by(
            ProductQuestion.helpful_count.desc(),
            ProductQuestion.answered_at.desc().nullslast(),
            ProductQuestion.created_at.desc(),
        )
    )
    if q and q.strip():
        needle = f"%{q.strip()}%"
        stmt = stmt.where(
            ProductQuestion.question.ilike(needle) | ProductQuestion.answer.ilike(needle)
        )
    rows = (await db.scalars(stmt.limit(50))).all()
    return [_serialize_question(r) for r in rows]


async def ask_product_question(
    db: AsyncSession, *, slug: str, customer_id: UUID, payload: QuestionIn
) -> dict[str, Any]:
    prod = await _get_product_by_slug(db, slug)
    pq = ProductQuestion(
        product_id=prod.id,
        customer_id=customer_id,
        question=payload.question.strip(),
        is_public=True,
    )
    db.add(pq)
    await db.commit()
    await db.refresh(pq)
    return _serialize_question(pq)


async def mark_question_helpful(
    db: AsyncSession, *, slug: str, question_id: UUID
) -> dict[str, Any]:
    prod = await _get_product_by_slug(db, slug)
    pq = await db.scalar(
        select(ProductQuestion).where(
            ProductQuestion.id == question_id,
            ProductQuestion.product_id == prod.id,
        )
    )
    if pq is None:
        raise AppError("NOT_FOUND", "Question not found", http_status=404)
    pq.helpful_count += 1
    await db.commit()
    await db.refresh(pq)
    return _serialize_question(pq)


async def answer_product_question(
    db: AsyncSession, *, question_id: UUID, staff_emp_id: str, payload: AnswerQuestionIn
) -> dict[str, Any]:
    pq = await db.get(ProductQuestion, question_id)
    if pq is None:
        raise AppError("NOT_FOUND", "Question not found", http_status=404)
    pq.answer = payload.answer.strip()
    pq.answered_by_staff_id = staff_emp_id
    pq.answered_at = datetime.now(UTC)
    pq.is_public = payload.isPublic
    await db.commit()
    await db.refresh(pq)
    return _serialize_question(pq)


async def publish_support_qa(
    db: AsyncSession, *, case_code: str, staff_emp_id: str, payload: PublishSupportQaIn
) -> dict[str, Any]:
    sc = await db.scalar(select(SupportCase).where(SupportCase.case_code == case_code))
    if sc is None:
        raise AppError("NOT_FOUND", "Support case not found", http_status=404)
    prod = await _get_product_by_slug(db, payload.productSlug)
    pq = ProductQuestion(
        product_id=prod.id,
        customer_id=sc.customer_id,
        question=payload.question.strip(),
        answer=payload.answer.strip(),
        answered_by_staff_id=staff_emp_id,
        answered_at=datetime.now(UTC),
        is_public=True,
    )
    db.add(pq)
    await db.commit()
    await db.refresh(pq)
    return _serialize_question(pq)
