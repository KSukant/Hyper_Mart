import { apiRequest } from "./http";
import type { DeviceModelLite } from "./fit";

const enc = encodeURIComponent;

export interface AdminModel extends DeviceModelLite {
  releaseYear: number | null;
  aliases: string[];
  active: boolean;
}

export function fetchAdminModelsApi(p: { q?: string; type?: string; brand?: string; offset?: number }) {
  const qs = new URLSearchParams({ limit: "50", offset: String(p.offset ?? 0) });
  if (p.q) qs.set("q", p.q);
  if (p.type) qs.set("type", p.type);
  if (p.brand) qs.set("brand", p.brand);
  return apiRequest<{ total: number; items: AdminModel[] }>("GET", `/admin/device-models?${qs.toString()}`);
}

export const createAdminModelApi = (b: {
  type: string;
  brand: string;
  model: string;
  variant?: string;
  releaseYear?: number;
  aliases: string[];
}) => apiRequest<DeviceModelLite>("POST", "/admin/device-models", b);

export const patchAdminModelApi = (code: string, b: Record<string, unknown>) =>
  apiRequest<DeviceModelLite>("PATCH", `/admin/device-models/${enc(code)}`, b);

export interface ImportResult {
  created: number;
  updated: number;
  errors: Array<{ row: number; error: string }>;
}

export const importModelsApi = (csv: string) => apiRequest<ImportResult>("POST", "/admin/device-models/import", { csv });
export const importCompatApi = (csv: string) => apiRequest<ImportResult>("POST", "/admin/compatibility/import", { csv });

export interface CompatRow {
  device: DeviceModelLite;
  skuCode: string | null;
  status: "compatible" | "not_compatible";
  note: string | null;
  updatedBy: string | null;
  updatedAt: string;
}

export const fetchAdminCompatApi = (productId: string) =>
  apiRequest<{ productCode: string; name: string; accessoryType: string | null; rows: CompatRow[] }>(
    "GET",
    `/admin/compatibility?productId=${enc(productId)}`
  );

export const putAdminCompatApi = (
  rows: Array<{ productId: string; skuId?: string; deviceModelId: string; status: string; note?: string }>
) => apiRequest<{ created: number; updated: number; deleted: number }>("PUT", "/admin/compatibility", { rows });

export const setAccessoryTypeApi = (productId: string, accessoryType: string | null) =>
  apiRequest("PUT", "/admin/compatibility/accessory-type", { productId, accessoryType });

export const fetchCompatSettingsApi = () =>
  apiRequest<{ categories: string[]; maxDevicesPerCustomer: number }>("GET", "/admin/compatibility/settings");

export interface AskedFor {
  productCode: string;
  slug: string;
  productName: string;
  device: DeviceModelLite;
  count: number;
  latestAt: string;
}

export const fetchAskedForApi = () => apiRequest<AskedFor[]>("GET", "/admin/compat-requests");
