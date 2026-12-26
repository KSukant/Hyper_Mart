from __future__ import annotations

import json
from collections import defaultdict
from datetime import datetime
from typing import Any

from redis.asyncio import Redis
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permission_matrix import (
    LOCKED_ROLE_PAIRS,
    Scope,
    validate_override_rule,
    validate_role_grants,
)
from app.auth.permissions import (
    PermissionActor,
    compute_effective_permissions,
    invalidate_role_permissions_cache,
    invalidate_staff_permissions_cache,
)
from app.core.config import Settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.models.governance import AuditLog
from app.models.identity import (
    Permission,
    Role,
    RolePermission,
    Staff,
    StaffPermissionOverride,
)


async def list_permissions_grouped(db: AsyncSession) -> dict[str, list[dict[str, Any]]]:
    rows = (await db.scalars(select(Permission).order_by(Permission.module, Permission.code))).all()
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for perm in rows:
        grouped[perm.module].append(
            {
                "code": perm.code,
                "module": perm.module,
                "description": perm.description,
                "locked": perm.locked,
                "lockedReason": perm.locked_reason,
            }
        )
    return dict(grouped)


async def list_roles_summary(db: AsyncSession) -> list[dict[str, Any]]:
    roles = (await db.scalars(select(Role).order_by(Role.tier, Role.code))).all()
    rps = (await db.scalars(select(RolePermission))).all()
    counts: dict[Any, int] = defaultdict(int)
    for rp in rps:
        counts[rp.role_id] += 1
    return [
        {
            "code": r.code,
            "label": r.label,
            "portal": r.portal,
            "tier": r.tier,
            "description": r.description,
            "grantsCount": counts[r.id],
        }
        for r in roles
    ]


async def get_role_grants(db: AsyncSession, role_code: str) -> dict[str, Any]:
    role = await db.scalar(select(Role).where(Role.code == role_code))
    if role is None:
        raise AppError(code="NOT_FOUND", message=f"Role '{role_code}' not found", http_status=404)

    rows = (
        await db.execute(
            select(Permission.code, Permission.module, RolePermission.scope, RolePermission.locked)
            .join(RolePermission, RolePermission.permission_id == Permission.id)
            .where(RolePermission.role_id == role.id)
            .order_by(Permission.module, Permission.code)
        )
    ).all()
    return {
        "role": {
            "code": role.code,
            "label": role.label,
            "portal": role.portal,
            "tier": role.tier,
        },
        "grants": [
            {"permission": p_code, "module": module, "scope": scope, "locked": locked}
            for p_code, module, scope, locked in rows
        ],
    }


