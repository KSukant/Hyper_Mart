from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.fulfilment_service import (
    assign_pack_task,
    assign_pick_task,
    assign_qc_inspection,
    complete_pack_task,
    complete_pick_task,
    create_package_for_task,
    decide_qc_inspection,
    get_my_pack_tasks,
    get_my_pick_tasks,
    get_my_qc_inspections,
    get_package_label,
    list_warehouse_pack_tasks,
    list_warehouse_pick_tasks,
    list_warehouse_qc_inspections,
    record_pick_weight,
    report_pick_shortage,
    scan_pick_item,
    start_pack_task,
    start_pick_task,
)

router = APIRouter(prefix="/fulfilment", tags=["fulfilment"])


class AssignEmployeeRequest(StrictRequestModel):
    employeeId: str = Field(..., min_length=2, max_length=32)


class ScanItemRequest(StrictRequestModel):
    code: str = Field(..., min_length=2, max_length=64)
    qty: int = Field(default=1, ge=1)


class RecordWeightRequest(StrictRequestModel):
    lineCode: str = Field(..., min_length=2, max_length=48)
    actualWeightGrams: int = Field(..., ge=1)


class ShortageRequest(StrictRequestModel):
    lineCode: str = Field(..., min_length=2, max_length=48)
    shortQty: int = Field(..., ge=1)
    reason: str = Field(..., min_length=2, max_length=300)
    substituteSkuCode: str | None = Field(default=None, max_length=64)


class PackageItemEntry(StrictRequestModel):
    lineCode: str = Field(..., min_length=2, max_length=48)
    qty: int = Field(..., ge=1)


class CreatePackageRequest(StrictRequestModel):
    packagingType: Literal["Paper bag", "Box S", "Box M", "Box L", "Insulated cold box"] = "Box M"
    weightKg: float = Field(default=1.0, ge=0.01)
    items: list[PackageItemEntry] = Field(..., min_length=1)


class QcCheckEntry(StrictRequestModel):
    checkKey: str = Field(..., min_length=1, max_length=64)
    passed: bool = True
    note: str | None = None


class QcDecideRequest(StrictRequestModel):
    decision: Literal["pass", "fail"]
    checks: list[QcCheckEntry] = Field(default_factory=list)
    reason: str | None = Field(default=None, max_length=300)


# --- PICKING ---


@router.get("/picking")
async def wh_list_pick_tasks(
    actor: Annotated[PermissionActor, require_permission("task.pick.assign")],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
) -> dict[str, Any]:
    wh = actor.warehouse_code if actor.scope == "own_warehouse" else None
    return ok_response(
        {"items": await list_warehouse_pick_tasks(db, warehouse_code=wh, status_filter=status)}
    )


