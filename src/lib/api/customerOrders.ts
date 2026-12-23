import type { HmReturn, HmSupportCase } from "@/store/hmTypes";
import { apiRequest, isApiDataSource } from "./http";
import {
  mapBackendOrderToHm,
  mapBackendOrderToLegacy,
  mapBackendReturn,
  mapBackendSupportCase,
  type BackendOrderPayload,
} from "./mappers";
import type { ApiResult } from "./types";
import { useHm } from "@/store/hm";
import type { PlacedOrder } from "@/store/index";

export async function fetchMyOrdersApi(
  customerId = ""
): Promise<ApiResult<{ legacy: PlacedOrder[]; hm: ReturnType<typeof mapBackendOrderToHm>[] }>> {
  if (!isApiDataSource()) return { ok: true, data: { legacy: [], hm: [] } };
  const res = await apiRequest<{ items: BackendOrderPayload[] }>("GET", "/orders");
  if (!res.ok) return res;
  const rows = res.data.items ?? [];
  return {
    ok: true,
    data: {
      legacy: rows.map((r) => mapBackendOrderToLegacy(r, customerId)),
      hm: rows.map((r) => mapBackendOrderToHm(r, customerId)),
    },
  };
}

export async function fetchMyOrderDetailApi(
  orderCode: string,
  customerId = ""
): Promise<
  ApiResult<{
    legacy: PlacedOrder;
    hm: ReturnType<typeof mapBackendOrderToHm>;
    actions?: import("./orderActions").OrderActionsMap;
  }>
> {
  const res = await apiRequest<BackendOrderPayload>(
    "GET",
    `/orders/${encodeURIComponent(orderCode)}`
  );
  if (!res.ok) return res;
  return {
    ok: true,
    data: {
      legacy: mapBackendOrderToLegacy(res.data, customerId),
      hm: mapBackendOrderToHm(res.data, customerId),
      actions: res.data.actions,
    },
  };
}

export async function cancelMyOrderApi(
  orderCode: string,
  reason: string
): Promise<ApiResult<{ orderCode: string; status: string }>> {
  return apiRequest("POST", `/orders/${encodeURIComponent(orderCode)}/cancel`, { reason });
}

export async function fetchMyReturnsApi(): Promise<ApiResult<HmReturn[]>> {
  const res = await apiRequest<{ items: Parameters<typeof mapBackendReturn>[0][] }>(
    "GET",
    "/returns/my"
  );
  if (!res.ok) return res;
  return { ok: true, data: (res.data.items ?? []).map(mapBackendReturn) };
}

export async function createReturnApi(input: {
  orderCode: string;
  items: Array<{ lineCode: string; qty: number }>;
  reason: string;
}): Promise<ApiResult<{ returnCode: string; status: string }>> {
  return apiRequest("POST", "/returns", input);
}

export async function cancelReturnApi(returnCode: string): Promise<ApiResult<{ status: string }>> {
  return apiRequest("POST", `/returns/${encodeURIComponent(returnCode)}/cancel`, {});
}

export async function fetchMySupportCasesApi(): Promise<ApiResult<HmSupportCase[]>> {
  const res = await apiRequest<{ items: Parameters<typeof mapBackendSupportCase>[0][] }>(
    "GET",
    "/support/cases/my"
  );
  if (!res.ok) return res;
  return { ok: true, data: (res.data.items ?? []).map(mapBackendSupportCase) };
}

/**
 * Load the signed-in customer's backend support cases, with their customer-visible
 * messages, into the hub store the order page reads. Pass an order code to load
 * only that order's cases.
 */
export async function syncMySupportCasesApi(orderCode?: string): Promise<void> {
  if (!isApiDataSource()) return;
  const list = await fetchMySupportCasesApi();
  if (!list.ok) return;
  const wanted = orderCode ? list.data.filter((c) => c.orderId === orderCode) : list.data;
  const detailed = await Promise.all(
    wanted.map(async (c) => {
      const res = await apiRequest<Parameters<typeof mapBackendSupportCase>[0]>(
        "GET",
        `/support/cases/my/${encodeURIComponent(c.id)}`
      );
      return res.ok ? mapBackendSupportCase(res.data) : c;
    })
  );
  const byId = new Map(detailed.map((c) => [c.id, c]));
  useHm.setState((s) => ({
    supportCases: [
      ...detailed,
      ...s.supportCases.filter((c) => !byId.has(c.id)),
    ],
  }));
}

export async function createSupportCaseApi(input: {
  orderCode?: string;
  category: string;
  message: string;
  photoObjectKey?: string;
}): Promise<ApiResult<{ caseCode: string; status: string; duplicate?: boolean }>> {
  return apiRequest("POST", "/support/cases", input);
}

export async function replySupportCaseApi(
  caseCode: string,
  body: string
): Promise<ApiResult<unknown>> {
  return apiRequest("POST", `/support/cases/${encodeURIComponent(caseCode)}/reply`, {
    body,
    internal: false,
  });
}
