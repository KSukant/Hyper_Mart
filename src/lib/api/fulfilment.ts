import * as A from "./staffActions";
import { performAction } from "@/lib/orderFlow";
import type { HmActor, HmException, HmOrder, HmPackage, HmPackingTask, HmPickingTask } from "@/store/hmTypes";
import { apiRequest, isApiDataSource, withDataSource } from "./http";
import type { ApiResult } from "./types";

export async function assignWarehouseStaff(
  actor: HmActor,
  orderId: string,
  assignments: { pickerId?: string; packerId?: string; qcId?: string }
): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.assignWarehouseStaffApi(orderId, assignments);
  return withDataSource(
    () =>
      performAction({
        actor,
        action: "assign_warehouse_staff",
        entity: "order",
        id: orderId,
        payload: assignments,
      }) as ApiResult<HmOrder>,
    () => apiRequest<HmOrder>("POST", `/fulfilment/orders/${encodeURIComponent(orderId)}/assign-staff`, { actor, ...assignments })
  );
}

export async function confirmHandover(
  actor: HmActor,
  orderId: string,
  packageIds: string[],
  note?: string
): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.confirmHandoverApi(orderId, packageIds, note);
  return performAction({
    actor,
    action: "confirm_handover",
    entity: "order",
    id: orderId,
    payload: { packageIds, note },
  }) as ApiResult<HmOrder>;
}

export async function startPicking(actor: HmActor, taskIdOrOrderId: string): Promise<ApiResult<HmPickingTask>> {
  if (isApiDataSource()) return A.startPickingApi(taskIdOrOrderId);
  return performAction({ actor, action: "start", entity: "picking_task", id: taskIdOrOrderId }) as ApiResult<HmPickingTask>;
}

export async function scanPickLine(
  actor: HmActor,
  taskIdOrOrderId: string,
  lineId: string,
  barcode: string,
  qty?: number,
  serialNo?: string
): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.scanPickLineApi(taskIdOrOrderId, barcode, qty);
  return performAction({
    actor,
    action: "scan_line",
    entity: "picking_task",
    id: taskIdOrOrderId,
    payload: { lineId, barcode, qty, serialNo },
  }) as ApiResult<HmOrder>;
}

export async function recordPickWeight(
  actor: HmActor,
  taskIdOrOrderId: string,
  lineId: string,
  actualWeightGrams: number,
  managerOverride = false
): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.recordPickWeightApi(taskIdOrOrderId, lineId, actualWeightGrams);
  return performAction({
    actor,
    action: "record_weight",
    entity: "picking_task",
    id: taskIdOrOrderId,
    payload: { lineId, actualWeightGrams, managerOverride },
  }) as ApiResult<HmOrder>;
}

export async function reportPickShortage(
  actor: HmActor,
  taskIdOrOrderId: string,
  lineId: string,
  foundQty: number,
  reason: string
): Promise<ApiResult<HmException>> {
  if (isApiDataSource()) return A.reportPickShortageApi(taskIdOrOrderId, lineId, foundQty, reason);
  return performAction({
    actor,
    action: "report_shortage",
    entity: "picking_task",
    id: taskIdOrOrderId,
    payload: { lineId, foundQty },
    reason,
  }) as ApiResult<HmException>;
}

export async function completePicking(actor: HmActor, taskIdOrOrderId: string): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.completePickingApi(taskIdOrOrderId);
  return performAction({ actor, action: "complete", entity: "picking_task", id: taskIdOrOrderId }) as ApiResult<HmOrder>;
}

export async function startPacking(actor: HmActor, taskIdOrOrderId: string): Promise<ApiResult<HmPackingTask>> {
  if (isApiDataSource()) return A.startPackingApi(taskIdOrOrderId);
  return performAction({ actor, action: "start", entity: "packing_task", id: taskIdOrOrderId }) as ApiResult<HmPackingTask>;
}

export async function scanPackItem(actor: HmActor, taskIdOrOrderId: string, barcode: string): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.scanPackItemApi(taskIdOrOrderId, barcode);
  return performAction({
    actor,
    action: "scan_item",
    entity: "packing_task",
    id: taskIdOrOrderId,
    payload: { barcode },
  }) as ApiResult<HmOrder>;
}

export async function createPackage(
  actor: HmActor,
  taskIdOrOrderId: string,
  packagingType: HmPackage["packagingType"],
  weightKg: number
): Promise<ApiResult<HmPackage>> {
  if (isApiDataSource()) return A.createPackageApi(taskIdOrOrderId, packagingType, weightKg);
  return performAction({
    actor,
    action: "create_package",
    entity: "packing_task",
    id: taskIdOrOrderId,
    payload: { packagingType, weightKg },
  }) as ApiResult<HmPackage>;
}