@router.get("/picking/my")
async def picker_my_tasks(
    actor: Annotated[PermissionActor, require_permission("task.pick.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response({"items": await get_my_pick_tasks(db, picker_id=actor.employee_id)})


@router.post("/picking/{task_code}/assign")
async def wh_assign_pick_task(
    task_code: str,
    body: AssignEmployeeRequest,
    actor: Annotated[PermissionActor, require_permission("task.pick.assign")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    wh = actor.warehouse_code if actor.scope == "own_warehouse" else None
    data = await assign_pick_task(
        db,
        task_code=task_code,
        picker_employee_id=body.employeeId,
        scoped_warehouse=wh,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.post("/picking/{task_code}/start")
async def picker_start_task(
    task_code: str,
    actor: Annotated[PermissionActor, require_permission("task.pick.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await start_pick_task(db, task_code=task_code, picker_id=actor.employee_id)
    await db.commit()
    return ok_response(data)


@router.post("/picking/{task_code}/scan")
async def picker_scan_item(
    task_code: str,
    body: ScanItemRequest,
    actor: Annotated[PermissionActor, require_permission("task.pick.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await scan_pick_item(
        db,
        task_code=task_code,
        picker_id=actor.employee_id,
        code=body.code,
        qty=body.qty,
    )
    await db.commit()
    return ok_response(data)


@router.post("/picking/{task_code}/weight")
async def picker_record_weight(
    task_code: str,
    body: RecordWeightRequest,
    actor: Annotated[PermissionActor, require_permission("task.pick.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await record_pick_weight(
        db,
        task_code=task_code,
        picker_id=actor.employee_id,
        line_code=body.lineCode,
        actual_weight_grams=body.actualWeightGrams,
    )
    await db.commit()
    return ok_response(data)


@router.post("/picking/{task_code}/shortage")
async def picker_report_shortage(
    task_code: str,
    body: ShortageRequest,
    actor: Annotated[PermissionActor, require_permission("task.pick.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await report_pick_shortage(
        db,
        task_code=task_code,
        picker_id=actor.employee_id,
        line_code=body.lineCode,
        short_qty=body.shortQty,
        reason=body.reason,
        substitute_sku_code=body.substituteSkuCode,
    )
    await db.commit()
    return ok_response(data)


@router.post("/picking/{task_code}/complete")
async def picker_complete_task(
    task_code: str,
    actor: Annotated[PermissionActor, require_permission("task.pick.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await complete_pick_task(db, task_code=task_code, picker_id=actor.employee_id)
    await db.commit()
    return ok_response(data)


# --- PACKING ---


@router.get("/packing")
async def wh_list_pack_tasks(
    actor: Annotated[PermissionActor, require_permission("task.pick.assign")],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
) -> dict[str, Any]:
    wh = actor.warehouse_code if actor.scope == "own_warehouse" else None
    return ok_response(
        {"items": await list_warehouse_pack_tasks(db, warehouse_code=wh, status_filter=status)}
    )


@router.get("/packing/my")
async def packer_my_tasks(
    actor: Annotated[PermissionActor, require_permission("task.pack.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response({"items": await get_my_pack_tasks(db, packer_id=actor.employee_id)})


@router.post("/packing/{task_code}/assign")
async def wh_assign_pack_task(
    task_code: str,
    body: AssignEmployeeRequest,
    actor: Annotated[PermissionActor, require_permission("task.pick.assign")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    wh = actor.warehouse_code if actor.scope == "own_warehouse" else None
    data = await assign_pack_task(
        db,
        task_code=task_code,
        packer_employee_id=body.employeeId,
        scoped_warehouse=wh,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.post("/packing/{task_code}/start")
async def packer_start_task(
    task_code: str,
    actor: Annotated[PermissionActor, require_permission("task.pack.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await start_pack_task(db, task_code=task_code, packer_id=actor.employee_id)
    await db.commit()
    return ok_response(data)


@router.post("/packing/{task_code}/packages", status_code=201)
async def packer_create_package(
    task_code: str,
    body: CreatePackageRequest,
    actor: Annotated[PermissionActor, require_permission("task.pack.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await create_package_for_task(
        db,
        task_code=task_code,
        packer_id=actor.employee_id,
        packaging_type=body.packagingType,
        weight_kg=body.weightKg,
        items=[it.model_dump() for it in body.items],
    )
    await db.commit()
    return ok_response(data)


@router.get("/packing/{task_code}/packages/{package_code}/label")
async def packer_package_label(
    task_code: str,
    package_code: str,
    actor: Annotated[PermissionActor, require_permission("task.pack.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await get_package_label(
        db,
        task_code=task_code,
        package_code=package_code,
        packer_id=actor.employee_id,
    )
    await db.commit()
    return ok_response(data)


@router.post("/packing/{task_code}/complete")
async def packer_complete_task(
    task_code: str,
    actor: Annotated[PermissionActor, require_permission("task.pack.complete")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await complete_pack_task(db, task_code=task_code, packer_id=actor.employee_id)
    await db.commit()
    return ok_response(data)


# --- QUALITY CHECK ---


@router.get("/qc")
async def wh_list_qc_tasks(
    actor: Annotated[PermissionActor, require_permission("task.pick.assign")],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(default=None),
) -> dict[str, Any]:
    wh = actor.warehouse_code if actor.scope == "own_warehouse" else None
    return ok_response(
        {"items": await list_warehouse_qc_inspections(db, warehouse_code=wh, status_filter=status)}
    )


@router.get("/qc/my")
async def qc_my_inspections(
    actor: Annotated[PermissionActor, require_permission("qc.decide")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    return ok_response({"items": await get_my_qc_inspections(db, qc_id=actor.employee_id)})


@router.post("/qc/{qc_code}/assign")
async def wh_assign_qc(
    qc_code: str,
    body: AssignEmployeeRequest,
    actor: Annotated[PermissionActor, require_permission("task.pick.assign")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    wh = actor.warehouse_code if actor.scope == "own_warehouse" else None
    data = await assign_qc_inspection(
        db,
        qc_code=qc_code,
        qc_employee_id=body.employeeId,
        scoped_warehouse=wh,
        actor_id=actor.employee_id,
        actor_role=actor.role_code,
    )
    await db.commit()
    return ok_response(data)


@router.post("/qc/{qc_code}/decide")
async def qc_decide(
    qc_code: str,
    body: QcDecideRequest,
    actor: Annotated[PermissionActor, require_permission("qc.decide")],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict[str, Any]:
    data = await decide_qc_inspection(
        db,
        qc_code=qc_code,
        qc_id=actor.employee_id,
        decision=body.decision,
        checks=[c.model_dump() for c in body.checks],
        reason=body.reason,
    )
    await db.commit()
    return ok_response(data)
