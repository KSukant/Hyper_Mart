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
): Promise<ApiResult<{ legacy: PlacedOrder; hm: ReturnType<typeof mapBackendOrderToHm> }>> {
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

export async function createSupportCaseApi(input: {
  orderCode?: string;
  category: string;
  message: string;
}): Promise<ApiResult<{ caseCode: string; status: string }>> {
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
