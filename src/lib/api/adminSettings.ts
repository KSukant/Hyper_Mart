/** Admin settings and locations on the backend. Each write carries a reason and is audited by the backend. */
import { apiRequest } from "./http";
import { reloadAdmin } from "./adminSync";
import { hydrateCatalogFromApi } from "./catalogue";
import type { ApiResult } from "./types";

/** Settings reach the customer site on the next cart/checkout quote; refresh what the admin sees too. */
export async function saveSettingApi(key: string, value: unknown, reason: string): Promise<ApiResult<{ key: string }>> {
  const res = await apiRequest<{ key: string }>("PUT", `/admin/settings/${encodeURIComponent(key)}`, { value, reason });
  if (res.ok) await reloadAdmin("settings", "audit");
  return res;
}

export async function updatePincodesApi(
  updates: Array<{ pincode: string; serviceable?: boolean; codEligible?: boolean; codBlockedReason?: string | null }>,
  reason: string,
): Promise<ApiResult<unknown>> {
  const res = await apiRequest("POST", "/admin/locations/pincodes/bulk-update", { updates, reason });
  if (res.ok) {
    await reloadAdmin("pincodes", "audit");
    // The storefront caches pincode answers: forget them so checkout asks the backend again.
    const { useCatalogApiCache } = await import("./catalogue");
    useCatalogApiCache.setState({ pincodeCache: {}, slotsByPincode: {} });
  }
  return res;
}

export async function updateWarehouseApi(
  code: string,
  patch: Partial<{ active: boolean; sameDayCutoff: string; docks: number; totalAisles: number }>,
  reason: string,
): Promise<ApiResult<unknown>> {
  const res = await apiRequest("PATCH", `/admin/locations/warehouses/${encodeURIComponent(code)}`, { ...patch, reason });
  if (res.ok) await reloadAdmin("warehouses", "audit");
  return res;
}

export interface SlotInput {
  slotCode: string;
  label: string;
  fromTime: string;
  toTime: string;
  sameDayAllowed: boolean;
  capacityPerWarehouse: number;
  active: boolean;
  allowedHandling: string[];
}

export async function saveSlotApi(slot: SlotInput, isNew: boolean, reason: string): Promise<ApiResult<unknown>> {
  const res = isNew
    ? await apiRequest("POST", "/admin/locations/slots", { ...slot, reason })
    : await apiRequest("PUT", `/admin/locations/slots/${encodeURIComponent(slot.slotCode)}`, { ...slot, reason });
  if (res.ok) {
    await reloadAdmin("slots", "audit");
    const { useCatalogApiCache } = await import("./catalogue");
    useCatalogApiCache.setState({ slotsByPincode: {} });
  }
  return res;
}

export async function addHolidayApi(holidayDate: string, warehouseCode: string | null, reason: string): Promise<ApiResult<unknown>> {
  const res = await apiRequest("POST", "/admin/locations/holidays", { holidayDate, warehouseCode, reason });
  if (res.ok) await reloadAdmin("holidays", "audit");
  return res;
}

export async function removeHolidayApi(holidayDate: string, warehouseCode: string | null): Promise<ApiResult<unknown>> {
  const qs = warehouseCode ? `?warehouseCode=${encodeURIComponent(warehouseCode)}` : "";
  const res = await apiRequest("DELETE", `/admin/locations/holidays/${encodeURIComponent(holidayDate)}${qs}`);
  if (res.ok) await reloadAdmin("holidays", "audit");
  return res;
}

export { hydrateCatalogFromApi };

/* ── sample data tools (Super Admin; the backend answers 404 in production) ── */

export interface SampleVerify {
  passed: boolean;
  total: number;
  failedCount: number;
  netRevenue: number;
}

export async function fetchEnvironmentApi(): Promise<string | null> {
  const res = await apiRequest<{ env?: string }>("GET", "/health");
  return res.ok ? (res.data.env ?? null) : null;
}

export async function verifySamplesApi(): Promise<ApiResult<SampleVerify>> {
  const res = await apiRequest<{ passed: boolean; total: number; failedCount: number; netRevenuePaise: number }>("GET", "/admin/samples/verify");
  if (!res.ok) return res;
  return {
    ok: true,
    data: { passed: res.data.passed, total: res.data.total, failedCount: res.data.failedCount, netRevenue: res.data.netRevenuePaise / 100 },
  };
}

export type SampleAction = "load" | "remove" | "reset-activity" | "reset-and-load";

export async function runSampleActionApi(action: SampleAction): Promise<ApiResult<unknown>> {
  const res = await apiRequest("POST", `/admin/samples/${action}`, {});
  if (res.ok) await reloadAdmin("dashboard", "audit");
  return res;
}
