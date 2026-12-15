import { performAction } from "@/lib/orderFlow";
import { useHm } from "@/store/hm";
import type { HmActor, HmReturn } from "@/store/hmTypes";
import { apiRequest, withDataSource } from "./http";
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
  return performAction({
    actor,
    action: "handover_warehouse",
    entity: "return",
    id: returnId,
  }) as ApiResult<HmReturn>;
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
