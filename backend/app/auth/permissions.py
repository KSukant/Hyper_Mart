from __future__ import annotations

import json
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal, cast
from uuid import UUID

from fastapi import Depends, FastAPI, Request
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute
from redis.asyncio import Redis
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import Select

from app.auth.deps import (
    AuthActor,
    CustomerActor,
    StaffActor,
    _load_customer_actor,
    _load_staff_actor,
    get_current_actor,
    get_current_customer,
    get_current_staff_pending_ok,
)
from app.auth.permission_matrix import (
    PROD_DISABLED_PERMISSIONS,
    Scope,
    is_locked_rule_violation,
)
from app.auth.sessions import ActiveSession
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.db.session import get_redis, get_session
from app.models.identity import Permission, Role, RolePermission, Staff, StaffPermissionOverride

_EFF_CACHE_PREFIX = "hm:rbac:eff:"
_EFF_CACHE_TTL_SECONDS = 300


@dataclass(frozen=True, slots=True)
class AccessMarker:
    kind: Literal["permission", "any_permission", "customer", "actor", "staff_pending_ok", "public"]
    permissions: tuple[str, ...] = ()


@dataclass(slots=True)
class PermissionActor:
    staff_id: UUID
    employee_id: str
    role_code: str
    tier: int
    warehouse_code: str | None
    scope: Scope
    permissions: dict[str, Scope]
    staff: Staff
    session: ActiveSession


async def invalidate_staff_permissions_cache(redis: Redis, staff_id: UUID) -> None:
    await redis.delete(f"{_EFF_CACHE_PREFIX}{staff_id}")


async def invalidate_role_permissions_cache(
    db: AsyncSession,
    redis: Redis,
    role_code: str,
) -> None:
    staff_ids = (await db.scalars(select(Staff.id).where(Staff.role_code == role_code))).all()
    if staff_ids:
        await redis.delete(*(f"{_EFF_CACHE_PREFIX}{sid}" for sid in staff_ids))


async def compute_effective_permissions(
    db: AsyncSession,
    redis: Redis,
    staff: Staff,
    settings: Settings,
    *,
    use_cache: bool = True,
) -> dict[str, Scope]:
    cache_key = f"{_EFF_CACHE_PREFIX}{staff.id}"
    if use_cache:
        cached = await redis.get(cache_key)
        if cached:
            try:
                parsed = json.loads(cached)
                if (
                    parsed.get("roleCode") == staff.role_code
                    and parsed.get("warehouseCode") == staff.warehouse_code
                ):
                    grants = cast(dict[str, Scope], parsed["grants"])
                    if settings.APP_ENV == "production":
                        return {
                            k: v for k, v in grants.items() if k not in PROD_DISABLED_PERMISSIONS
                        }
                    return grants
            except Exception:
                pass

    role_rows = (
        await db.execute(
            select(Permission.code, RolePermission.scope)
            .join(RolePermission, RolePermission.permission_id == Permission.id)
            .join(Role, Role.id == RolePermission.role_id)
            .where(Role.code == staff.role_code)
        )
    ).all()
    effective: dict[str, Scope] = {p_code: cast(Scope, scope) for p_code, scope in role_rows}

    now = datetime.now(UTC)
    override_rows = (
        await db.execute(
            select(Permission.code, StaffPermissionOverride.allow, StaffPermissionOverride.scope)
            .join(
                StaffPermissionOverride,
                StaffPermissionOverride.permission_id == Permission.id,
            )
            .where(
                StaffPermissionOverride.staff_id == staff.id,
                or_(
                    StaffPermissionOverride.expires_at.is_(None),
                    StaffPermissionOverride.expires_at > now,
                ),
            )
        )
    ).all()

    for p_code, allow, ov_scope in override_rows:
        if allow:
            if is_locked_rule_violation(staff.role_code, p_code, allow=True) is None:
                effective[p_code] = cast(Scope, ov_scope)
        else:
            if is_locked_rule_violation(staff.role_code, p_code, allow=False) is None:
                effective.pop(p_code, None)

    if use_cache:
        payload = json.dumps(
            {
                "roleCode": staff.role_code,
                "warehouseCode": staff.warehouse_code,
                "grants": effective,
            }
        )
        await redis.set(cache_key, payload, ex=_EFF_CACHE_TTL_SECONDS)

    if settings.APP_ENV == "production":
        return {k: v for k, v in effective.items() if k not in PROD_DISABLED_PERMISSIONS}
    return effective