async def update_role_grants(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    role_code: str,
    grants_list: list[tuple[str, Scope]],
    reason: str,
) -> dict[str, Any]:
    cleaned_reason = reason.strip()
    if len(cleaned_reason) < 3:
        raise AppError(
            code="VALIDATION_ERROR",
            message="A reason (at least 3 characters) is required",
            http_status=422,
        )

    role = await db.scalar(select(Role).where(Role.code == role_code))
    if role is None:
        raise AppError(code="NOT_FOUND", message=f"Role '{role_code}' not found", http_status=404)

    desired: dict[str, Scope] = {perm: scope for perm, scope in grants_list}
    validate_role_grants(role_code, desired)

    # Current grants
    current_rows = (
        await db.execute(
            select(RolePermission.id, Permission.code, RolePermission.scope)
            .join(Permission, Permission.id == RolePermission.permission_id)
            .where(RolePermission.role_id == role.id)
        )
    ).all()
    before_map: dict[str, str] = {p_code: scope for _, p_code, scope in current_rows}

    perm_map = {
        p.code: p.id
        for p in (
            await db.scalars(select(Permission).where(Permission.code.in_(list(desired.keys()))))
        ).all()
    }
    if len(perm_map) != len(desired):
        missing = sorted(set(desired) - set(perm_map))
        raise AppError(
            code="UNKNOWN_PERMISSION",
            message=f"Unknown permissions: {', '.join(missing)}",
            http_status=422,
        )

    added = sorted(set(desired) - set(before_map))
    removed = sorted(set(before_map) - set(desired))
    changed = sorted(k for k in (set(desired) & set(before_map)) if desired[k] != before_map[k])

    if removed:
        remove_perm_ids = (
            await db.scalars(select(Permission.id).where(Permission.code.in_(removed)))
        ).all()
        await db.execute(
            delete(RolePermission).where(
                RolePermission.role_id == role.id,
                RolePermission.permission_id.in_(remove_perm_ids),
            )
        )

    for p_code, scope in desired.items():
        pid = perm_map[p_code]
        is_locked = (role_code, p_code) in LOCKED_ROLE_PAIRS
        await db.execute(
            pg_insert(RolePermission)
            .values(role_id=role.id, permission_id=pid, scope=scope, locked=is_locked)
            .on_conflict_do_update(
                index_elements=["role_id", "permission_id"],
                set_={"scope": scope, "locked": is_locked},
            )
        )

    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="rbac.role_grants_updated",
            entity="role",
            entity_code=role_code,
            before_state=json.dumps(before_map, sort_keys=True),
            after_state=json.dumps(desired, sort_keys=True),
            reason=cleaned_reason,
        )
    )

    affected_staff = (
        await db.scalars(select(Staff).where(Staff.role_code == role_code, Staff.active.is_(True)))
    ).all()
    from uuid import uuid4

    from app.services.notification_service import enqueue_event, notification_target_for_staff

    for st in affected_staff:
        await enqueue_event(
            db,
            event_type="rbac.alert",
            recipient_type="staff",
            recipient_id=notification_target_for_staff(st),
            target_role=role_code,
            data={"message": "Your permissions were changed"},
            channels=("in_app",),
            dedupe_key=f"rbac-role:{role_code}:{st.employee_id}:{uuid4().hex}",
            notif_type="security",
        )

    await db.commit()
    await invalidate_role_permissions_cache(db, redis, role_code)

    return {
        "roleCode": role_code,
        "added": added,
        "removed": removed,
        "changed": changed,
        "grantsCount": len(desired),
    }


async def list_staff_overrides(db: AsyncSession, employee_id: str) -> list[dict[str, Any]]:
    emp_code = employee_id.strip().upper()
    staff = await db.scalar(select(Staff).where(Staff.employee_id == emp_code))
    if staff is None:
        raise AppError(code="NOT_FOUND", message="Staff account not found", http_status=404)

    rows = (
        await db.execute(
            select(StaffPermissionOverride, Permission.code)
            .join(Permission, Permission.id == StaffPermissionOverride.permission_id)
            .where(StaffPermissionOverride.staff_id == staff.id)
            .order_by(Permission.code)
        )
    ).all()
    return [
        {
            "permission": p_code,
            "allow": ov.allow,
            "scope": ov.scope,
            "reason": ov.reason,
            "expiresAt": ov.expires_at.isoformat() if ov.expires_at else None,
            "updatedAt": ov.updated_at.isoformat(),
        }
        for ov, p_code in rows
    ]


