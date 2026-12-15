import { performAction } from "@/lib/orderFlow";
import { useHm } from "@/store/hm";
import type { HmActor, HmRefund } from "@/store/hmTypes";
import { apiRequest, withDataSource } from "./http";
import type { ApiResult } from "./types";

export async function listRefunds(status?: HmRefund["status"]): Promise<ApiResult<HmRefund[]>> {
  return withDataSource(
    () => ({ ok: true, data: useHm.getState().refunds.filter((r) => !status || r.status === status) }),
    () => apiRequest<HmRefund[]>("GET", `/refunds${status ? `?status=${encodeURIComponent(status)}` : ""}`)
  );
}

export async function reviewRefund(actor: HmActor, refundId: string): Promise<ApiResult<HmRefund>> {
  return performAction({
    actor,
    action: "review",
    entity: "refund",
    id: refundId,
  }) as ApiResult<HmRefund>;
}

export async function approveRefund(actor: HmActor, refundId: string): Promise<ApiResult<HmRefund>> {
  return performAction({
    actor,
    action: "approve",
    entity: "refund",
    id: refundId,
  }) as ApiResult<HmRefund>;
}

export async function rejectRefund(actor: HmActor, refundId: string, reason: string): Promise<ApiResult<HmRefund>> {
  return performAction({
    actor,
    action: "reject",
    entity: "refund",
    id: refundId,
    reason,
  }) as ApiResult<HmRefund>;
}

export async function releaseRefund(actor: HmActor, refundId: string): Promise<ApiResult<HmRefund>> {
  return performAction({
    actor,
    action: "release",
    entity: "refund",
    id: refundId,
  }) as ApiResult<HmRefund>;
}
