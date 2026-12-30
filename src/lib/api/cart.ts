import { create } from "zustand";
import { skuCodeForProduct, SKU_CATALOG } from "@/data/catalog";
import type { CartItem } from "@/types";
import { useCatalogApiCache } from "./catalogue";
import { apiRequest } from "./http";
import { paiseToRupees } from "./mappers";
import type { ApiResult } from "./types";

export interface BackendCartFlags {
  outOfStock?: boolean;
  onlyNLeft?: number | null;
  priceChanged?: boolean;
  offerExpired?: boolean;
  maxQtyReached?: boolean;
  notServiceable?: boolean;
}

export interface BackendCartLine {
  skuCode: string;
  productCode?: string;
  productId?: string;
  variantKey?: string;
  qty: number;
  soldByWeight?: boolean;
  weightGrams?: number | null;
  grade?: string | null;
  ripeness?: string | null;
  substitution?: string | null;
  unitPricePaise?: number;
  unitFinalPricePaise?: number;
  lineTotalPaise?: number;
  flags?: string[] | BackendCartFlags;
  available?: number;
}

export interface BackendCartSummary {
  itemsTotalPaise?: number;
  mrpTotalPaise?: number;
  discountPaise?: number;
  memberSavingPaise?: number;
  deliveryFeePaise?: number;
  codFeePaise?: number;
  coldChainFeePaise?: number;
  heavyFeePaise?: number;
  giftWrapFeePaise?: number;
  installationFeePaise?: number;
  taxInclusivePaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  igstPaise?: number;
  totalPaise?: number;
}

