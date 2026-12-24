"""Round 2 Part 2: versioned return policies, order snapshots, checkout acknowledgement."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.catalogue import Product, ReturnPolicy, ReturnPolicyVersion
from app.models.governance import AuditLog

REQUIREMENTS = (
    "tags_attached",
    "unworn",
    "unwashed",
    "sealed",
    "box",
    "all_accessories",
    "serial_match",
    "invoice",
)
REQUIREMENT_LABELS = {
    "tags_attached": "Tags attached",
    "unworn": "Unworn",
    "unwashed": "Unwashed",
    "sealed": "Seal unbroken",
    "box": "Original box",
    "all_accessories": "All accessories",
    "serial_match": "Serial number matches",
    "invoice": "Invoice included",
}
EVIDENCE_REASONS = ["damaged", "wrong_item", "missing_parts", "not_as_described"]


class RulesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["returnable", "exchange_only", "not_returnable"]
    windowDays: int = Field(ge=0, le=60)
    openedRule: Literal["any", "sealed_only", "defective_only"] = "any"
    requirements: list[Literal[REQUIREMENTS]] = Field(default_factory=list)  # type: ignore[valid-type]
    exchangeAllowed: bool = False
    evidenceReasons: list[str] = Field(default_factory=lambda: list(EVIDENCE_REASONS))
    defectWindowHours: int | None = Field(default=None, ge=1, le=240)


def summary_for(rules: dict[str, Any]) -> str:
    """One line for the UI, e.g. 'Returnable within 7 days · tags must be attached'."""
    kind = rules.get("type")
    if kind == "not_returnable":
        hours = int(rules.get("defectWindowHours") or 48)
        return f"Not returnable · report damaged or wrong items within {hours} hours"
    days = int(rules.get("windowDays") or 0)
    parts = [f"{'Exchange only' if kind == 'exchange_only' else 'Returnable'} within {days} days"]
    reqs = rules.get("requirements") or []
    if "tags_attached" in reqs:
        parts.append("tags must be attached")
    elif "sealed" in reqs:
        parts.append("must be sealed")
    elif "serial_match" in reqs:
        parts.append("box, accessories and serial must match")
    return " · ".join(parts)


def legacy_rules(policy_type: str, window_days: int) -> dict[str, Any]:
    """Map a legacy policy row to the Round 2 rules JSON (same mapping as migration 0038)."""
    base: dict[str, Any] = {
        "type": "returnable",
        "windowDays": window_days,
        "openedRule": "any",
        "requirements": [],
        "exchangeAllowed": False,
        "evidenceReasons": list(EVIDENCE_REASONS),
    }
    if policy_type in ("non_returnable", "quality_complaint_only"):
        base.update(
            type="not_returnable",
            windowDays=0,
            defectWindowHours=24 if policy_type == "quality_complaint_only" else 48,
        )
    elif policy_type == "exchange_only":
        base.update(
            type="exchange_only", requirements=["tags_attached", "unworn"], exchangeAllowed=True
        )
    elif policy_type == "returnable_if_sealed":
        base.update(openedRule="sealed_only", requirements=["sealed"])
    elif policy_type == "replacement_only":
        base.update(
            openedRule="defective_only",
            requirements=["box", "all_accessories", "serial_match", "invoice"],
        )
    else:
        base.update(requirements=["tags_attached", "unworn"], exchangeAllowed=True)
    return base


async def ensure_policy_versions(db: AsyncSession) -> int:
    """Give every policy without a current version its version 1 (used by the master seed)."""
    rows = (
        await db.scalars(select(ReturnPolicy).where(ReturnPolicy.current_version_id.is_(None)))
    ).all()
    for pol in rows:
        rules = legacy_rules(pol.policy_type, int(pol.window_days))
        ver = ReturnPolicyVersion(
            version_code=await next_business_code(db, "RPV", pad=5),
            policy_id=pol.id,
            version=1,
            rules=rules,
            summary_text=summary_for(rules),
            effective_from=datetime.now(UTC),
            created_by="seed",
        )
        db.add(ver)
        await db.flush()
        pol.current_version_id = ver.id
    return len(rows)


def is_special(rules: dict[str, Any]) -> bool:
    """Lines the customer must acknowledge before paying."""
    return rules.get("type") in ("not_returnable", "exchange_only") or (
        rules.get("openedRule", "any") != "any"
    )


def snapshot_of(policy: ReturnPolicy, ver: ReturnPolicyVersion) -> dict[str, Any]:
    return {
        "policyCode": policy.policy_code,
        "version": ver.version,
        "rules": ver.rules,
        "summary": ver.summary_text,
    }


async def current_version(
    db: AsyncSession, policy_code: str
) -> tuple[ReturnPolicy, ReturnPolicyVersion] | None:
    row = (
        await db.execute(
            select(ReturnPolicy, ReturnPolicyVersion)
            .join(ReturnPolicyVersion, ReturnPolicyVersion.id == ReturnPolicy.current_version_id)
            .where(ReturnPolicy.policy_code == policy_code)
        )
    ).first()
    return None if row is None else (row[0], row[1])


async def stamp_for(db: AsyncSession, policy_code: str) -> dict[str, Any]:
    """Columns to set on a new order item so its return rules never change afterwards."""
    cur = await current_version(db, policy_code)
    if cur is None:
        return {}
    policy, ver = cur
    return {
        "return_policy_version_id": ver.id,
        "return_policy_version": ver.version,
        "return_policy_snapshot": snapshot_of(policy, ver),
    }


async def product_return_rule(db: AsyncSession, policy_code: str) -> dict[str, Any] | None:
    cur = await current_version(db, policy_code)
    if cur is None:
        return None
    _, ver = cur
    rules = ver.rules
    return {
        "summary": ver.summary_text,
        "type": rules["type"],
        "windowDays": rules.get("windowDays", 0),
        "openedRule": rules.get("openedRule", "any"),
        "exchangeAllowed": bool(rules.get("exchangeAllowed")),
        "requirements": [
            {"key": k, "label": REQUIREMENT_LABELS.get(k, k)} for k in rules.get("requirements", [])
        ],
    }


# ── checkout acknowledgement ────────────────────────────────────────────────


async def checkout_return_rules(db: AsyncSession, sess: Any) -> dict[str, Any]:
    items = list(sess.items_json or [])
    codes = [str(i.get("productCode")) for i in items if i.get("productCode")]
    pol_by_product: dict[str, str] = {}
    if codes:
        pol_by_product = dict(
            (
                await db.execute(
                    select(Product.product_code, Product.return_policy_code).where(
                        Product.product_code.in_(codes)
                    )
                )
            ).all()
        )
    cache: dict[str, tuple[ReturnPolicy, ReturnPolicyVersion] | None] = {}
    rules_out: list[dict[str, Any]] = []
    ack_lines: list[dict[str, Any]] = []
    for it in items:
        pcode = pol_by_product.get(str(it.get("productCode")))
        if not pcode:
            continue
        if pcode not in cache:
            cache[pcode] = await current_version(db, pcode)
        cur = cache[pcode]
        if cur is None:
            continue
        ver = cur[1]
        row = {
            "lineId": str(it.get("skuCode")),
            "name": it.get("name"),
            "summary": ver.summary_text,
            "type": ver.rules["type"],
        }
        rules_out.append(row)
        if is_special(ver.rules):
            ack_lines.append(row)
    acked = set(sess.return_rules_ack_lines or [])
    need = [r for r in ack_lines if r["lineId"] not in acked]
    return {
        "returnRules": rules_out,
        "ackRequired": bool(need),
        "ackLines": ack_lines,
        "returnRulesAcked": bool(ack_lines) and not need,
    }


async def set_checkout_ack(db: AsyncSession, sess: Any) -> None:
    info = await checkout_return_rules(db, sess)
    sess.return_rules_ack_lines = [r["lineId"] for r in info["ackLines"]]


async def assert_checkout_ack(db: AsyncSession, sess: Any) -> dict[str, Any]:
    info = await checkout_return_rules(db, sess)
    if info["ackRequired"]:
        raise AppError(
            "RETURN_ACK_REQUIRED",
            "Please confirm the return rules",
            http_status=422,
            details={"ackLines": info["ackLines"]},
        )
    return info


# ── admin ───────────────────────────────────────────────────────────────────


async def _audit_row(
    db: AsyncSession, actor: PermissionActor, action: str, code: str, after: dict[str, Any]
) -> None:
    db.add(
        AuditLog(
            audit_code=await next_business_code(db, "AUD"),
            source="real",
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action=action,
            entity="return_policy",
            entity_code=code,
            after_state=json.dumps(after),
        )
    )


def _version_json(v: ReturnPolicyVersion) -> dict[str, Any]:
    return {
        "id": str(v.id),
        "versionCode": v.version_code,
        "version": v.version,
        "rules": v.rules,
        "summaryText": v.summary_text,
        "effectiveFrom": v.effective_from.isoformat(),
        "createdBy": v.created_by,
    }


async def list_policies(db: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(ReturnPolicy, ReturnPolicyVersion)
            .outerjoin(
                ReturnPolicyVersion, ReturnPolicyVersion.id == ReturnPolicy.current_version_id
            )
            .order_by(ReturnPolicy.policy_code)
        )
    ).all()
    cats = (
        await db.execute(
            select(Product.return_policy_code, Product.category_code, func.count())
            .group_by(Product.return_policy_code, Product.category_code)
            .order_by(Product.category_code)
        )
    ).all()
    by_policy: dict[str, list[dict[str, Any]]] = {}
    for pcode, ccode, n in cats:
        by_policy.setdefault(pcode, []).append({"categoryCode": ccode, "products": int(n)})
    return [
        {
            "id": str(p.id),
            "policyCode": p.policy_code,
            "label": p.label,
            "currentVersion": _version_json(v) if v is not None else None,
            "categories": by_policy.get(p.policy_code, []),
        }
        for p, v in rows
    ]


async def list_versions(db: AsyncSession, policy_id: UUID) -> list[dict[str, Any]]:
    if await db.get(ReturnPolicy, policy_id) is None:
        raise AppError("NOT_FOUND", "Policy not found", http_status=404)
    rows = (
        await db.scalars(
            select(ReturnPolicyVersion)
            .where(ReturnPolicyVersion.policy_id == policy_id)
            .order_by(ReturnPolicyVersion.version.desc())
        )
    ).all()
    return [_version_json(v) for v in rows]


def _legacy_type(rules: dict[str, Any]) -> str:
    if rules["type"] == "not_returnable":
        return "non_returnable"
    if rules["type"] == "exchange_only":
        return "exchange_only"
    if rules.get("openedRule") == "sealed_only":
        return "returnable_if_sealed"
    if rules.get("openedRule") == "defective_only":
        return "replacement_only"
    return "returnable"


async def _add_version(
    db: AsyncSession,
    policy: ReturnPolicy,
    rules: RulesIn,
    summary: str | None,
    actor: PermissionActor,
) -> ReturnPolicyVersion:
    data = rules.model_dump(exclude_none=True)
    nxt = (
        await db.scalar(
            select(func.coalesce(func.max(ReturnPolicyVersion.version), 0)).where(
                ReturnPolicyVersion.policy_id == policy.id
            )
        )
        or 0
    ) + 1
    text = (summary or "").strip() or summary_for(data)
    ver = ReturnPolicyVersion(
        version_code=await next_business_code(db, "RPV", pad=5),
        policy_id=policy.id,
        version=int(nxt),
        rules=data,
        summary_text=text,
        effective_from=datetime.now(UTC),
        created_by=actor.employee_id,
    )
    db.add(ver)
    await db.flush()
    policy.current_version_id = ver.id
    policy.version = ver.version
    policy.policy_type = _legacy_type(data)
    policy.window_days = int(data["windowDays"])
    policy.window_hours = int(data["windowDays"]) * 24
    await _audit_row(
        db,
        actor,
        "returns.policy.version_create",
        policy.policy_code,
        {"version": ver.version, "rules": data},
    )
    return ver


async def create_version(
    db: AsyncSession,
    *,
    policy_id: UUID,
    rules: RulesIn,
    summary: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    policy = await db.scalar(
        select(ReturnPolicy).where(ReturnPolicy.id == policy_id).with_for_update()
    )
    if policy is None:
        raise AppError("NOT_FOUND", "Policy not found", http_status=404)
    ver = await _add_version(db, policy, rules, summary, actor)
    await db.commit()
    return _version_json(ver)


async def create_policy(
    db: AsyncSession,
    *,
    policy_code: str,
    label: str,
    rules: RulesIn,
    summary: str | None,
    actor: PermissionActor,
) -> dict[str, Any]:
    if await db.scalar(select(ReturnPolicy.id).where(ReturnPolicy.policy_code == policy_code)):
        raise AppError("CONFLICT", "A policy with this code already exists", http_status=409)
    policy = ReturnPolicy(
        policy_code=policy_code,
        policy_type=_legacy_type(rules.model_dump()),
        window_days=rules.windowDays,
        window_hours=rules.windowDays * 24,
        label=label,
        conditions=[],
        evidence_required=[],
        refund_method="original_payment",
        version=1,
    )
    db.add(policy)
    await db.flush()
    ver = await _add_version(db, policy, rules, summary, actor)
    await db.commit()
    return {"id": str(policy.id), "policyCode": policy.policy_code, "version": _version_json(ver)}
