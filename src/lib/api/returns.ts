import * as A from "./staffActions";
import { performAction } from "@/lib/orderFlow";
import { useHm } from "@/store/hm";
import type { HmActor, HmReturn } from "@/store/hmTypes";
import { apiRequest, isApiDataSource, withDataSource } from "./http";
import { createReturnApi, fetchMyOrderDetailApi, fetchMyReturnsApi } from "./customerOrders";
import type { ApiResult } from "./types";

export async function listReturns(filter?: { customerId?: string; status?: HmReturn["status"] }): Promise<ApiResult<HmReturn[]>> {
  return withDataSource(
    () => {
      let rows = useHm.getState().returns;
      if (filter?.customerId) rows = rows.filter((r) => r.customerId === filter.customerId);
      if (filter?.status) rows = rows.filter((r) => r.status === filter.status);
      return { ok: true, data: rows };
    },
    () => apiRequest<HmReturn[]>("GET", "/returns")
  );
}

export async function requestReturn(
  actor: HmActor,
  orderId: string,
  lineIds: string[],
  reason: string,
  evidence?: string
): Promise<ApiResult<HmReturn>> {
  if (isApiDataSource() && actor.portal === "customer") {
    // Backend orders are not in the local hub store, so resolve line codes from
    // the order detail. No line ids means the whole order.
    const detail = await fetchMyOrderDetailApi(orderId, actor.id);
    if (!detail.ok) return detail;
    const items = detail.data.hm.items;
    const selected = lineIds.length > 0 ? items.filter((it) => lineIds.includes(it.lineId)) : items;
    if (selected.length === 0) {
      return { ok: false, error: { code: "VALIDATION_ERROR", message: "Choose an item to return." } };
    }
    const res = await createReturnApi({
      orderCode: orderId,
      items: selected.map((it) => ({ lineCode: it.lineId, qty: it.qtyOrdered })),
      reason: reason.slice(0, 200),
    });
    if (!res.ok) return res;
    const mine = await fetchMyReturnsApi();
    const created = mine.ok ? mine.data.find((r) => r.id === res.data.returnCode) : undefined;
    if (created) return { ok: true, data: created };
    return { ok: true, data: { id: res.data.returnCode, orderId, status: res.data.status } as HmReturn };
  }
  return performAction({
    actor,
    action: "request",
    entity: "return",
    id: orderId,
    payload: { lineIds, evidence },
    reason,
  }) as ApiResult<HmReturn>;
}

export async function decideReturn(
  actor: HmActor,
  returnId: string,
  approve: boolean,
  note?: string
): Promise<ApiResult<HmReturn>> {
  if (isApiDataSource()) {
    return apiRequest<HmReturn>("POST", `/returns/${encodeURIComponent(returnId)}/decide`, {
      decision: approve ? "approve" : "reject",
      reason: note || (approve ? "Approved by Support" : "Rejected by Support"),
    });
  }
  return performAction({
    actor,
    action: "decide",
    entity: "return",
    id: returnId,
    payload: { approve },
    reason: note,
  }) as ApiResult<HmReturn>;
}

export async function assignReturnPickup(
  actor: HmActor,
  returnId: string,
  partnerId: string
): Promise<ApiResult<HmReturn>> {
  if (isApiDataSource()) {
    return apiRequest<HmReturn>("POST", `/returns/${encodeURIComponent(returnId)}/assign-pickup`, {
      partnerCode: partnerId,
    });
  }
  return performAction({
    actor,
    action: "assign_pickup",
    entity: "return",
    id: returnId,
    payload: { partnerId },
  }) as ApiResult<HmReturn>;
}

export async function collectReturnPickup(
  actor: HmActor,
  returnId: string,
  condition?: string
): Promise<ApiResult<HmReturn>> {
  if (isApiDataSource()) return A.collectReturnPickupApi(returnId, "collected", condition);
  return performAction({
    actor,
    action: "collect",
    entity: "return",
    id: returnId,
    payload: { condition },
  }) as ApiResult<HmReturn>;
}

export async function handoverReturnToWarehouse(
  actor: HmActor,
  returnId: string
): Promise<ApiResult<HmReturn>> {
  if (isApiDataSource()) return A.handoverReturnApi(returnId);
  return performAction({
    actor,
    action: "handover_warehouse",
    entity: "return",
    id: returnId,
  }) as ApiResult<HmReturn>;
}

export interface StaffReturnItem {
  returnCode: string;
  orderCode: string;
  status: string;
  reason: string;
  decidedBy?: string | null;
  pickupPartnerId?: string | null;
  createdAt: string;
  amountPaise?: number;
}

export async function listStaffReturnsApi(status?: string): Promise<ApiResult<{ items: StaffReturnItem[] }>> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest<{ items: StaffReturnItem[] }>("GET", `/returns${qs}`);
}

export async function inspectReturn(
  actor: HmActor,
  returnId: string,
  result: "restock" | "damaged" | "refurbish",
  allowRefundDespiteDamage = true
): Promise<ApiResult<HmReturn>> {
  return performAction({
    actor,
    action: "inspect",
    entity: "return",
    id: returnId,
    payload: { result, allowRefundDespiteDamage },
  }) as ApiResult<HmReturn>;
}
