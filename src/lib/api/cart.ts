import { create } from "zustand";
import { skuCodeForProduct } from "@/data/catalog";
import type { CartItem } from "@/types";
import { apiRequest, isApiDataSource } from "./http";
import { paiseToRupees } from "./mappers";
import type { ApiResult } from "./types";

export interface BackendCartLine {
  skuCode: string;
  productCode?: string;
  productId?: string;
  variantKey?: string;
  qty: number;
  unitPricePaise?: number;
  lineTotalPaise?: number;
  flags?: string[];
  available?: number;
}

export interface BackendCartResponse {
  items: BackendCartLine[];
  itemsTotalPaise?: number;
  discountPaise?: number;
  deliveryFeePaise?: number;
  codFeePaise?: number;
  coldChainFeePaise?: number;
  heavyFeePaise?: number;
  payablePaise?: number;
  gstTotalPaise?: number;
  notices?: string[];
  mergedCount?: number;
}

export interface CartQuoteSummary {
  itemsTotal: number;
  discount: number;
  deliveryFee: number;
  codFee: number;
  coldChainFee: number;
  heavyFee: number;
  payable: number;
  gstTotal: number;
}

interface ServerCartMetaState {
  flagsBySku: Record<string, string[]>;
  quote: CartQuoteSummary | null;
  mergeNotices: string[];
}

export const useServerCartMeta = create<ServerCartMetaState>(() => ({
  flagsBySku: {},
  quote: null,
  mergeNotices: [],
}));

export function toSkuCode(item: Pick<CartItem, "productId" | "variantKey">): string {
  return skuCodeForProduct(item.productId, item.variantKey.replace(/\|rental$/, ""));
}

export function mapBackendCartToItems(raw: BackendCartResponse): CartItem[] {
  const flagsMap: Record<string, string[]> = {};
  const items: CartItem[] = (raw.items ?? []).map((it) => {
    if (it.flags && it.flags.length > 0) {
      flagsMap[it.skuCode] = it.flags;
    }
    const prodId = it.productId ?? it.productCode ?? it.skuCode;
    return {
      productId: prodId,
      variantKey: it.variantKey ?? "default",
      qty: it.qty,
    };
  });

  useServerCartMeta.setState({
    flagsBySku: flagsMap,
    quote:
      raw.payablePaise != null
        ? {
            itemsTotal: paiseToRupees(raw.itemsTotalPaise ?? 0),
            discount: paiseToRupees(raw.discountPaise ?? 0),
            deliveryFee: paiseToRupees(raw.deliveryFeePaise ?? 0),
            codFee: paiseToRupees(raw.codFeePaise ?? 0),
            coldChainFee: paiseToRupees(raw.coldChainFeePaise ?? 0),
            heavyFee: paiseToRupees(raw.heavyFeePaise ?? 0),
            payable: paiseToRupees(raw.payablePaise ?? 0),
            gstTotal: paiseToRupees(raw.gstTotalPaise ?? 0),
          }
        : null,
    mergeNotices: raw.notices ?? [],
  });

  return items;
}

export async function fetchServerCartApi(pincode?: string): Promise<ApiResult<CartItem[]>> {
  const qs = pincode ? `?pincode=${encodeURIComponent(pincode)}` : "";
  const res = await apiRequest<BackendCartResponse>("GET", `/cart${qs}`);
  if (!res.ok) return res;
  return { ok: true, data: mapBackendCartToItems(res.data) };
}

export async function addCartItemApi(
  skuCode: string,
  qty: number,
  pincode?: string
): Promise<ApiResult<CartItem[]>> {
  const res = await apiRequest<BackendCartResponse>("POST", "/cart/items", {
    skuCode,
    qty,
    ...(pincode ? { pincode } : {}),
  });
  if (!res.ok) return res;
  return { ok: true, data: mapBackendCartToItems(res.data) };
}

export async function updateCartItemApi(
  skuCode: string,
  qty: number,
  pincode?: string
): Promise<ApiResult<CartItem[]>> {
  const res = await apiRequest<BackendCartResponse>(
    "PATCH",
    `/cart/items/${encodeURIComponent(skuCode)}`,
    { qty, ...(pincode ? { pincode } : {}) }
  );
  if (!res.ok) return res;
  return { ok: true, data: mapBackendCartToItems(res.data) };
}

export async function removeCartItemApi(skuCode: string): Promise<ApiResult<CartItem[]>> {
  const res = await apiRequest<BackendCartResponse>(
    "DELETE",
    `/cart/items/${encodeURIComponent(skuCode)}`
  );
  if (!res.ok) return res;
  return { ok: true, data: mapBackendCartToItems(res.data) };
}

export async function clearServerCartApi(): Promise<ApiResult<{ cleared: boolean }>> {
  const res = await apiRequest<{ cleared: boolean }>("DELETE", "/cart");
  if (res.ok) {
    useServerCartMeta.setState({ flagsBySku: {}, quote: null });
  }
  return res;
}

export async function mergeGuestCartApi(
  guestItems: CartItem[],
  pincode?: string
): Promise<ApiResult<{ items: CartItem[]; notices: string[] }>> {
  if (!isApiDataSource()) {
    return { ok: true, data: { items: guestItems, notices: [] } };
  }
  if (guestItems.length === 0) {
    const res = await fetchServerCartApi(pincode);
    if (!res.ok) return res;
    return { ok: true, data: { items: res.data, notices: [] } };
  }
  const res = await apiRequest<BackendCartResponse>("POST", "/cart/merge", {
    items: guestItems.map((it) => ({ skuCode: toSkuCode(it), qty: it.qty })),
    ...(pincode ? { pincode } : {}),
  });
  if (!res.ok) return res;
  const items = mapBackendCartToItems(res.data);
  return { ok: true, data: { items, notices: res.data.notices ?? [] } };
}
