import { create } from "zustand";
import { products as masterProducts, skuCodeForProduct } from "@/data/catalog";
import { stock as staticStock } from "@/data/inventory";
import { offers as staticOffers } from "@/data/offers";
import { pincodes as staticPincodes } from "@/data/locations";
import type { DeliverySlot, Offer, PincodeArea, Product } from "@/types";
import { apiRequest, isApiDataSource } from "./http";
import { paiseToRupees, rupeesToPaise } from "./mappers";
import type { ApiResult } from "./types";

export interface BackendStockAvail {
  skuCode: string;
  warehouseCode: string;
  available: number;
  status: string;
  lowStockLabel?: string | null;
}

export interface BackendOfferItem {
  offerCode: string;
  title?: string;
  label?: string;
  productCode: string;
  discountType?: string;
  discountValue?: number;
  startsAt: string;
  endsAt: string;
  cityCodes?: string[];
}

export interface BackendProductSummary {
  productCode: string;
  slug: string;
  name: string;
  department: string;
  categoryCode: string;
  brandCode: string;
  codAllowed: boolean;
  defaultSkuCode: string;
  availability: {
    inStock: boolean;
    status: string;
    lowStockLabel?: string | null;
  };
  priceInfo: {
    mrpPaise: number;
    pricePaise: number;
    finalPricePaise: number;
    memberPricePaise?: number | null;
    discountPct?: number;
    savingPaise?: number;
    offerCode?: string | null;
    offerLabel?: string | null;
  };
}

interface CatalogApiCacheState {
  loaded: boolean;
  products: Product[];
  offers: Offer[];
  stockBySku: Record<string, BackendStockAvail>;
  pincodeCache: Record<string, PincodeArea>;
  slotsByPincode: Record<string, DeliverySlot[]>;
  serverOffsetMs: number;
}

export const useCatalogApiCache = create<CatalogApiCacheState>(() => ({
  loaded: false,
  products: masterProducts,
  offers: staticOffers,
  stockBySku: {},
  pincodeCache: {},
  slotsByPincode: {},
  serverOffsetMs: 0,
}));

export async function fetchProductsApi(params?: {
  department?: string;
  category?: string;
  brand?: string;
  q?: string;
  sort?: string;
  limit?: number;
}): Promise<ApiResult<{ items: BackendProductSummary[]; total: number }>> {
  const qs = new URLSearchParams();
  if (params?.department) qs.set("department", params.department);
  if (params?.category) qs.set("category", params.category);
  if (params?.brand) qs.set("brand", params.brand);
  if (params?.q) qs.set("q", params.q);
  if (params?.sort) qs.set("sort", params.sort);
  qs.set("limit", String(params?.limit ?? 100));
  return apiRequest<{ items: BackendProductSummary[]; total: number }>(
    "GET",
    `/catalogue/products?${qs.toString()}`
  );
}

export async function fetchOffersApi(): Promise<
  ApiResult<{ items: BackendOfferItem[]; serverNow?: string }>
> {
  return apiRequest<{ items: BackendOfferItem[]; serverNow?: string }>("GET", "/catalogue/offers");
}

export async function fetchAvailabilityApi(
  skuCodes: string[],
  warehouseCode = "wh-cbe-01"
): Promise<ApiResult<{ items: BackendStockAvail[] }>> {
  const qs = new URLSearchParams();
  if (skuCodes.length) qs.set("skuCodes", skuCodes.join(","));
  qs.set("warehouseCode", warehouseCode);
  return apiRequest<{ items: BackendStockAvail[] }>("GET", `/inventory/availability?${qs.toString()}`);
}

export async function checkPincodeApi(pincode: string): Promise<ApiResult<PincodeArea>> {
  const res = await apiRequest<{
    pincode: string;
    serviceable: boolean;
    area?: string;
    cityCode?: string;
    warehouseCode?: string;
    codAllowed?: boolean;
    sameDayFresh?: boolean;
    reason?: string;
  }>("GET", `/locations/check?pincode=${encodeURIComponent(pincode)}`);
  if (!res.ok) return res;
  const d = res.data;
  const mapped: PincodeArea = {
    pincode: d.pincode,
    area: d.area ?? (d.serviceable ? "Coimbatore" : "Outside coverage"),
    cityId: d.cityCode ?? (d.serviceable ? "cbe" : null),
    warehouseId: d.warehouseCode ?? (d.serviceable ? "wh-cbe-01" : null),
    serviceable: Boolean(d.serviceable),
    sameDayFresh: Boolean(d.sameDayFresh ?? d.serviceable),
    distanceBand: d.codAllowed ? "A" : "C",
  };
  useCatalogApiCache.setState((s) => ({
    pincodeCache: { ...s.pincodeCache, [d.pincode]: mapped },
  }));
  return { ok: true, data: mapped };
}