async def upsert_staff_override(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    employee_id: str,
    permission_code: str,
    allow: bool,
    scope: Scope,
    reason: str,
    expires_at: datetime | None,
) -> dict[str, Any]:
    cleaned_reason = reason.strip()
    if len(cleaned_reason) < 3:
        raise AppError(
            code="VALIDATION_ERROR",
            message="A reason (at least 3 characters) is required",
            http_status=422,
        )

    emp_code = employee_id.strip().upper()
    staff = await db.scalar(select(Staff).where(Staff.employee_id == emp_code))
    if staff is None:
        raise AppError(code="NOT_FOUND", message="Staff account not found", http_status=404)
    if actor.staff is not None and actor.staff.id == staff.id:
        raise AppError(
            code="SELF_CHANGE_FORBIDDEN",
            message="You cannot change your own permissions.",
            http_status=409,
        )

    validate_override_rule(staff.role_code, permission_code, allow=allow)
    perm = await db.scalar(select(Permission).where(Permission.code == permission_code))
    if perm is None:
        raise AppError(
            code="UNKNOWN_PERMISSION",
            message=f"Unknown permission '{permission_code}'",
            http_status=422,
        )

    await db.execute(
        pg_insert(StaffPermissionOverride)
        .values(
            staff_id=staff.id,
            permission_id=perm.id,
            allow=allow,
            scope=scope,
            reason=cleaned_reason,
            expires_at=expires_at,
            granted_by=actor.staff_id,
        )
        .on_conflict_do_update(
            index_elements=["staff_id", "permission_id"],
            set_={
                "allow": allow,
                "scope": scope,
                "reason": cleaned_reason,
                "expires_at": expires_at,
                "granted_by": actor.staff_id,
            },
        )
    )

    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="rbac.staff_override_set",
            entity="staff",
            entity_code=staff.employee_id,
            after_state=json.dumps(
                {
                    "permission": permission_code,
                    "allow": allow,
                    "scope": scope,
                    "expiresAt": expires_at.isoformat() if expires_at else None,
                }
            ),
            reason=cleaned_reason,
        )
    )
    from uuid import uuid4

    from app.services.notification_service import enqueue_event, notification_target_for_staff

    await enqueue_event(
        db,
        event_type="rbac.alert",
        recipient_type="staff",
        recipient_id=notification_target_for_staff(staff),
        target_role=staff.role_code,
        data={"message": "Your permissions were changed"},
        channels=("in_app",),
        dedupe_key=f"rbac-ovr:{staff.employee_id}:{permission_code}:{uuid4().hex}",
        notif_type="security",
    )

    await db.commit()
    await invalidate_staff_permissions_cache(redis, staff.id)

    return {
        "employeeId": staff.employee_id,
        "permission": permission_code,
        "allow": allow,
        "scope": scope,
        "expiresAt": expires_at.isoformat() if expires_at else None,
    }


async def delete_staff_override(
    db: AsyncSession,
    redis: Redis,
    *,
    actor: PermissionActor,
    employee_id: str,
    permission_code: str,
    reason: str,
) -> dict[str, Any]:
    emp_code = employee_id.strip().upper()
    staff = await db.scalar(select(Staff).where(Staff.employee_id == emp_code))
    if staff is None:
        raise AppError(code="NOT_FOUND", message="Staff account not found", http_status=404)

    perm = await db.scalar(select(Permission).where(Permission.code == permission_code))
    if perm is None:
        raise AppError(
            code="UNKNOWN_PERMISSION",
            message=f"Unknown permission '{permission_code}'",
            http_status=422,
        )

    res = await db.execute(
        delete(StaffPermissionOverride).where(
            StaffPermissionOverride.staff_id == staff.id,
            StaffPermissionOverride.permission_id == perm.id,
        )
    )
    if (res.rowcount or 0) == 0:  # type: ignore[attr-defined]
        raise AppError(code="NOT_FOUND", message="Permission override not found", http_status=404)

    audit_code = await next_business_code(db, "AUD")
    db.add(
        AuditLog(
            audit_code=audit_code,
            actor_id=actor.employee_id,
            actor_role=actor.role_code,
            action="rbac.staff_override_removed",
            entity="staff",
            entity_code=staff.employee_id,
            before_state=json.dumps({"permission": permission_code}),
            reason=reason.strip() or "Removed by admin",
        )
    )
    from uuid import uuid4

    from app.services.notification_service import enqueue_event, notification_target_for_staff

    await enqueue_event(
        db,
        event_type="rbac.alert",
        recipient_type="staff",
        recipient_id=notification_target_for_staff(staff),
        target_role=staff.role_code,
        data={"message": "Your permissions were changed"},
        channels=("in_app",),
        dedupe_key=f"rbac-ovr:{staff.employee_id}:{permission_code}:{uuid4().hex}",
        notif_type="security",
    )

    await db.commit()
    await invalidate_staff_permissions_cache(redis, staff.id)
    return {"deleted": True, "employeeId": staff.employee_id, "permission": permission_code}


async def get_staff_effective_permissions(
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
    *,
    employee_id: str,
) -> dict[str, Any]:
    emp_code = employee_id.strip().upper()
    staff = await db.scalar(select(Staff).where(Staff.employee_id == emp_code))
    if staff is None:
        raise AppError(code="NOT_FOUND", message="Staff account not found", http_status=404)

    effective = await compute_effective_permissions(db, redis, staff, settings, use_cache=False)
    return {
        "employeeId": staff.employee_id,
        "roleCode": staff.role_code,
        "warehouseCode": staff.warehouse_code,
        "active": staff.active,
        "grants": effective,
    }
