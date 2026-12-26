import * as A from "./staffActions";
import { performAction } from "@/lib/orderFlow";
import { useHm } from "@/store/hm";
import type { HmActor, HmDeliveryAssignment, HmOrder } from "@/store/hmTypes";
import { apiRequest, withDataSource } from "./http";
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
  return A.assignDeliveryPartnerApi(orderId, partnerId);
}

export async function acceptDeliveryAssignment(actor: HmActor, assignmentOrOrderId: string): Promise<ApiResult<HmDeliveryAssignment>> {
  return A.acceptDeliveryApi(assignmentOrOrderId);
}

export async function rejectDeliveryAssignment(
  actor: HmActor,
  assignmentOrOrderId: string,
  reason: string
): Promise<ApiResult<HmOrder>> {
  return A.rejectDeliveryApi();
}

export async function startDelivery(actor: HmActor, assignmentOrOrderId: string): Promise<ApiResult<HmOrder>> {
  return A.startDeliveryApi(assignmentOrOrderId);
}

export async function verifyDeliveryCodeAndDeliver(
  actor: HmActor,
  assignmentOrOrderId: string,
  code: string,
  options?: { cashCollected?: number; codDifferenceReason?: string; photoRef?: string; codMode?: "cash" | "upi" }
): Promise<ApiResult<HmOrder>> {
  return A.completeDeliveryApi(assignmentOrOrderId, code, {
      cashCollected: options?.cashCollected,
      codMode: options?.codMode,
      note: options?.codDifferenceReason,
      photoObjectKey: options?.photoRef,
    });
}

export async function failDelivery(
  actor: HmActor,
  assignmentOrOrderId: string,
  reason: string
): Promise<ApiResult<HmOrder>> {
  return A.failDeliveryApi(assignmentOrOrderId, reason);
}

export async function resolveFailedDelivery(
  actor: HmActor,
  orderId: string,
  disposition: "reattempt" | "return",
  note?: string
): Promise<ApiResult<HmOrder>> {
  return A.resolveFailedDeliveryApi(orderId, disposition, note);
}
