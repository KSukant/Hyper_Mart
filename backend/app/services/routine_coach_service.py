"""Routine Coach service: preview, missing-step tips, start-slow plans, reminders, check-ins."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.time import now_ist, today_ist
from app.models.batch4 import BeautyRoutine
from app.models.beauty_real import BeautyActiveConflict
from app.models.catalogue import Product
from app.models.governance import AuditLog, Setting
from app.models.identity import Customer
from app.models.routine_coach import ActiveIntroPlan, RoutineStepRule, SkinCheckin
from app.services.notification_service import enqueue_event

DEFAULT_COACH_SETTINGS = {
    "coach.quietAfterHour": 22,
    "coach.maxRemindersPerDay": 1,
    "coach.defaultReminderHour": 21,
}


async def _get_coach_settings(db: AsyncSession) -> dict[str, int]:
    rows = (
        (
            await db.execute(
                select(Setting).where(Setting.key.in_(list(DEFAULT_COACH_SETTINGS.keys())))
            )
        )
        .scalars()
        .all()
    )
    out = dict(DEFAULT_COACH_SETTINGS)
    for r in rows:
        if isinstance(r.value_json, (int, float)):
            out[r.key] = int(r.value_json)
    return out


async def _find_suggested_product(db: AsyncSession, step_key: str) -> dict[str, Any] | None:
    prods = (
        (
            await db.execute(
                select(Product)
                .where(Product.department == "beauty", Product.active.is_(True))
                .limit(40)
            )
        )
        .scalars()
        .all()
    )
    for p in prods:
        beauty = (p.attrs_json or {}).get("beauty") or {}
        step = (beauty.get("routineStep") or "").lower()
        if step == step_key.lower() or step_key.lower() in p.name.lower():
            return {"slug": p.slug, "name": p.name}
    return None


async def get_routine_preview(
    db: AsyncSession,
    *,
    customer_id: UUID,
    candidate_slug: str | None = None,
) -> dict[str, Any]:
    routine = await db.scalar(select(BeautyRoutine).where(BeautyRoutine.customer_id == customer_id))
    am_steps: list[dict[str, Any]] = list(routine.am_steps or []) if routine else []
    pm_steps: list[dict[str, Any]] = list(routine.pm_steps or []) if routine else []

    rules = (
        (
            await db.execute(
                select(RoutineStepRule)
                .where(RoutineStepRule.active.is_(True))
                .order_by(RoutineStepRule.sort_order.asc())
            )
        )
        .scalars()
        .all()
    )
    rule_by_key = {r.step_key: r for r in rules}

    plans = (
        (await db.execute(select(ActiveIntroPlan).where(ActiveIntroPlan.active.is_(True))))
        .scalars()
        .all()
    )
    plan_by_key = {p.active_key.lower(): p for p in plans}

    candidate_info: dict[str, Any] | None = None
    matched_plan: dict[str, Any] | None = None
    if candidate_slug:
        prod = await db.scalar(select(Product).where(Product.slug == candidate_slug))
        if prod is not None:
            beauty = (prod.attrs_json or {}).get("beauty") or {}
            step_key = (beauty.get("routineStep") or "serum").lower()
            tod = (beauty.get("routineTime") or "pm").lower()
            actives = [str(a).lower() for a in (beauty.get("actives") or [])]
            candidate_info = {
                "id": f"preview-{prod.slug}",
                "productSlug": prod.slug,
                "name": prod.name,
                "step": step_key,
                "timeOfDay": tod,
                "actives": actives,
                "isCandidate": True,
            }
            for act in actives:
                if act in plan_by_key:
                    pl = plan_by_key[act]
                    matched_plan = {
                        "activeKey": pl.active_key,
                        "label": pl.label,
                        "week1Days": pl.week1_days,
                        "week2Days": pl.week2_days,
                        "week3Days": pl.week3_days,
                        "checkinDays": pl.checkin_days,
                        "guidance": pl.guidance,
                    }
                    break
            if tod in ("am", "both"):
                am_steps = [*am_steps, candidate_info]
            if tod in ("pm", "both"):
                pm_steps = [*pm_steps, candidate_info]

    def _enrich(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        enriched = []
        for idx, it in enumerate(items):
            sk = str(it.get("step") or "serum").lower()
            r = rule_by_key.get(sk)
            enriched.append(
                {
                    "id": str(it.get("id") or it.get("productSlug") or f"step-{idx}"),
                    "productSlug": it.get("productSlug"),
                    "name": it.get("name") or it.get("productName") or sk.title(),
                    "step": sk,
                    "stepLabel": r.label if r else sk.title(),
                    "sortOrder": r.sort_order if r else 99,
                    "waitMinutes": r.wait_minutes if r else 0,
                    "actives": it.get("actives") or [],
                    "planActive": bool(it.get("planActive", False)),
                    "planDays": it.get("planDays") or [],
                    "nightReminder": bool(it.get("nightReminder", False)),
                    "startedOn": it.get("startedOn"),
                    "checkinDueOn": it.get("checkinDueOn"),
                    "isCandidate": bool(it.get("isCandidate", False)),
                }
            )
        enriched.sort(key=lambda x: int(str(x.get("sortOrder") or 99)))
        return enriched

    am_rail = _enrich(am_steps)
    pm_rail = _enrich(pm_steps)

    # Clash detection
    conflicts = (await db.execute(select(BeautyActiveConflict))).scalars().all()
    clashes: list[dict[str, Any]] = []
    for tod_label, rail in (("AM", am_rail), ("PM", pm_rail)):
        rail_actives = {str(a).lower(): item for item in rail for a in (item.get("actives") or [])}
        for c in conflicts:
            a1 = c.active_a.lower()
            a2 = c.active_b.lower()
            if a1 in rail_actives and a2 in rail_actives:
                clashes.append(
                    {
                        "timeOfDay": tod_label,
                        "activeA": c.active_a,
                        "activeB": c.active_b,
                        "reason": c.note,
                        "moveTo": "am" if tod_label == "PM" else "pm",
                        "itemId": rail_actives[a1]["id"],
                    }
                )

    # Missing-step tips
    am_keys = {x["step"] for x in am_rail}
    pm_keys = {x["step"] for x in pm_rail}
    missing_tips: list[dict[str, Any]] = []
    for r in rules:
        req = [str(k).lower() for k in (r.required_after_keys or [])]
        if (
            r.time_of_day in ("am", "both")
            and am_rail
            and r.step_key not in am_keys
            and (not req or any(k in am_keys for k in req))
        ):
            missing_tips.append(
                {
                    "timeOfDay": "AM",
                    "stepKey": r.step_key,
                    "label": r.label,
                    "tip": r.tip_text,
                    "suggestedProduct": await _find_suggested_product(db, r.step_key),
                }
            )
        if (
            r.time_of_day in ("pm", "both")
            and pm_rail
            and r.step_key not in pm_keys
            and (not req or any(k in pm_keys for k in req))
        ):
            missing_tips.append(
                {
                    "timeOfDay": "PM",
                    "stepKey": r.step_key,
                    "label": r.label,
                    "tip": r.tip_text,
                    "suggestedProduct": await _find_suggested_product(db, r.step_key),
                }
            )

    return {
        "amRail": am_rail,
        "pmRail": pm_rail,
        "clashes": clashes,
        "missingTips": missing_tips,
        "candidate": candidate_info,
        "introPlan": matched_plan,
        "rules": [
            {
                "stepKey": r.step_key,
                "label": r.label,
                "sortOrder": r.sort_order,
                "timeOfDay": r.time_of_day,
                "waitMinutes": r.wait_minutes,
                "tipText": r.tip_text,
            }
            for r in rules
        ],
    }


async def update_routine_item_coach(
    db: AsyncSession,
    *,
    customer_id: UUID,
    item_id: str,
    started_on: date | None,
    plan_active: bool | None,
    plan_days: list[str] | None,
    night_reminder: bool | None,
    move_to: str | None,
) -> dict[str, Any]:
    routine = await db.scalar(select(BeautyRoutine).where(BeautyRoutine.customer_id == customer_id))
    if routine is None:
        raise AppError("NOT_FOUND", "Routine not found", http_status=404)

    am = list(routine.am_steps or [])
    pm = list(routine.pm_steps or [])
    found_item: dict[str, Any] | None = None
    found_list: str | None = None

    for lst_name, lst in (("am", am), ("pm", pm)):
        for it in lst:
            if str(it.get("id") or it.get("productSlug")) == item_id:
                found_item = dict(it)
                found_list = lst_name
                break
        if found_item is not None:
            break

    if found_item is None or found_list is None:
        raise AppError("NOT_FOUND", "Routine item not found", http_status=404)

    if started_on is not None:
        found_item["startedOn"] = started_on.isoformat()
        found_item["checkinDueOn"] = (started_on + timedelta(days=14)).isoformat()
    if plan_active is not None:
        found_item["planActive"] = plan_active
        if plan_active and not found_item.get("startedOn"):
            st = today_ist()
            found_item["startedOn"] = st.isoformat()
            found_item["checkinDueOn"] = (st + timedelta(days=14)).isoformat()
    if plan_days is not None:
        found_item["planDays"] = plan_days
    if night_reminder is not None:
        found_item["nightReminder"] = night_reminder

    am = [it for it in am if str(it.get("id") or it.get("productSlug")) != item_id]
    pm = [it for it in pm if str(it.get("id") or it.get("productSlug")) != item_id]
    target = move_to if move_to in ("am", "pm") else found_list
    if target == "am":
        am.append(found_item)
    else:
        pm.append(found_item)

    routine.am_steps = am
    routine.pm_steps = pm
    await db.commit()
    return {"item": found_item, "timeOfDay": target}


async def submit_skin_checkin(
    db: AsyncSession,
    *,
    customer_id: UUID,
    item_id: str,
    feeling: str,
    note: str | None,
) -> dict[str, Any]:
    if feeling not in ("great", "mild_tingle", "irritated"):
        raise AppError("VALIDATION_ERROR", "Invalid skin check-in feeling", http_status=422)

    routine = await db.scalar(select(BeautyRoutine).where(BeautyRoutine.customer_id == customer_id))
    slug = item_id
    if routine:
        for it in [*(routine.am_steps or []), *(routine.pm_steps or [])]:
            if str(it.get("id") or it.get("productSlug")) == item_id:
                slug = str(it.get("productSlug") or item_id)
                break

    row = SkinCheckin(
        customer_id=customer_id,
        item_id=item_id,
        product_slug=slug,
        feeling=feeling,
        note=note.strip() if note else None,
        checked_at=datetime.now(UTC),
    )
    db.add(row)
    await db.commit()

    advice = (
        "Pause this active for 3 nights and stick to cleanser + moisturiser."
        if feeling == "irritated"
        else "Great! Keep your current pace."
    )
    return {
        "id": str(row.id),
        "itemId": row.item_id,
        "feeling": row.feeling,
        "advice": advice,
        "checkedAt": row.checked_at.isoformat(),
    }


async def list_routine_rules(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        (await db.execute(select(RoutineStepRule).order_by(RoutineStepRule.sort_order.asc())))
        .scalars()
        .all()
    )
    return [
        {
            "stepKey": r.step_key,
            "label": r.label,
            "sortOrder": r.sort_order,
            "timeOfDay": r.time_of_day,
            "waitMinutes": r.wait_minutes,
            "requiredAfterKeys": r.required_after_keys,
            "tipText": r.tip_text,
            "active": r.active,
        }
        for r in rows
    ]


async def save_routine_rules(
    db: AsyncSession,
    *,
    rules: list[dict[str, Any]],
    actor_id: str,
    actor_role: str,
) -> list[dict[str, Any]]:
    for r in rules:
        sk = str(r["stepKey"]).strip().lower()
        row = await db.scalar(select(RoutineStepRule).where(RoutineStepRule.step_key == sk))
        if row is None:
            row = RoutineStepRule(step_key=sk, label=str(r["label"]))
            db.add(row)
        row.label = str(r["label"])
        row.sort_order = int(r.get("sortOrder", 10))
        row.time_of_day = str(r.get("timeOfDay", "both"))
        row.wait_minutes = int(r.get("waitMinutes", 0))
        row.required_after_keys = list(r.get("requiredAfterKeys", []))
        row.tip_text = str(r.get("tipText", ""))
        row.active = bool(r.get("active", True))

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="coach.rules_update",
            entity="routine_step_rule",
            entity_code="all",
            after_state=json.dumps({"count": len(rules)}),
            reason="Updated routine step rules",
        )
    )
    await db.commit()
    return await list_routine_rules(db)


async def list_intro_plans(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        (await db.execute(select(ActiveIntroPlan).order_by(ActiveIntroPlan.active_key.asc())))
        .scalars()
        .all()
    )
    return [
        {
            "activeKey": r.active_key,
            "label": r.label,
            "week1Days": r.week1_days,
            "week2Days": r.week2_days,
            "week3Days": r.week3_days,
            "checkinDays": r.checkin_days,
            "guidance": r.guidance,
            "active": r.active,
        }
        for r in rows
    ]


async def save_intro_plans(
    db: AsyncSession,
    *,
    plans: list[dict[str, Any]],
    actor_id: str,
    actor_role: str,
) -> list[dict[str, Any]]:
    for p in plans:
        ak = str(p["activeKey"]).strip().lower()
        row = await db.scalar(select(ActiveIntroPlan).where(ActiveIntroPlan.active_key == ak))
        if row is None:
            row = ActiveIntroPlan(active_key=ak, label=str(p["label"]))
            db.add(row)
        row.label = str(p["label"])
        row.week1_days = list(p.get("week1Days", ["Mon", "Thu"]))
        row.week2_days = list(p.get("week2Days", ["Mon", "Wed", "Fri"]))
        row.week3_days = list(p.get("week3Days", ["Mon", "Wed", "Fri", "Sun"]))
        row.checkin_days = int(p.get("checkinDays", 14))
        row.guidance = str(p.get("guidance", ""))
        row.active = bool(p.get("active", True))

    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "audit"),
            source="real",
            actor_id=actor_id,
            actor_role=actor_role,
            action="coach.plans_update",
            entity="active_intro_plan",
            entity_code="all",
            after_state=json.dumps({"count": len(plans)}),
            reason="Updated active intro plans",
        )
    )
    await db.commit()
    return await list_intro_plans(db)


async def coach_night_reminders_in_session(db: AsyncSession) -> int:
    cfg = await _get_coach_settings(db)
    ist_now = now_ist()
    if ist_now.hour >= cfg["coach.quietAfterHour"]:
        return 0
    today_abbr = ist_now.strftime("%a")
    today_iso = today_ist().isoformat()

    routines = (await db.execute(select(BeautyRoutine))).scalars().all()
    sent = 0
    for rt in routines:
        pm_items = [
            it
            for it in (rt.pm_steps or [])
            if it.get("nightReminder")
            and (not it.get("planDays") or today_abbr in it.get("planDays", []))
        ]
        if not pm_items:
            continue
        cust = await db.get(Customer, rt.customer_id)
        if not cust:
            continue
        names = ", ".join(str(it.get("name") or it.get("productSlug")) for it in pm_items[:3])
        await enqueue_event(
            db,
            event_type="coach.night_reminder",
            recipient_type="customer",
            recipient_id=cust.customer_code,
            link="/account/routine",
            data={"items": names},
            channels=("in_app",),
            dedupe_key=f"coach_night:{cust.customer_code}:{today_iso}",
            source="real",
            notif_type="coach_night_reminder",
        )
        sent += 1
    await db.commit()
    return sent


async def coach_checkins_in_session(db: AsyncSession) -> int:
    today_iso = today_ist().isoformat()
    routines = (await db.execute(select(BeautyRoutine))).scalars().all()
    sent = 0
    for rt in routines:
        due = [
            it
            for it in [*(rt.am_steps or []), *(rt.pm_steps or [])]
            if it.get("checkinDueOn") and str(it.get("checkinDueOn")) <= today_iso
        ]
        if not due:
            continue
        cust = await db.get(Customer, rt.customer_id)
        if not cust:
            continue
        first = due[0]
        item_id = str(first.get("id") or first.get("productSlug"))
        await enqueue_event(
            db,
            event_type="coach.skin_checkin",
            recipient_type="customer",
            recipient_id=cust.customer_code,
            link="/account/routine",
            data={"product": str(first.get("name") or first.get("productSlug"))},
            channels=("in_app",),
            dedupe_key=f"coach_checkin:{cust.customer_code}:{item_id}:{first.get('checkinDueOn')}",
            source="real",
            notif_type="coach_skin_checkin",
        )
        sent += 1
    await db.commit()
    return sent
