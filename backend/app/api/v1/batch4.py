from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import CustomerActor
from app.auth.permissions import (
    PermissionActor,
    public,
    require_any_permission,
    require_customer,
    require_permission,
)
from app.db.session import get_redis, get_session
from app.schemas.common import ok_response
from app.services.batch4_arrival_service import (
    AddressPinIn,
    ArrivalResponseIn,
    RiderArrivedIn,
    get_guard_pass,
    get_public_guard_pass,
    mark_rider_arrived,
    respond_to_arrival,
    update_address_map_pin,
)
from app.services.batch4_electronics_fit_service import (
    ElectronicsFitIn,
    UseCaseRuleIn,
    evaluate_electronics_fit,
    list_use_case_rules,
    upsert_use_case_rule,
)
from app.services.batch4_freshness_service import (
    FreshnessClaimIn,
    ItemGradePhotoIn,
    list_order_freshness_items,
    save_item_grade_photo,
    submit_freshness_claim,
)
from app.services.batch4_heavy_load_service import (
    LoadDecisionIn,
    get_assignment_load,
    list_partner_earnings,
    respond_assignment_load,
)
from app.services.batch4_media_makers_qa_service import (
    AnswerQuestionIn,
    MakerIn,
    MakerPatchIn,
    ProductMediaIn,
    PublishSupportQaIn,
    QuestionIn,
    add_product_media,
    answer_product_question,
    ask_product_question,
    assign_product_maker,
    create_maker,
    delete_maker,
    delete_product_media,
    get_product_media_and_maker,
    list_makers,
    list_product_questions,
    mark_question_helpful,
    publish_support_qa,
    update_maker,
)
from app.services.batch4_ownership_service import (
    compute_product_ownership,
    get_tn_electricity_rate,
    set_tn_electricity_rate,
)
from app.services.batch4_profile_feedback_service import (
    FeedbackBatchIn,
    ProfileUpdateIn,
    get_fit_twin_recommendation,
    get_me_profile,
    get_product_insights,
    list_fashion_quality_flags,
    list_pending_feedback,
    submit_feedback_batch,
    upsert_me_profile,
)
from app.services.batch4_routine_service import (
    RoutineCartCheckIn,
    RoutineItemAddIn,
    RoutineUpdateIn,
    add_routine_item,
    check_routine_cart_clashes,
    get_my_routine,
    upsert_my_routine,
)
from app.services.batch4_slot_nudge_service import (
    SlotActionIn,
    perform_slot_action,
    switch_cod_to_online,
)

router = APIRouter(tags=["batch4"])


@router.get("/me/profile")
async def get_profile_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await get_me_profile(db, customer_id=actor.customer.id)
    return ok_response(data)


@router.put("/me/profile")
async def put_profile_route(
    payload: ProfileUpdateIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await upsert_me_profile(db, customer_id=actor.customer.id, payload=payload)
    return ok_response(data)


@router.get("/me/feedback/pending")
async def get_pending_feedback_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    order: str | None = Query(default=None, max_length=32),
) -> dict[str, object]:
    data = await list_pending_feedback(db, customer_id=actor.customer.id, order_code=order)
    return ok_response(data)


@router.post("/me/feedback", status_code=201)
async def post_feedback_route(
    payload: FeedbackBatchIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
) -> dict[str, object]:
    data = await submit_feedback_batch(db, redis, customer_id=actor.customer.id, payload=payload)
    return ok_response(data)


@router.get("/products/{slug}/insights")
async def get_product_insights_route(
    slug: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    redis: Annotated[Redis, Depends(get_redis)],
    _: None = public(),
) -> dict[str, object]:
    data = await get_product_insights(db, redis, slug=slug)
    return ok_response(data)