export interface BackendCartResponse {
  lines?: BackendCartLine[];
  items?: BackendCartLine[];
  summary?: BackendCartSummary;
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

export interface BackendCartMergeResponse {
  cart?: BackendCartResponse;
  changes?: Array<{ skuCode?: string; action?: string; reason?: string; applied?: number }>;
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
  const cleanVariant = item.variantKey.replace(/\|rental$/, "");
  {
    const pv = useCatalogApiCache.getState().skuByProductVariant;
    const hit = pv[`${item.productId}:${cleanVariant}`] ?? pv[`${item.productId}:default`];
    if (hit) return hit;
  }
  return skuCodeForProduct(item.productId, cleanVariant);
}

function normalizeFlags(flags: BackendCartLine["flags"]): string[] {
  if (!flags) return [];
  if (Array.isArray(flags)) return flags;
  const out: string[] = [];
  if (flags.outOfStock) out.push("out_of_stock");
  if (flags.onlyNLeft != null) out.push(`only_${flags.onlyNLeft}_left`);
  if (flags.priceChanged) out.push("price_changed");
  if (flags.offerExpired) out.push("offer_expired");
  if (flags.maxQtyReached) out.push("max_qty_reached");
  if (flags.notServiceable) out.push("not_serviceable");
  return out;
}

function resolveProductAndVariant(line: BackendCartLine): { productId: string; variantKey: string } {
  {
    const cached = useCatalogApiCache.getState().skuByCode[line.skuCode];
    return {
      productId: line.productId ?? line.productCode ?? cached?.productId ?? line.skuCode,
      variantKey: line.variantKey ?? cached?.variantKey ?? "default",
    };
  }
}

function mapSubFromBackend(sub: string | null | undefined): CartItem["substitution"] | undefined {
  if (sub === "remove_refund" || sub === "skip") return "skip";
  if (sub === "best_match" || sub === "similar") return "similar";
  if (sub === "ask") return "ask";
  return undefined;
}

function mapSubToBackend(sub: string | undefined): "best_match" | "ask" | "remove_refund" | undefined {
  if (sub === "skip" || sub === "remove_refund") return "remove_refund";
  if (sub === "similar" || sub === "best_match") return "best_match";
  if (sub === "ask") return "ask";
  return undefined;
}

export function mapBackendCartToItems(raw: BackendCartResponse): CartItem[] {
  const flagsMap: Record<string, string[]> = {};
  const rawLines = raw.lines ?? raw.items ?? [];
  const items: CartItem[] = rawLines.map((it) => {
    const f = normalizeFlags(it.flags);
    if (f.length > 0) {
      flagsMap[it.skuCode] = f;
    }
    const resolved = resolveProductAndVariant(it);
    const mappedSub = mapSubFromBackend(it.substitution);
    return {
      productId: resolved.productId,
      variantKey: resolved.variantKey,
      qty: it.soldByWeight ? 1 : it.qty,
      ...(it.weightGrams != null ? { weightGrams: it.weightGrams } : {}),
      ...(it.grade === "A" || it.grade === "B" || it.grade === "C" ? { grade: it.grade } : {}),
      ...(it.ripeness === "raw" || it.ripeness === "ready_to_eat" || it.ripeness === "very_ripe"
        ? { ripeness: it.ripeness }
        : {}),
      ...(mappedSub ? { substitution: mappedSub } : {}),
    };
  });

  const s = raw.summary;
  const payablePaise = s?.totalPaise ?? raw.payablePaise;
  useServerCartMeta.setState({
    flagsBySku: flagsMap,
    quote:
      payablePaise != null
        ? {
            itemsTotal: paiseToRupees(s?.itemsTotalPaise ?? raw.itemsTotalPaise ?? 0),
            discount: paiseToRupees(s?.discountPaise ?? raw.discountPaise ?? 0),
            deliveryFee: paiseToRupees(s?.deliveryFeePaise ?? raw.deliveryFeePaise ?? 0),
            codFee: paiseToRupees(s?.codFeePaise ?? raw.codFeePaise ?? 0),
            coldChainFee: paiseToRupees(s?.coldChainFeePaise ?? raw.coldChainFeePaise ?? 0),
            heavyFee: paiseToRupees(s?.heavyFeePaise ?? raw.heavyFeePaise ?? 0),
            payable: paiseToRupees(payablePaise),
            gstTotal: paiseToRupees(s?.taxInclusivePaise ?? raw.gstTotalPaise ?? 0),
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
  pincode?: string,
  weightGrams?: number,
  options?: { grade?: "A" | "B" | "C"; ripeness?: string; substitution?: string }
): Promise<ApiResult<CartItem[]>> {
  const sub = mapSubToBackend(options?.substitution);
  const res = await apiRequest<BackendCartResponse>("POST", "/cart/items", {
    skuCode,
    qty: weightGrams != null ? 1 : Math.max(1, Math.round(qty)),
    ...(weightGrams != null ? { weightGrams: Math.round(weightGrams) } : {}),
    ...(options?.grade ? { grade: options.grade } : {}),
    ...(options?.ripeness ? { ripeness: options.ripeness } : {}),
    ...(sub ? { substitution: sub } : {}),
    ...(pincode ? { pincode } : {}),
  });
  if (!res.ok) return res;
  return { ok: true, data: mapBackendCartToItems(res.data) };
}

export async function updateCartItemApi(
  skuCode: string,
  qty: number,
  pincode?: string,
  weightGrams?: number,
  options?: { grade?: "A" | "B" | "C"; ripeness?: string; substitution?: string }
): Promise<ApiResult<CartItem[]>> {
  const sub = mapSubToBackend(options?.substitution);
  const res = await apiRequest<BackendCartResponse>("PATCH", `/cart/items/${encodeURIComponent(skuCode)}`, {
    qty: weightGrams != null ? 1 : Math.max(0, Math.round(qty)),
    ...(weightGrams != null ? { weightGrams: Math.round(weightGrams) } : {}),
    ...(options?.grade ? { grade: options.grade } : {}),
    ...(options?.ripeness ? { ripeness: options.ripeness } : {}),
    ...(sub ? { substitution: sub } : {}),
    ...(pincode ? { pincode } : {}),
  });
  if (!res.ok) return res;
  return { ok: true, data: mapBackendCartToItems(res.data) };
}

export async function patchCartApi(patch: {
  substitutionDefault?: "best_match" | "ask" | "remove_refund";
  preferredSlotCode?: string;
  preferredSlotDate?: string;
  pincode?: string;
}): Promise<ApiResult<CartItem[]>> {
  const res = await apiRequest<BackendCartResponse>("PATCH", "/cart", patch);
  if (!res.ok) return res;
  return { ok: true, data: mapBackendCartToItems(res.data) };
}

export async function swapCartItemSkuApi(
  skuCode: string,
  newSkuCode: string,
  qty?: number,
  pincode?: string
): Promise<ApiResult<CartItem[]>> {
  const res = await apiRequest<BackendCartResponse>(
    "PATCH",
    `/cart/items/${encodeURIComponent(skuCode)}`,
    {
      newSkuCode,
      ...(qty != null ? { qty: Math.max(1, Math.round(qty)) } : {}),
      ...(pincode ? { pincode } : {}),
    }
  );
  if (!res.ok) return res;
  return { ok: true, data: mapBackendCartToItems(res.data) };
}

export async function setCartPreferredSlotApi(
  slotCode: string,
  slotDate: string,
  pincode?: string
): Promise<ApiResult<CartItem[]>> {
  const res = await apiRequest<BackendCartResponse>(
    "PATCH",
    "/cart/preferred-slot",
    {
      slotCode,
      slotDate,
      ...(pincode ? { pincode } : {}),
    }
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
  
  if (guestItems.length === 0) {
    const res = await fetchServerCartApi(pincode);
    if (!res.ok) return res;
    return { ok: true, data: { items: res.data, notices: [] } };
  }
  const res = await apiRequest<BackendCartMergeResponse | BackendCartResponse>("POST", "/cart/merge", {
    lines: guestItems.map((it) => ({
      skuCode: toSkuCode(it),
      qty: it.weightGrams != null ? 1 : it.qty,
      ...(it.weightGrams != null ? { weightGrams: it.weightGrams } : {}),
    })),
    ...(pincode ? { pincode } : {}),
  });
  if (!res.ok) return res;
  const payload = res.data as BackendCartMergeResponse & BackendCartResponse;
  const cartBody: BackendCartResponse = payload.cart ?? payload;
  const items = mapBackendCartToItems(cartBody);
  const notices =
    cartBody.notices ??
    (payload.changes ?? [])
      .filter((c) => c.reason)
      .map((c) => `${c.skuCode ?? "Item"}: ${c.reason}`);
  return { ok: true, data: { items, notices } };
}
