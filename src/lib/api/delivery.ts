import * as A from "./staffActions";
import { performAction } from "@/lib/orderFlow";
import { useHm } from "@/store/hm";
import type { HmActor, HmDeliveryAssignment, HmOrder } from "@/store/hmTypes";
import { apiRequest, isApiDataSource, withDataSource } from "./http";
import type { ApiResult } from "./types";

export async function listDeliveryAssignments(partnerId?: string): Promise<ApiResult<HmDeliveryAssignment[]>> {
  return withDataSource(
    () => ({
      ok: true,
      data: useHm.getState().deliveryAssignments.filter((d) => !partnerId || d.partnerId === partnerId),
    }),
    () => apiRequest<HmDeliveryAssignment[]>("GET", `/delivery${partnerId ? `?partnerId=${encodeURIComponent(partnerId)}` : ""}`)
  );
}

export async function assignDeliveryPartner(
  actor: HmActor,
  orderId: string,
  partnerId: string
): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.assignDeliveryPartnerApi(orderId, partnerId);
  return performAction({
    actor,
    action: "assign_partner",
    entity: "order",
    id: orderId,
    payload: { partnerId },
  }) as ApiResult<HmOrder>;
}

export async function acceptDeliveryAssignment(actor: HmActor, assignmentOrOrderId: string): Promise<ApiResult<HmDeliveryAssignment>> {
  if (isApiDataSource()) return A.acceptDeliveryApi(assignmentOrOrderId);
  return performAction({
    actor,
    action: "accept",
    entity: "delivery",
    id: assignmentOrOrderId,
  }) as ApiResult<HmDeliveryAssignment>;
}

export async function rejectDeliveryAssignment(
  actor: HmActor,
  assignmentOrOrderId: string,
  reason: string
): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.rejectDeliveryApi();
  return performAction({
    actor,
    action: "reject",
    entity: "delivery",
    id: assignmentOrOrderId,
    reason,
  }) as ApiResult<HmOrder>;
}

export async function startDelivery(actor: HmActor, assignmentOrOrderId: string): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.startDeliveryApi(assignmentOrOrderId);
  return performAction({
    actor,
    action: "start_delivery",
    entity: "delivery",
    id: assignmentOrOrderId,
  }) as ApiResult<HmOrder>;
}

export async function verifyDeliveryCodeAndDeliver(
  actor: HmActor,
  assignmentOrOrderId: string,
  code: string,
  options?: { cashCollected?: number; codDifferenceReason?: string; photoRef?: string; codMode?: "cash" | "upi" }
): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.completeDeliveryApi(assignmentOrOrderId, code, {
      cashCollected: options?.cashCollected,
      codMode: options?.codMode,
      note: options?.codDifferenceReason,
      photoObjectKey: options?.photoRef,
    });
  return performAction({
    actor,
    action: "verify_and_deliver",
    entity: "delivery",
    id: assignmentOrOrderId,
    payload: { code, ...options },
  }) as ApiResult<HmOrder>;
}

export async function failDelivery(
  actor: HmActor,
  assignmentOrOrderId: string,
  reason: string
): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.failDeliveryApi(assignmentOrOrderId, reason);
  return performAction({
    actor,
    action: "fail_delivery",
    entity: "delivery",
    id: assignmentOrOrderId,
    reason,
  }) as ApiResult<HmOrder>;
}

export async function resolveFailedDelivery(
  actor: HmActor,
  orderId: string,
  disposition: "reattempt" | "return",
  note?: string
): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return A.resolveFailedDeliveryApi(orderId, disposition, note);
  return performAction({
    actor,
    action: "failed_delivery_disposition",
    entity: "order",
    id: orderId,
    payload: { disposition },
    reason: note,
  }) as ApiResult<HmOrder>;
}