async def _resolve_staff_with_permissions(
    request: Request,
    db: AsyncSession,
    redis: Redis,
    settings: Settings,
) -> tuple[StaffActor, dict[str, Scope]]:
    staff_actor = await _load_staff_actor(request, db, redis, settings)
    if staff_actor is None:
        cust_actor = await _load_customer_actor(request, db, redis, settings)
        if cust_actor is not None:
            raise AppError(
                code="FORBIDDEN",
                message="You do not have permission to access staff resources",
                http_status=403,
            )
        raise AppError(
            code="UNAUTHENTICATED",
            message="Staff authentication required",
            http_status=401,
        )

    if staff_actor.session.tier == 1 and not staff_actor.session.totp_verified:
        raise AppError(
            code="TOTP_REQUIRED",
            message="Two-factor verification is required for this role",
            http_status=403,
        )
    if staff_actor.staff.must_change_secret:
        raise AppError(
            code="SECRET_CHANGE_REQUIRED",
            message="You must change your password or PIN before continuing",
            http_status=403,
        )

    perms = await compute_effective_permissions(db, redis, staff_actor.staff, settings)
    return staff_actor, perms


def require_permission(permission_code: str) -> Any:
    """FastAPI dependency enforcing a single RBAC permission and returning PermissionActor."""

    async def _dependency(
        request: Request,
        db: AsyncSession = Depends(get_session),
        redis: Redis = Depends(get_redis),
        settings: Settings = Depends(get_settings),
    ) -> PermissionActor:
        if settings.APP_ENV == "production" and permission_code in PROD_DISABLED_PERMISSIONS:
            raise AppError(
                code="FORBIDDEN",
                message=f"You do not have permission to {permission_code}",
                http_status=403,
            )

        staff_actor, perms = await _resolve_staff_with_permissions(request, db, redis, settings)
        scope = perms.get(permission_code)
        if scope is None:
            raise AppError(
                code="FORBIDDEN",
                message=f"You do not have permission to {permission_code}",
                http_status=403,
            )

        return PermissionActor(
            staff_id=staff_actor.staff.id,
            employee_id=staff_actor.staff.employee_id,
            role_code=staff_actor.staff.role_code,
            tier=staff_actor.session.tier or 3,
            warehouse_code=staff_actor.staff.warehouse_code,
            scope=scope,
            permissions=perms,
            staff=staff_actor.staff,
            session=staff_actor.session,
        )

    _dependency._access_marker = AccessMarker(  # type: ignore[attr-defined]
        kind="permission", permissions=(permission_code,)
    )
    return Depends(_dependency)


def require_any_permission(permission_codes: Sequence[str]) -> Any:
    """FastAPI dependency enforcing at least one permission from a set."""
    codes_tuple = tuple(permission_codes)

    async def _dependency(
        request: Request,
        db: AsyncSession = Depends(get_session),
        redis: Redis = Depends(get_redis),
        settings: Settings = Depends(get_settings),
    ) -> PermissionActor:
        staff_actor, perms = await _resolve_staff_with_permissions(request, db, redis, settings)
        matched_scopes = [
            perms[c]
            for c in codes_tuple
            if c in perms
            and not (settings.APP_ENV == "production" and c in PROD_DISABLED_PERMISSIONS)
        ]
        if not matched_scopes:
            raise AppError(
                code="FORBIDDEN",
                message="You do not have permission to perform this action",
                http_status=403,
            )

        chosen_scope: Scope = "all" if "all" in matched_scopes else matched_scopes[0]
        return PermissionActor(
            staff_id=staff_actor.staff.id,
            employee_id=staff_actor.staff.employee_id,
            role_code=staff_actor.staff.role_code,
            tier=staff_actor.session.tier or 3,
            warehouse_code=staff_actor.staff.warehouse_code,
            scope=chosen_scope,
            permissions=perms,
            staff=staff_actor.staff,
            session=staff_actor.session,
        )

    _dependency._access_marker = AccessMarker(  # type: ignore[attr-defined]
        kind="any_permission", permissions=codes_tuple
    )
    return Depends(_dependency)


def require_customer() -> Any:
    """FastAPI dependency enforcing customer-only access."""

    async def _dependency(
        actor: CustomerActor = Depends(get_current_customer),
    ) -> CustomerActor:
        return actor

    _dependency._access_marker = AccessMarker(kind="customer")  # type: ignore[attr-defined]
    return Depends(_dependency)


def require_authenticated_actor() -> Any:
    """FastAPI dependency allowing either an authenticated customer or staff member."""

    async def _dependency(actor: AuthActor = Depends(get_current_actor)) -> AuthActor:
        return actor

    _dependency._access_marker = AccessMarker(kind="actor")  # type: ignore[attr-defined]
    return Depends(_dependency)


def require_staff() -> Any:
    """FastAPI dependency for any authenticated staff member (resolved with permissions)."""

    async def _dependency(
        request: Request,
        db: AsyncSession = Depends(get_session),
        redis: Redis = Depends(get_redis),
        settings: Settings = Depends(get_settings),
    ) -> PermissionActor:
        staff_actor, perms = await _resolve_staff_with_permissions(request, db, redis, settings)
        return PermissionActor(
            staff_id=staff_actor.staff.id,
            employee_id=staff_actor.staff.employee_id,
            role_code=staff_actor.staff.role_code,
            tier=staff_actor.session.tier or 3,
            warehouse_code=staff_actor.staff.warehouse_code,
            scope="all",
            permissions=perms,
            staff=staff_actor.staff,
            session=staff_actor.session,
        )

    _dependency._access_marker = AccessMarker(kind="actor")  # type: ignore[attr-defined]
    return Depends(_dependency)