export async function assignItemToPackage(
  actor: HmActor,
  taskIdOrOrderId: string,
  packageId: string,
  lineId: string
): Promise<ApiResult<{ packageId: string; lineId: string }>> {
  if (isApiDataSource()) return A.assignItemToPackageApi(taskIdOrOrderId, packageId, lineId);
  return performAction({
    actor,
    action: "assign_item",
    entity: "packing_task",
    id: taskIdOrOrderId,
    payload: { packageId, lineId },
  }) as ApiResult<{ packageId: string; lineId: string }>;
}

export async function togglePackageChecklist(
  actor: HmActor,
  taskIdOrOrderId: string,
  packageId: string,
  checkId: string
): Promise<ApiResult<{ packageId: string; checkId: string }>> {
  if (isApiDataSource()) return A.togglePackageChecklistApi(taskIdOrOrderId, packageId, checkId);
  return performAction({
    actor,
    action: "toggle_checklist",
    entity: "packing_task",
    id: taskIdOrOrderId,
    payload: { packageId, checkId },
  }) as ApiResult<{ packageId: string; checkId: string }>;
}

export async function printPackageLabel(
  actor: HmActor,
  taskIdOrOrderId: string,
  packageId: string
): Promise<ApiResult<{ packageId: string }>> {
  if (isApiDataSource()) return A.printPackageLabelApi(taskIdOrOrderId, packageId);
  return performAction({
    actor,
    action: "print_label",
    entity: "packing_task",
    id: taskIdOrOrderId,
    payload: { packageId },
  }) as ApiResult<{ packageId: string }>;
}

export async function sendBackPacking(
  actor: HmActor,
  taskIdOrOrderId: string,
  reason: string
): Promise<ApiResult<HmException>> {
  if (isApiDataSource()) return A.sendBackPackingApi();
  return performAction({
    actor,
    action: "send_back",
    entity: "packing_task",
    id: taskIdOrOrderId,
    reason,
  }) as ApiResult<HmException>;
}

export async function completePacking(actor: HmActor, taskIdOrOrderId: string): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.completePackingApi(taskIdOrOrderId);
  return performAction({ actor, action: "complete", entity: "packing_task", id: taskIdOrOrderId }) as ApiResult<HmOrder>;
}

export async function toggleQcChecklist(
  actor: HmActor,
  qcTaskOrOrderId: string,
  checkId: string
): Promise<ApiResult<{ id: string; checkId: string }>> {
  if (isApiDataSource()) return A.toggleQcChecklistApi(qcTaskOrOrderId, checkId);
  return performAction({
    actor,
    action: "toggle_checklist",
    entity: "qc_task",
    id: qcTaskOrOrderId,
    payload: { checkId },
  }) as ApiResult<{ id: string; checkId: string }>;
}

export async function passQc(
  actor: HmActor,
  qcTaskOrOrderId: string,
  serialNumbers?: Record<string, string[]>
): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.passQcApi(qcTaskOrOrderId);
  return performAction({
    actor,
    action: "pass",
    entity: "qc_task",
    id: qcTaskOrOrderId,
    payload: serialNumbers ? { serialNumbers } : undefined,
  }) as ApiResult<HmOrder>;
}

export async function failQc(actor: HmActor, qcTaskOrOrderId: string, reason: string, photo?: string): Promise<ApiResult<HmException>> {
  if (isApiDataSource()) return A.failQcApi(qcTaskOrOrderId, reason);
  return performAction({
    actor,
    action: "fail",
    entity: "qc_task",
    id: qcTaskOrOrderId,
    payload: { photo },
    reason,
  }) as ApiResult<HmException>;
}

export async function holdQc(actor: HmActor, qcTaskOrOrderId: string, reason: string): Promise<ApiResult<HmException>> {
  if (isApiDataSource()) return A.holdQcApi();
  return performAction({
    actor,
    action: "hold",
    entity: "qc_task",
    id: qcTaskOrOrderId,
    reason,
  }) as ApiResult<HmException>;
}

export async function resolveWarehouseException(
  actor: HmActor,
  exceptionId: string,
  resolutionType: "repick" | "partial_cancel" | "requeue_qc",
  note?: string
): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) {
    return { ok: false, error: { code: "VALIDATION_ERROR", message: "Exceptions are resolved from the order itself in this release." } };
  }
  return performAction({
    actor,
    action: "resolve",
    entity: "exception",
    id: exceptionId,
    payload: { resolutionType },
    reason: note,
  }) as ApiResult<HmOrder>;
}