export async function fetchDeliverySlotsApi(
  pincode: string,
  date?: string
): Promise<ApiResult<DeliverySlot[]>> {
  const qs = new URLSearchParams({ pincode });
  if (date) qs.set("date", date);
  const res = await apiRequest<{
    items?: Array<{
      slotCode: string;
      label: string;
      window?: string;
      startHour?: number;
      endHour?: number;
      cutoffMinutesBefore?: number;
      feePaise?: number;
      active?: boolean;
    }>;
    slots?: Array<{
      slotCode: string;
      label: string;
      window?: string;
      startHour?: number;
      endHour?: number;
      cutoffMinutesBefore?: number;
      feePaise?: number;
      active?: boolean;
    }>;
  }>("GET", `/locations/slots?${qs.toString()}`);
  if (!res.ok) return res;
  const rawList = res.data.items ?? res.data.slots ?? [];
  const mapped: DeliverySlot[] = rawList.map((sl) => ({
    id: sl.slotCode,
    label: sl.label,
    from: `${String(sl.startHour ?? 9).padStart(2, "0")}:00`,
    to: `${String(sl.endHour ?? 12).padStart(2, "0")}:00`,
    cutoffMinutesBefore: sl.cutoffMinutesBefore ?? 60,
    sameDayAllowed: true,
    allowedHandling: ["standard", "chilled", "heavy", "heat_sensitive"],
    capacityPerWarehouse: 100,
  }));
  useCatalogApiCache.setState((s) => ({
    slotsByPincode: { ...s.slotsByPincode, [pincode]: mapped },
  }));
  return { ok: true, data: mapped };
}

export async function quotePricingApi(input: {
  items: Array<{ skuCode: string; qty: number }>;
  pincode: string;
  slotCode?: string;
  paymentMethod?: string;
  isMember?: boolean;
}) {
  return apiRequest<{
    itemsTotalPaise: number;
    discountPaise: number;
    deliveryFeePaise: number;
    codFeePaise: number;
    coldChainFeePaise: number;
    heavyFeePaise: number;
    payablePaise: number;
    gstTotalPaise: number;
    cgstPaise: number;
    sgstPaise: number;
  }>("POST", "/pricing/quote", {
    items: input.items,
    pincode: input.pincode,
    slotCode: input.slotCode ?? "SLOT-01",
    paymentMethod: input.paymentMethod ?? "upi",
    isMember: Boolean(input.isMember),
  });
}

export async function hydrateCatalogFromApi(warehouseCode = "wh-cbe-01"): Promise<void> {
  if (!isApiDataSource()) return;

  const allSkuCodes = Array.from(
    new Set(
      masterProducts.flatMap((p) => {
        const keys = staticStock
          .filter((s) => s.productId === p.id)
          .map((s) => skuCodeForProduct(p.id, s.variantKey));
        return keys.length > 0 ? keys : [skuCodeForProduct(p.id, "default")];
      })
    )
  );

  const [prodRes, offerRes, availRes] = await Promise.all([
    fetchProductsApi({ limit: 100 }),
    fetchOffersApi(),
    fetchAvailabilityApi(allSkuCodes, warehouseCode),
  ]);

  const bySlug = new Map<string, BackendProductSummary>();
  if (prodRes.ok) {
    for (const item of prodRes.data.items) {
      bySlug.set(item.slug, item);
    }
  }

  const mergedProducts: Product[] = masterProducts.map((p) => {
    const bp = bySlug.get(p.slug);
    if (!bp) return p;
    const basePrice = paiseToRupees(bp.priceInfo.pricePaise);
    const baseMrp = paiseToRupees(bp.priceInfo.mrpPaise);
    const baseMember =
      bp.priceInfo.memberPricePaise != null
        ? paiseToRupees(bp.priceInfo.memberPricePaise)
        : undefined;
    return {
      ...p,
      name: bp.name || p.name,
      codAllowed: bp.codAllowed,
      price: basePrice || p.price,
      mrp: baseMrp || p.mrp,
      memberPrice: baseMember ?? p.memberPrice,
    };
  });

  const stockMap: Record<string, BackendStockAvail> = {};
  if (availRes.ok) {
    for (const row of availRes.data.items) {
      stockMap[row.skuCode] = row;
    }
  }

  let nextOffers = staticOffers;
  let serverOffsetMs = 0;
  if (offerRes.ok) {
    if (offerRes.data.serverNow) {
      const parsed = Date.parse(offerRes.data.serverNow);
      if (!Number.isNaN(parsed)) {
        serverOffsetMs = parsed - Date.now();
      }
    }
    if (offerRes.data.items.length > 0) {
      const mappedOffers: Offer[] = offerRes.data.items.map((o) => {
        const localProd = masterProducts.find((mp) => mp.id === o.productCode);
        return {
          id: o.offerCode,
          productId: localProd ? localProd.id : o.productCode,
          cityIds: o.cityCodes ?? ["cbe"],
          type: "deal",
          label: o.label ?? o.title ?? o.offerCode,
          discountPct:
            o.discountType === "flat" ? 0 : (o.discountValue ?? 0),
          startsAt: o.startsAt,
          endsAt: o.endsAt,
        };
      });
      nextOffers = mappedOffers;
    }
  }

  useCatalogApiCache.setState({
    loaded: true,
    products: mergedProducts,
    offers: nextOffers,
    stockBySku: stockMap,
    serverOffsetMs,
  });
}

export function getStaticOrCachedPincode(pin: string): PincodeArea | undefined {
  return (
    useCatalogApiCache.getState().pincodeCache[pin] ??
    staticPincodes.find((p) => p.pincode === pin)
  );
}

export { rupeesToPaise };
