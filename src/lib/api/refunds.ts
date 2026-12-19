import { performAction } from "@/lib/orderFlow";
import { useHm } from "@/store/hm";
import type { HmActor, HmRefund } from "@/store/hmTypes";
import { apiRequest, isApiDataSource, newIdempotencyKey, withDataSource } from "./http";
import { refreshStaffData } from "./staffSync";
import type { ApiResult } from "./types";

export interface BackendRefundItem {
  refundCode: string;
  orderCode: string;
  refundSource: string;
  amountPaise: number;
  method: string;
  status: string;
  reason: string;
  needsSupportReview: boolean;
  preparedBy: string | null;
  approvedBy: string | null;
  releasedBy: string | null;
  releasedAt: string | null;
  gatewayRefundId: string | null;
  hasPayoutDetails: boolean;
  createdAt: string;
}

export interface RefundQueueResponse {
  items: BackendRefundItem[];
  totalCount: number;
  totalAmountPaise: number;
  byStatus: Record<string, { count: number; totalPaise: number }>;
}

export function mapBackendRefund(r: BackendRefundItem): HmRefund & {
  approvedBy?: string;
  gatewayRefundId?: string;
  hasPayoutDetails?: boolean;
  needsSupportReview?: boolean;
} {
  return {
    id: r.refundCode,
    orderId: r.orderCode,
    amount: r.amountPaise / 100,
    method: (r.method as HmRefund["method"]) ?? "upi",
    source: (r.refundSource as HmRefund["source"]) ?? "return",
    reason: r.reason,
    status: (r.status as HmRefund["status"]) ?? "requested",
    preparedBy: r.preparedBy ?? undefined,
    approvedBy: r.approvedBy ?? undefined,
    releasedBy: r.releasedBy ?? undefined,
    releasedAt: r.releasedAt ?? undefined,
    gatewayRefundId: r.gatewayRefundId ?? undefined,
    hasPayoutDetails: r.hasPayoutDetails,
    needsSupportReview: r.needsSupportReview,
    createdAt: r.createdAt,
  };
}

export async function listRefunds(
  status?: HmRefund["status"],
  filters?: { source?: string; method?: string }
): Promise<ApiResult<HmRefund[]>> {
  return withDataSource(
    () => ({
      ok: true,
      data: useHm.getState().refunds.filter((r) => {
        if (status && r.status !== status) return false;
        if (filters?.source && r.source !== filters.source) return false;
        if (filters?.method && r.method !== filters.method) return false;
        return true;
      }),
    }),
    async () => {
      const params = new URLSearchParams();
      if (status) params.set("status", status);
      if (filters?.source) params.set("source", filters.source);
      if (filters?.method) params.set("method", filters.method);
      const qs = params.toString();
      const res = await apiRequest<RefundQueueResponse>("GET", `/refunds${qs ? `?${qs}` : ""}`);
      if (!res.ok) return res;
      return { ok: true, data: res.data.items.map(mapBackendRefund) };
    }
  );
}

export async function reviewRefund(
  actor: HmActor,
  refundId: string,
  note?: string,
  payoutUpiId?: string
): Promise<ApiResult<HmRefund>> {
  if (isApiDataSource()) {
    const res = await apiRequest<BackendRefundItem>("POST", `/refunds/${encodeURIComponent(refundId)}/prepare`, {
      ...(note ? { note } : {}),
      ...(payoutUpiId ? { payoutUpiId } : {}),
    });
    if (!res.ok) return res;
    await refreshStaffData();
    return { ok: true, data: mapBackendRefund(res.data) };
  }
  return performAction({
    actor,
    action: "review",
    entity: "refund",
    id: refundId,
  }) as ApiResult<HmRefund>;
}

export async function approveRefund(actor: HmActor, refundId: string, reason?: string): Promise<ApiResult<HmRefund>> {
  if (isApiDataSource()) {
    const res = await apiRequest<BackendRefundItem>("POST", `/refunds/${encodeURIComponent(refundId)}/decide`, {
      decision: "approve",
      ...(reason ? { reason } : {}),
    });
    if (!res.ok) return res;
    await refreshStaffData();
    return { ok: true, data: mapBackendRefund(res.data) };
  }
  return performAction({
    actor,
    action: "approve",
    entity: "refund",
    id: refundId,
  }) as ApiResult<HmRefund>;
}

export async function rejectRefund(actor: HmActor, refundId: string, reason: string): Promise<ApiResult<HmRefund>> {
  if (isApiDataSource()) {
    const res = await apiRequest<BackendRefundItem>("POST", `/refunds/${encodeURIComponent(refundId)}/decide`, {
      decision: "reject",
      reason,
    });
    if (!res.ok) return res;
    await refreshStaffData();
    return { ok: true, data: mapBackendRefund(res.data) };
  }
  return performAction({
    actor,
    action: "reject",
    entity: "refund",
    id: refundId,
    reason,
  }) as ApiResult<HmRefund>;
}

export async function releaseRefund(
  actor: HmActor,
  refundId: string,
  utrReference?: string,
  note?: string
): Promise<ApiResult<HmRefund>> {
  if (isApiDataSource()) {
    const res = await apiRequest<BackendRefundItem>(
      "POST",
      `/refunds/${encodeURIComponent(refundId)}/release`,
      {
        ...(utrReference ? { utrReference } : {}),
        ...(note ? { note } : {}),
      },
      { "Idempotency-Key": newIdempotencyKey() }
    );
    if (!res.ok) return res;
    await refreshStaffData();
    return { ok: true, data: mapBackendRefund(res.data) };
  }
  return performAction({
    actor,
    action: "release",
    entity: "refund",
    id: refundId,
  }) as ApiResult<HmRefund>;
}

export async function revealRefundPayout(
  refundId: string,
  reason: string
): Promise<
  ApiResult<{
    refundCode: string;
    payoutDetails?: string;
    maskedPayout?: string;
    payoutUpiId?: string;
    masked?: string;
  }>
> {
  return apiRequest("POST", `/refunds/${encodeURIComponent(refundId)}/reveal-payout`, { reason });
}
