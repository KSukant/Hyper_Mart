import { create } from "zustand";
import { apiRequest } from "./http";
import type { ApiResult } from "./types";
import { isApiDataSource } from "./http";

const enc = encodeURIComponent;

export type FitStatus = "compatible" | "not_compatible" | "unknown";
export type DeviceType = "phone" | "tablet" | "laptop" | "watch" | "earbuds";

export interface DeviceModelLite {
  id: string;
  brand: string;
  model: string;
  variant: string | null;
  type: DeviceType;
  label: string;
}

export interface FitDevice {
  id: string;
  device: DeviceModelLite;
  nickname: string | null;
  isPrimary: boolean;
}

export function searchDeviceModelsApi(q: string, type?: DeviceType) {
  const qs = new URLSearchParams({ q });
  if (type) qs.set("type", type);
  return apiRequest<DeviceModelLite[]>("GET", `/device-models?${qs.toString()}`);
}

export const fetchFitDevicesApi = () => apiRequest<FitDevice[]>("GET", "/me/fit-devices");

export const addFitDeviceApi = (body: { deviceModelId: string; nickname?: string; isPrimary: boolean }) =>
  apiRequest<FitDevice>("POST", "/me/fit-devices", body);

export const patchFitDeviceApi = (id: string, body: { nickname?: string | null; isPrimary?: boolean }) =>
  apiRequest<FitDevice>("PATCH", `/me/fit-devices/${enc(id)}`, body);

export const deleteFitDeviceApi = (id: string) => apiRequest("DELETE", `/me/fit-devices/${enc(id)}`);

export function fetchProductFitApi(slug: string, device: string, sku?: string) {
  const qs = new URLSearchParams({ device });
  if (sku) qs.set("sku", sku);
  return apiRequest<{ isAccessory: boolean; status: FitStatus; note: string | null; device: DeviceModelLite }>(
    "GET",
    `/products/${enc(slug)}/compatibility?${qs.toString()}`
  );
}

export const fetchCompatibleModelsApi = (slug: string) =>
  apiRequest<Array<{ brand: string; models: Array<{ id: string; label: string; note: string | null }> }>>(
    "GET",
    `/products/${enc(slug)}/compatible-models`
  );

export const askToConfirmApi = (slug: string, deviceModelId: string) =>
  apiRequest("POST", `/products/${enc(slug)}/compat-requests`, { deviceModelId });

/** productCode -> status for every accessory in the catalogue, for one device. */
export async function fetchFitMapApi(deviceId: string): Promise<ApiResult<Record<string, FitStatus>>> {
  const res = await apiRequest<{ items: Array<{ productCode: string; compat?: FitStatus }> }>(
    "GET",
    `/catalogue/products?department=electronics&limit=100&device=${enc(deviceId)}`
  );
  if (!res.ok) return res;
  const map: Record<string, FitStatus> = {};
  for (const it of res.data.items) if (it.compat) map[it.productCode] = it.compat;
  return { ok: true, data: map };
}

interface FitState {
  loaded: boolean;
  devices: FitDevice[];
  /** The device the badges are for. Local UI state only; defaults to the main device. */
  selectedId: string | null;
  fitMap: Record<string, FitStatus>;
  onlyFits: boolean;
  /** Products the customer said are "for another device" (copied to the checkout session). */
  ackedProducts: string[];
  load: () => Promise<void>;
  select: (deviceId: string | null) => Promise<void>;
  setOnlyFits: (v: boolean) => void;
  ack: (productCode: string) => void;
  reset: () => void;
}

export const useFit = create<FitState>((set, get) => ({
  loaded: false,
  devices: [],
  selectedId: null,
  fitMap: {},
  onlyFits: false,
  ackedProducts: [],
  async load() {
    if (!isApiDataSource()) return;
    const res = await fetchFitDevicesApi();
    if (!res.ok) {
      set({ loaded: true, devices: [], fitMap: {} });
      return;
    }
    const devices = res.data;
    const keep = devices.find((d) => d.device.id === get().selectedId);
    const pick = keep ?? devices.find((d) => d.isPrimary) ?? devices[0] ?? null;
    set({ loaded: true, devices, selectedId: pick ? pick.device.id : null });
    if (pick) {
      const m = await fetchFitMapApi(pick.device.id);
      set({ fitMap: m.ok ? m.data : {} });
    } else set({ fitMap: {} });
  },
  async select(deviceId) {
    set({ selectedId: deviceId, fitMap: {} });
    if (!deviceId) return;
    const m = await fetchFitMapApi(deviceId);
    if (get().selectedId === deviceId) set({ fitMap: m.ok ? m.data : {} });
  },
  setOnlyFits: (v) => set({ onlyFits: v }),
  ack: (productCode) => set((s) => ({ ackedProducts: [...new Set([...s.ackedProducts, productCode])] })),
  reset: () => set({ loaded: false, devices: [], selectedId: null, fitMap: {}, ackedProducts: [] }),
}));

export const selectedDevice = (s: FitState): FitDevice | null =>
  s.devices.find((d) => d.device.id === s.selectedId) ?? null;