@router.get("/me/fit-twin/{slug}")
async def get_fit_twin_route(
    slug: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await get_fit_twin_recommendation(db, slug=slug, customer_id=actor.customer.id)
    return ok_response(data)


@router.get("/admin/catalogue/quality-flags")
async def list_quality_flags_route(
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    items = await list_fashion_quality_flags(db)
    return ok_response({"items": items})


# ---------------------------------------------------------------------------
# Part 1: Makers, Product Media & Product Q&A
# ---------------------------------------------------------------------------


class _AssignMakerIn(BaseModel):
    makerId: UUID | None = None


@router.get("/makers")
async def list_makers_route(
    db: Annotated[AsyncSession, Depends(get_session)],
    includeInactive: bool = Query(default=False),
    _: None = public(),
) -> dict[str, object]:
    items = await list_makers(db, include_inactive=includeInactive)
    return ok_response({"items": items})


@router.post("/admin/makers", status_code=201)
async def create_maker_route(
    payload: MakerIn,
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await create_maker(db, payload)
    return ok_response(data)


@router.patch("/admin/makers/{maker_id}")
async def update_maker_route(
    maker_id: UUID,
    payload: MakerPatchIn,
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await update_maker(db, maker_id=maker_id, payload=payload)
    return ok_response(data)


@router.delete("/admin/makers/{maker_id}")
async def delete_maker_route(
    maker_id: UUID,
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await delete_maker(db, maker_id=maker_id)
    return ok_response(data)


@router.get("/products/{slug}/media")
async def get_product_media_route(
    slug: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: None = public(),
) -> dict[str, object]:
    data = await get_product_media_and_maker(db, slug=slug)
    return ok_response(data)


@router.post("/admin/products/{slug}/media", status_code=201)
async def add_product_media_route(
    slug: str,
    payload: ProductMediaIn,
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await add_product_media(db, slug=slug, payload=payload)
    return ok_response(data)


@router.delete("/admin/products/{slug}/media/{media_id}")
async def delete_product_media_route(
    slug: str,
    media_id: UUID,
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await delete_product_media(db, slug=slug, media_id=media_id)
    return ok_response(data)


@router.patch("/admin/products/{slug}/maker")
async def assign_product_maker_route(
    slug: str,
    payload: _AssignMakerIn,
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await assign_product_maker(db, slug=slug, maker_id=payload.makerId)
    return ok_response(data)


@router.get("/products/{slug}/questions")
async def list_product_questions_route(
    slug: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    q: str | None = Query(default=None, max_length=120),
    _: None = public(),
) -> dict[str, object]:
    items = await list_product_questions(db, slug=slug, q=q)
    return ok_response({"items": items})


@router.post("/products/{slug}/questions", status_code=201)
async def ask_product_question_route(
    slug: str,
    payload: QuestionIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await ask_product_question(db, slug=slug, customer_id=actor.customer.id, payload=payload)
    return ok_response(data)


@router.post("/products/{slug}/questions/{question_id}/helpful")
async def mark_question_helpful_route(
    slug: str,
    question_id: UUID,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await mark_question_helpful(db, slug=slug, question_id=question_id)
    return ok_response(data)


@router.patch("/admin/questions/{question_id}/answer")
async def answer_product_question_route(
    question_id: UUID,
    payload: AnswerQuestionIn,
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await answer_product_question(
        db,
        question_id=question_id,
        staff_emp_id=actor.staff.employee_id,
        payload=payload,
    )
    return ok_response(data)


@router.post("/support/cases/{case_code}/publish-qa", status_code=201)
async def publish_support_qa_route(
    case_code: str,
    payload: PublishSupportQaIn,
    actor: Annotated[PermissionActor, require_permission("case.reply")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await publish_support_qa(
        db,
        case_code=case_code,
        staff_emp_id=actor.staff.employee_id,
        payload=payload,
    )
    return ok_response(data)


# ---------------------------------------------------------------------------
# Part 4: Electronics "Made for your day"
# ---------------------------------------------------------------------------


@router.get("/electronics/use-case-rules")
async def list_use_case_rules_route(
    db: Annotated[AsyncSession, Depends(get_session)],
    _: None = public(),
) -> dict[str, object]:
    items = await list_use_case_rules(db)
    return ok_response({"items": items})


@router.put("/admin/electronics/use-case-rules/{use_case}")
async def upsert_use_case_rule_route(
    use_case: str,
    payload: UseCaseRuleIn,
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await upsert_use_case_rule(db, use_case=use_case, payload=payload)
    return ok_response(data)


@router.post("/electronics/fit")
async def evaluate_electronics_fit_route(
    payload: ElectronicsFitIn,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: None = public(),
) -> dict[str, object]:
    items = await evaluate_electronics_fit(db, payload=payload)
    return ok_response({"items": items})


# ---------------------------------------------------------------------------
# Part 5: True Cost Meter + TN Electricity Rate
# ---------------------------------------------------------------------------


class _ElectricityRateIn(BaseModel):
    paisePerKwh: int = Field(..., ge=100, le=5000)


@router.get("/products/{slug}/ownership")
async def get_product_ownership_route(
    slug: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    years: int = Query(default=3, ge=1, le=10),
    hours: int = Query(default=4, ge=1, le=24),
    _: None = public(),
) -> dict[str, object]:
    data = await compute_product_ownership(db, slug=slug, years=years, hours=hours)
    return ok_response(data)


@router.get("/admin/ownership-rate")
async def get_ownership_rate_route(
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    paise = await get_tn_electricity_rate(db)
    return ok_response({"paisePerKwh": paise})


@router.put("/admin/ownership-rate")
async def set_ownership_rate_route(
    payload: _ElectricityRateIn,
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    del actor
    data = await set_tn_electricity_rate(db, paise_per_kwh=payload.paisePerKwh)
    return ok_response(data)


# ---------------------------------------------------------------------------
# Part 6: Beauty Routine Builder
# ---------------------------------------------------------------------------


@router.get("/me/routine")
async def get_my_routine_route(
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await get_my_routine(db, customer_id=actor.customer.id)
    return ok_response(data)


@router.put("/me/routine")
async def put_my_routine_route(
    payload: RoutineUpdateIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await upsert_my_routine(db, customer_id=actor.customer.id, payload=payload)
    return ok_response(data)


@router.post("/me/routine/items", status_code=201)
async def add_routine_item_route(
    payload: RoutineItemAddIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await add_routine_item(db, customer_id=actor.customer.id, payload=payload)
    return ok_response(data)


@router.post("/me/routine/check-cart")
async def check_routine_cart_route(
    payload: RoutineCartCheckIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    warnings = await check_routine_cart_clashes(
        db, customer_id=actor.customer.id, slugs=payload.slugs
    )
    return ok_response({"warnings": warnings})


# ---------------------------------------------------------------------------
# Part 7: Freshness Promise (Produce)
# ---------------------------------------------------------------------------


@router.post("/fulfilment/orders/{order_code}/items/{item_id}/grade-photo")
async def save_item_grade_photo_route(
    order_code: str,
    item_id: UUID,
    payload: ItemGradePhotoIn,
    actor: Annotated[
        PermissionActor, require_any_permission(["task.pack.complete", "task.qc.decide"])
    ],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await save_item_grade_photo(
        db,
        order_code=order_code,
        item_id=item_id,
        staff_emp_id=actor.staff.employee_id,
        payload=payload,
    )
    return ok_response(data)


@router.get("/me/orders/{order_code}/freshness")
async def get_order_freshness_route(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    items = await list_order_freshness_items(
        db, order_code=order_code, customer_id=actor.customer.id
    )
    return ok_response({"items": items})


@router.post("/me/orders/{order_code}/items/{item_id}/freshness-claim", status_code=201)
async def submit_freshness_claim_route(
    order_code: str,
    item_id: UUID,
    payload: FreshnessClaimIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await submit_freshness_claim(
        db,
        order_code=order_code,
        item_id=item_id,
        customer_id=actor.customer.id,
        payload=payload,
    )
    return ok_response(data)


@router.post("/me/orders/{order_code}/items/{item_id}/quality-claims", status_code=201)
async def submit_quality_claim_route(
    order_code: str,
    item_id: UUID,
    payload: FreshnessClaimIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await submit_freshness_claim(
        db,
        order_code=order_code,
        item_id=item_id,
        customer_id=actor.customer.id,
        payload=payload,
    )
    return ok_response(data)


# ---------------------------------------------------------------------------
# Part 8: Rider Arrival Handshake, Guard Pass & Map Pin
# ---------------------------------------------------------------------------


@router.post("/delivery/{order_code}/arrived")
async def mark_rider_arrived_route(
    order_code: str,
    payload: RiderArrivedIn,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await mark_rider_arrived(
        db, order_code=order_code, staff_emp_id=actor.staff.employee_id, payload=payload
    )
    return ok_response(data)


@router.post("/me/orders/{order_code}/arrival-response")
async def respond_to_arrival_route(
    order_code: str,
    payload: ArrivalResponseIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await respond_to_arrival(
        db, order_code=order_code, customer_id=actor.customer.id, payload=payload
    )
    return ok_response(data)


@router.get("/me/orders/{order_code}/guard-pass")
async def get_guard_pass_route(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await get_guard_pass(db, order_code=order_code, customer_id=actor.customer.id)
    return ok_response(data)


@router.get("/pass/{token}")
async def get_public_guard_pass_route(
    token: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: None = public(),
) -> dict[str, object]:
    data = await get_public_guard_pass(db, token=token)
    return ok_response(data)


@router.put("/me/addresses/{address_id}/pin")
async def update_address_map_pin_route(
    address_id: UUID,
    payload: AddressPinIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await update_address_map_pin(
        db, address_id=address_id, customer_id=actor.customer.id, payload=payload
    )
    return ok_response(data)


# ---------------------------------------------------------------------------
# Part 9: Smart Slot Nudge & COD-to-UPI Switch
# ---------------------------------------------------------------------------


@router.post("/me/orders/{order_code}/slot-action")
async def post_slot_action_route(
    order_code: str,
    payload: SlotActionIn,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await perform_slot_action(
        db, order_code=order_code, customer_id=actor.customer.id, payload=payload
    )
    return ok_response(data)


@router.post("/me/orders/{order_code}/pay-online")
async def post_cod_pay_online_route(
    order_code: str,
    actor: Annotated[CustomerActor, require_customer()],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await switch_cod_to_online(db, order_code=order_code, customer_id=actor.customer.id)
    return ok_response(data)


# ---------------------------------------------------------------------------
# Part 10: Heavy Load Card & Partner Earnings
# ---------------------------------------------------------------------------


@router.get("/delivery/assignments/{order_code}/load")
async def get_assignment_load_route(
    order_code: str,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await get_assignment_load(
        db, order_code=order_code, staff_emp_id=actor.staff.employee_id
    )
    return ok_response(data)


@router.post("/delivery/assignments/{order_code}/load-decision")
async def post_assignment_load_decision_route(
    order_code: str,
    payload: LoadDecisionIn,
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await respond_assignment_load(
        db, order_code=order_code, staff_emp_id=actor.staff.employee_id, payload=payload
    )
    return ok_response(data)


@router.get("/delivery/partner/earnings")
async def get_partner_earnings_route(
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, object]:
    data = await list_partner_earnings(db, staff_emp_id=actor.staff.employee_id)
    return ok_response(data)
