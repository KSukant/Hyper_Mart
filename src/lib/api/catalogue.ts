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
  unit?: string;
  codAllowed: boolean;
  handling?: string[];
  tags?: string[];
  primaryImage?: string | null;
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

export interface BackendProductDetail extends BackendProductSummary {
  description?: string;
  returnPolicyId?: string;
  gstRatePct?: number;
  images?: Array<{ src: string; alt: string }>;
  skus?: Array<{
    skuCode: string;
    variantKey: string;
    skuName?: string;
    soldByWeight?: boolean;
    availability?: { inStock: boolean; status: string; lowStockLabel?: string | null; available?: number };
    priceInfo?: BackendProductSummary["priceInfo"] | null;
  }>;
}

interface CatalogApiCacheState {
  loaded: boolean;
  products: Product[];
  offers: Offer[];
  stockBySku: Record<string, BackendStockAvail>;
  skuByCode: Record<string, { productId: string; variantKey: string }>;
  skuByProductVariant: Record<string, string>;
  pincodeCache: Record<string, PincodeArea>;
  slotsByPincode: Record<string, DeliverySlot[]>;
  serverOffsetMs: number;
}

export const useCatalogApiCache = create<CatalogApiCacheState>(() => ({
  loaded: false,
  products: masterProducts,
  offers: staticOffers,
  stockBySku: {},
  skuByCode: {},
  skuByProductVariant: {},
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

function toFrontendProduct(bp: BackendProductSummary, existing?: Product): Product {
  const basePrice = paiseToRupees(bp.priceInfo.pricePaise);
  const baseMrp = paiseToRupees(bp.priceInfo.mrpPaise);
  const baseMember =
    bp.priceInfo.memberPricePaise != null ? paiseToRupees(bp.priceInfo.memberPricePaise) : undefined;
  if (existing) {
    return {
      ...existing,
      name: bp.name || existing.name,
      codAllowed: bp.codAllowed,
      price: basePrice || existing.price,
      mrp: baseMrp || existing.mrp,
      memberPrice: baseMember ?? existing.memberPrice,
    };
  }
  const dept = (bp.department === "food" || bp.department === "fashion" || bp.department === "beauty" || bp.department === "electronics"
    ? bp.department
    : "food") as Product["department"];
  const imgSrc = bp.primaryImage || "/images/placeholder.jpg";
  return {
    id: bp.productCode,
    slug: bp.slug,
    name: bp.name,
    brandId: bp.brandCode,
    soldBy: "HyperMart",
    department: dept,
    categoryId: bp.categoryCode,
    description: bp.name,
    highlights: [],
    images: [{ src: imgSrc, alt: bp.name, kind: "main" }],
    unit: bp.unit ?? "1 unit",
    mrp: baseMrp || basePrice,
    price: basePrice,
    memberPrice: baseMember,
    gstRatePct: 12,
    hsn: "0000",
    rating: 4.5,
    ratingCount: 0,
    returnPolicyId: "rp-packed-food",
    manufacturer: { name: "HyperMart", address: "Coimbatore, TN", countryOfOrigin: "India" },
    weightKg: 0.5,
    packedDimensionsCm: { l: 15, w: 10, h: 10 },
    handling: (bp.handling as Product["handling"]) ?? ["standard"],
    codAllowed: bp.codAllowed,
    maxQtyPerOrder: 10,
    tags: bp.tags ?? [],
    attrs: { kind: dept } as unknown as Product["attrs"],
  };
}

export async function fetchProductDetailApi(slug: string): Promise<ApiResult<BackendProductDetail>> {
  const res = await apiRequest<BackendProductDetail>(
    "GET",
    `/catalogue/products/${encodeURIComponent(slug)}`
  );
  if (!res.ok) return res;
  const bp = res.data;
  useCatalogApiCache.setState((s) => {
    const existing = s.products.find((p) => p.slug === bp.slug || p.id === bp.productCode);
    const mapped = toFrontendProduct(bp, existing);
    const nextProducts = existing
      ? s.products.map((p) => (p.id === existing.id ? mapped : p))
      : [...s.products, mapped];
    const nextSkuByCode = { ...s.skuByCode };
    const nextSkuByPv = { ...s.skuByProductVariant };
    const nextStockBySku = { ...s.stockBySku };
    if (bp.defaultSkuCode) {
      nextSkuByCode[bp.defaultSkuCode] = { productId: mapped.id, variantKey: "default" };
      nextSkuByPv[`${mapped.id}:default`] = bp.defaultSkuCode;
    }
    for (const sk of bp.skus ?? []) {
      const vk = sk.variantKey || "default";
      nextSkuByCode[sk.skuCode] = { productId: mapped.id, variantKey: vk };
      nextSkuByPv[`${mapped.id}:${vk}`] = sk.skuCode;
      if (sk.availability) {
        const av =
          typeof sk.availability.available === "number"
            ? sk.availability.available
            : sk.availability.inStock
              ? 10
              : 0;
        nextStockBySku[sk.skuCode] = {
          skuCode: sk.skuCode,
          warehouseCode: "wh-cbe-01",
          available: av,
          status: sk.availability.status,
          lowStockLabel: sk.availability.lowStockLabel,
        };
      }
    }
    return {
      products: nextProducts,
      skuByCode: nextSkuByCode,
      skuByProductVariant: nextSkuByPv,
      stockBySku: nextStockBySku,
    };
  });
  return res;
}

export async function hydrateCatalogFromApi(warehouseCode = "wh-cbe-01"): Promise<void> {
  if (!isApiDataSource()) return;

  const [prodRes, offerRes] = await Promise.all([
    fetchProductsApi({ limit: 100 }),
    fetchOffersApi(),
  ]);

  const bySlug = new Map<string, BackendProductSummary>();
  if (prodRes.ok) {
    for (const item of prodRes.data.items) {
      bySlug.set(item.slug, item);
    }
  }

  const skuByCode: Record<string, { productId: string; variantKey: string }> = {};
  const skuByProductVariant: Record<string, string> = {};
  const mergedProducts: Product[] = [];
  const seenSlugs = new Set<string>();

  for (const p of masterProducts) {
    const bp = bySlug.get(p.slug);
    seenSlugs.add(p.slug);
    const prod = bp ? toFrontendProduct(bp, p) : p;
    mergedProducts.push(prod);
    if (bp?.defaultSkuCode) {
      skuByCode[bp.defaultSkuCode] = { productId: prod.id, variantKey: "default" };
      skuByProductVariant[`${prod.id}:default`] = bp.defaultSkuCode;
    }
  }

  if (prodRes.ok) {
    for (const bp of prodRes.data.items) {
      if (seenSlugs.has(bp.slug)) continue;
      const prod = toFrontendProduct(bp);
      mergedProducts.push(prod);
      if (bp.defaultSkuCode) {
        skuByCode[bp.defaultSkuCode] = { productId: prod.id, variantKey: "default" };
        skuByProductVariant[`${prod.id}:default`] = bp.defaultSkuCode;
      }
    }
  }

  const allSkuCodes = Array.from(
    new Set([
      ...Object.keys(skuByCode),
      ...masterProducts.flatMap((p) => {
        const keys = staticStock
          .filter((s) => s.productId === p.id)
          .map((s) => skuCodeForProduct(p.id, s.variantKey));
        return keys.length > 0 ? keys : [skuCodeForProduct(p.id, "default")];
      }),
    ])
  );
  const availRes = await fetchAvailabilityApi(allSkuCodes, warehouseCode);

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
        const localProd = mergedProducts.find((mp) => mp.id === o.productCode);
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

  useCatalogApiCache.setState((prev) => ({
    loaded: true,
    products: mergedProducts,
    offers: nextOffers,
    stockBySku: stockMap,
    skuByCode: { ...prev.skuByCode, ...skuByCode },
    skuByProductVariant: { ...prev.skuByProductVariant, ...skuByProductVariant },
    serverOffsetMs,
  }));
}

export function getStaticOrCachedPincode(pin: string): PincodeArea | undefined {
  return (
    useCatalogApiCache.getState().pincodeCache[pin] ??
    staticPincodes.find((p) => p.pincode === pin)
  );
}

export { rupeesToPaise };