def require_staff_pending_ok() -> Any:
    """FastAPI dependency for TOTP/password-change endpoints before TOTP is completed."""

    async def _dependency(
        actor: StaffActor = Depends(get_current_staff_pending_ok),
    ) -> StaffActor:
        return actor

    _dependency._access_marker = AccessMarker(kind="staff_pending_ok")  # type: ignore[attr-defined]
    return Depends(_dependency)


def public() -> Any:
    """Explicit marker for intentionally public endpoints."""

    async def _dependency() -> None:
        return None

    _dependency._access_marker = AccessMarker(kind="public")  # type: ignore[attr-defined]
    return Depends(_dependency)


# ---------------------------------------------------------------------------
# Scope & ownership enforcement helpers (404 NOT_FOUND for IDOR protection)
# ---------------------------------------------------------------------------


def assert_warehouse_scope(
    actor: PermissionActor,
    record_warehouse_code: str | None,
) -> None:
    if actor.scope == "all" or actor.role_code == "super_admin":
        return
    if actor.scope == "own_warehouse" and (
        not actor.warehouse_code or record_warehouse_code != actor.warehouse_code
    ):
        raise AppError(code="NOT_FOUND", message="Resource not found", http_status=404)


def assert_assigned_scope(
    actor: PermissionActor,
    assigned_staff_id: UUID | None,
) -> None:
    if actor.scope == "all" or actor.role_code == "super_admin":
        return
    if actor.scope == "assigned_only" and assigned_staff_id != actor.staff_id:
        raise AppError(code="NOT_FOUND", message="Resource not found", http_status=404)


def assert_customer_owns(customer_id: UUID, record_customer_id: UUID) -> None:
    if customer_id != record_customer_id:
        raise AppError(code="NOT_FOUND", message="Resource not found", http_status=404)


def apply_warehouse_scope[*Ts](
    stmt: Select[*Ts],
    warehouse_col: Any,
    actor: PermissionActor,
) -> Select[*Ts]:
    if actor.scope == "all" or actor.role_code == "super_admin":
        return stmt
    if actor.scope == "own_warehouse":
        if not actor.warehouse_code:
            return stmt.where(warehouse_col.is_(None) & warehouse_col.is_not(None))
        return stmt.where(warehouse_col == actor.warehouse_code)
    return stmt


def apply_assigned_scope[*Ts](
    stmt: Select[*Ts],
    assignee_col: Any,
    actor: PermissionActor,
) -> Select[*Ts]:
    if actor.scope == "all" or actor.role_code == "super_admin":
        return stmt
    if actor.scope == "assigned_only":
        return stmt.where(assignee_col == actor.staff_id)
    return stmt


def apply_customer_scope[*Ts](
    stmt: Select[*Ts],
    customer_col: Any,
    customer_id: UUID,
) -> Select[*Ts]:
    return stmt.where(customer_col == customer_id)


# ---------------------------------------------------------------------------
# Deny-by-default route walker
# ---------------------------------------------------------------------------


def _collect_markers(dependant: Dependant) -> list[AccessMarker]:
    markers: list[AccessMarker] = []
    call: Callable[..., Any] | None = dependant.call
    if call is not None:
        marker = getattr(call, "_access_marker", None)
        if isinstance(marker, AccessMarker):
            markers.append(marker)
    for sub in dependant.dependencies:
        markers.extend(_collect_markers(sub))
    return markers


def _iter_api_routes(routes: Sequence[Any], prefix: str = "") -> list[tuple[str, APIRoute]]:
    collected: list[tuple[str, APIRoute]] = []
    for route in routes:
        if isinstance(route, APIRoute):
            collected.append((f"{prefix}{route.path}", route))
        else:
            orig_router = getattr(route, "original_router", None)
            inc_ctx = getattr(route, "include_context", None)
            if orig_router is not None and inc_ctx is not None:
                sub_prefix = f"{prefix}{getattr(inc_ctx, 'prefix', '')}"
                collected.extend(_iter_api_routes(orig_router.routes, sub_prefix))
    return collected


def find_undeclared_routes(application: FastAPI, api_prefix: str = "/api/v1") -> list[str]:
    """Return any route under api_prefix that lacks an explicit access declaration."""
    undeclared: list[str] = []
    for full_path, route in _iter_api_routes(application.routes):
        if not full_path.startswith(api_prefix):
            continue
        markers = _collect_markers(route.dependant)
        if len(markers) == 0:
            methods = ",".join(sorted(route.methods or set()))
            undeclared.append(f"{methods} {full_path}")
    return undeclared


def assert_all_routes_declared(application: FastAPI, api_prefix: str = "/api/v1") -> None:
    undeclared = find_undeclared_routes(application, api_prefix=api_prefix)
    if undeclared:
        raise RuntimeError(
            "Deny-by-default violation: routes missing access declaration: " + ", ".join(undeclared)
        )
