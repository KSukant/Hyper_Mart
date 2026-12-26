import * as A from "./staffActions";
import { performAction } from "@/lib/orderFlow";
import type { HmActor, HmException, HmOrder, HmPackage, HmPackingTask, HmPickingTask } from "@/store/hmTypes";
import { apiRequest, withDataSource } from "./http";
import type { ApiResult } from "./types";

export async function assignWarehouseStaff(
  actor: HmActor,
  orderId: string,
  assignments: { pickerId?: string; packerId?: string; qcId?: string }
): Promise<ApiResult<HmOrder>> {
  return A.assignWarehouseStaffApi(orderId, assignments);
}

export async function confirmHandover(
  actor: HmActor,
  orderId: string,
  packageIds: string[],
  note?: string
): Promise<ApiResult<HmOrder>> {
  return A.confirmHandoverApi(orderId, packageIds, note);
}

export async function startPicking(actor: HmActor, taskIdOrOrderId: string): Promise<ApiResult<HmPickingTask>> {
  return A.startPickingApi(taskIdOrOrderId);
}

export async function scanPickLine(
  actor: HmActor,
  taskIdOrOrderId: string,
  lineId: string,
  barcode: string,
  qty?: number,
  serialNo?: string
): Promise<ApiResult<HmOrder>> {
  return A.scanPickLineApi(taskIdOrOrderId, barcode, qty);
}

export async function recordPickWeight(
  actor: HmActor,
  taskIdOrOrderId: string,
  lineId: string,
  actualWeightGrams: number,
  managerOverride = false
): Promise<ApiResult<HmOrder>> {
  return A.recordPickWeightApi(taskIdOrOrderId, lineId, actualWeightGrams);
}

export async function reportPickShortage(
  actor: HmActor,
  taskIdOrOrderId: string,
  lineId: string,
  foundQty: number,
  reason: string
): Promise<ApiResult<HmException>> {
  return A.reportPickShortageApi(taskIdOrOrderId, lineId, foundQty, reason);
}

export async function completePicking(actor: HmActor, taskIdOrOrderId: string): Promise<ApiResult<HmOrder>> {
  return A.completePickingApi(taskIdOrOrderId);
}

export async function startPacking(actor: HmActor, taskIdOrOrderId: string): Promise<ApiResult<HmPackingTask>> {
  return A.startPackingApi(taskIdOrOrderId);
}

export async function scanPackItem(actor: HmActor, taskIdOrOrderId: string, barcode: string): Promise<ApiResult<HmOrder>> {
  return A.scanPackItemApi(taskIdOrOrderId, barcode);
}

export async function createPackage(
  actor: HmActor,
  taskIdOrOrderId: string,
  packagingType: HmPackage["packagingType"],
  weightKg: number
): Promise<ApiResult<HmPackage>> {
  return A.createPackageApi(taskIdOrOrderId, packagingType, weightKg);
}

export async function assignItemToPackage(
  actor: HmActor,
  taskIdOrOrderId: string,
  packageId: string,
  lineId: string
): Promise<ApiResult<{ packageId: string; lineId: string }>> {
  return A.assignItemToPackageApi(taskIdOrOrderId, packageId, lineId);
}

export async function togglePackageChecklist(
  actor: HmActor,
  taskIdOrOrderId: string,
  packageId: string,
  checkId: string
): Promise<ApiResult<{ packageId: string; checkId: string }>> {
  return A.togglePackageChecklistApi(taskIdOrOrderId, packageId, checkId);
}

export async function printPackageLabel(
  actor: HmActor,
  taskIdOrOrderId: string,
  packageId: string
): Promise<ApiResult<{ packageId: string }>> {
  return A.printPackageLabelApi(taskIdOrOrderId, packageId);
}

export async function sendBackPacking(
  actor: HmActor,
  taskIdOrOrderId: string,
  reason: string
): Promise<ApiResult<HmException>> {
  return A.sendBackPackingApi();
}

export async function completePacking(actor: HmActor, taskIdOrOrderId: string): Promise<ApiResult<HmOrder>> {
  return A.completePackingApi(taskIdOrOrderId);
}

export async function toggleQcChecklist(
  actor: HmActor,
  qcTaskOrOrderId: string,
  checkId: string
): Promise<ApiResult<{ id: string; checkId: string }>> {
  return A.toggleQcChecklistApi(qcTaskOrOrderId, checkId);
}

export async function passQc(
  actor: HmActor,
  qcTaskOrOrderId: string,
  serialNumbers?: Record<string, string[]>
): Promise<ApiResult<HmOrder>> {
  return A.passQcApi(qcTaskOrOrderId);
}

export async function failQc(actor: HmActor, qcTaskOrOrderId: string, reason: string, photo?: string): Promise<ApiResult<HmException>> {
  return A.failQcApi(qcTaskOrOrderId, reason);
}

export async function holdQc(actor: HmActor, qcTaskOrOrderId: string, reason: string): Promise<ApiResult<HmException>> {
  return A.holdQcApi();
}

export async function resolveWarehouseException(
  actor: HmActor,
  exceptionId: string,
  resolutionType: "repick" | "partial_cancel" | "requeue_qc",
  note?: string
): Promise<ApiResult<HmOrder>> {
  {
    return { ok: false, error: { code: "VALIDATION_ERROR", message: "Exceptions are resolved from the order itself in this release." } };
  }
}
