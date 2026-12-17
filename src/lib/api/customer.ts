import { create } from "zustand";
import type { SavedAddress } from "@/types";
import { apiRequest, isApiDataSource } from "./http";
import type { ApiResult } from "./types";

interface BackendAddress {
  id: string;
  label?: string;
  recipientName?: string;
  phone?: string;
  line1?: string;
  line2?: string | null;
  area?: string;
  city?: string;
  pincode?: string;
  isDefault?: boolean;
  serviceable?: boolean;
  codAllowed?: boolean;
}

export interface ApiSavedAddress extends SavedAddress {
  isDefault?: boolean;
  serviceable?: boolean;
  codAllowed?: boolean;
}

interface CustomerAccountApiState {
  addresses: ApiSavedAddress[];
  addressesLoaded: boolean;
  wishlistLoaded: boolean;
}

export const useCustomerAccountApi = create<CustomerAccountApiState>(() => ({
  addresses: [],
  addressesLoaded: false,
  wishlistLoaded: false,
}));

function mapAddress(raw: BackendAddress): ApiSavedAddress {
  const lbl = raw.label === "Work" || raw.label === "Other" ? raw.label : "Home";
  return {
    id: String(raw.id),
    label: lbl,
    name: raw.recipientName ?? "Customer",
    phone: raw.phone ?? "",
    line1: raw.line1 ?? "",
    line2: raw.line2 ?? undefined,
    area: raw.area ?? "",
    city: raw.city ?? "Coimbatore",
    state: "Tamil Nadu",
    pincode: raw.pincode ?? "641004",
    isDefault: Boolean(raw.isDefault),
    serviceable: raw.serviceable,
    codAllowed: raw.codAllowed,
  };
}

export async function fetchAddressesApi(): Promise<ApiResult<ApiSavedAddress[]>> {
  const res = await apiRequest<{ items?: BackendAddress[]; addresses?: BackendAddress[] }>(
    "GET",
    "/customer/addresses"
  );
  if (!res.ok) return res;
  const rows = res.data.items ?? res.data.addresses ?? [];
  const mapped = rows.map(mapAddress);
  useCustomerAccountApi.setState({ addresses: mapped, addressesLoaded: true });
  return { ok: true, data: mapped };
}

export async function createAddressApi(input: {
  label: string;
  recipientName: string;
  phone: string;
  line1: string;
  line2?: string;
  area: string;
  city?: string;
  pincode: string;
  isDefault?: boolean;
}): Promise<ApiResult<ApiSavedAddress>> {
  const res = await apiRequest<BackendAddress>("POST", "/customer/addresses", {
    label: input.label,
    recipientName: input.recipientName,
    phone: input.phone,
    line1: input.line1,
    ...(input.line2 ? { line2: input.line2 } : {}),
    area: input.area,
    city: input.city ?? "Coimbatore",
    pincode: input.pincode,
    isDefault: Boolean(input.isDefault),
  });
  if (!res.ok) return res;
  const mapped = mapAddress(res.data);
  await fetchAddressesApi();
  return { ok: true, data: mapped };
}

export async function updateAddressApi(
  addressId: string,
  patch: Partial<{
    label: string;
    recipientName: string;
    phone: string;
    line1: string;
    line2: string;
    area: string;
    city: string;
    pincode: string;
    isDefault: boolean;
  }>
): Promise<ApiResult<ApiSavedAddress>> {
  const res = await apiRequest<BackendAddress>(
    "PATCH",
    `/customer/addresses/${encodeURIComponent(addressId)}`,
    patch
  );
  if (!res.ok) return res;
  await fetchAddressesApi();
  return { ok: true, data: mapAddress(res.data) };
}

export async function deleteAddressApi(addressId: string): Promise<ApiResult<{ deleted: boolean }>> {
  const res = await apiRequest<{ deleted: boolean }>(
    "DELETE",
    `/customer/addresses/${encodeURIComponent(addressId)}`
  );
  if (res.ok) {
    await fetchAddressesApi();
  }
  return res;
}

export async function setDefaultAddressApi(addressId: string): Promise<ApiResult<ApiSavedAddress>> {
  const res = await apiRequest<BackendAddress>(
    "POST",
    `/customer/addresses/${encodeURIComponent(addressId)}/default`,
    {}
  );
  if (!res.ok) return res;
  await fetchAddressesApi();
  return { ok: true, data: mapAddress(res.data) };
}

export async function fetchWishlistApi(): Promise<ApiResult<string[]>> {
  if (!isApiDataSource()) return { ok: true, data: [] };
  const res = await apiRequest<{ items?: Array<{ productCode: string }>; productCodes?: string[] }>(
    "GET",
    "/customer/wishlist"
  );
  if (!res.ok) return res;
  const ids = res.data.productCodes ?? (res.data.items ?? []).map((x) => x.productCode);
  useCustomerAccountApi.setState({ wishlistLoaded: true });
  return { ok: true, data: ids };
}

export async function addWishlistApi(productCode: string): Promise<ApiResult<unknown>> {
  return apiRequest("POST", `/customer/wishlist/${encodeURIComponent(productCode)}`, {});
}

export async function removeWishlistApi(productCode: string): Promise<ApiResult<unknown>> {
  return apiRequest("DELETE", `/customer/wishlist/${encodeURIComponent(productCode)}`);
}
