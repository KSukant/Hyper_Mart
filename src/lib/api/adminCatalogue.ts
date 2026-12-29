/** Admin catalogue, prices and offers on the backend. The backend decides approvals, conflicts and uniqueness. */
import type { AdminProduct } from "@/types/admin";
import { apiRequest } from "./http";
import { rupeesToPaise } from "./mappers";
import { hydrateCatalogFromApi } from "./catalogue";
import {
  mapProductRow,
  mapSku,
  reloadAdmin,
  type AdminBrand,
  type AdminCategory,
  type AdminProductRow,
  type AdminSkuRow,
} from "./adminSync";
import type { ApiResult } from "./types";

type Raw = Record<string, unknown>;

export interface AdminProductDetail extends AdminProductRow {
  returnPolicyCode: string;
  hsnCode: string;
  gstRatePct: number;
  description: string;
  highlights: string[];
  handling: string[];
  codAllowed: boolean;
  subscribable?: boolean;
  maxQtyPerOrder: number;
  tags: string[];
  images: Array<{ src: string; alt: string; isPrimary: boolean }>;
}

const DEPT_LABEL: Record<string, string> = { food: "Food", fashion: "Fashion", beauty: "Beauty", electronics: "Electronics" };

/** The list/edit pages were written for AdminProduct; this maps a backend row onto it. */
export function toAdminProduct(row: AdminProductRow, brands: AdminBrand[], categories: AdminCategory[]): AdminProduct {
  const first = row.skus[0];
  const brand = brands.find((b) => b.brandCode === row.brandCode)?.name ?? row.brandCode;
  const cat = categories.find((c) => c.categoryCode === row.categoryCode)?.name ?? row.categoryCode;
  return {
    id: row.productCode,
    name: row.name,
    sku: first?.skuCode ?? "",
    brand,
    category: `${DEPT_LABEL[row.department] ?? row.department} > ${cat}`,
    domain: row.department,
    packSize: row.unit,
    price: first?.price ?? 0,
    compareAtPrice: first?.mrp ?? undefined,
    stock: row.available,
    offer: first?.memberPrice ? `Member ₹${first.memberPrice}` : undefined,
    status: row.status === "active" ? "Active" : "Draft",
    image: row.primaryImage ?? "",
    description: "",
    lowStockThreshold: 5,
    variants: row.skus.map((s) => ({
      sku: s.skuCode,
      barcode: s.barcode,
      variantKey: s.variantKey,
      size: s.skuName,
      price: s.price ?? 0,
      stock: s.available,
    })),
    compliance: { meetsStandards: true, nonHazardous: true, packagingComplies: true },
  };
}

export async function fetchProductDetailAdminApi(productCode: string): Promise<ApiResult<AdminProductDetail>> {
  const res = await apiRequest<Raw>("GET", `/admin/catalogue/products/${encodeURIComponent(productCode)}`);
  if (!res.ok) return res;
  const base = mapProductRow(res.data);
  const d = res.data;
  return {
    ok: true,
    data: {
      ...base,
      skus: ((d.skus as Raw[]) ?? []).map(mapSku),
      returnPolicyCode: String(d.returnPolicyCode ?? ""),
      hsnCode: String(d.hsnCode ?? ""),
      gstRatePct: Number(d.gstRatePct ?? 0),
      description: String(d.description ?? ""),
      highlights: (d.highlights as string[]) ?? [],
      handling: (d.handling as string[]) ?? [],
      codAllowed: d.codAllowed !== false,
      subscribable: Boolean(d.subscribable),
      maxQtyPerOrder: Number(d.maxQtyPerOrder ?? 10),
      tags: (d.tags as string[]) ?? [],
      images: (d.images as AdminProductDetail["images"]) ?? [],
    },
  };
}

export interface PriceHistoryRow {
  price: number;
  mrp: number;
  memberPrice: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export async function fetchPriceHistoryApi(skuCode: string): Promise<ApiResult<PriceHistoryRow[]>> {
  const res = await apiRequest<{ items: Raw[] }>("GET", `/admin/catalogue/skus/${encodeURIComponent(skuCode)}/price-history`);
  if (!res.ok) return res;
  const rup = (v: unknown) => Number(v ?? 0) / 100;
  return {
    ok: true,
    data: res.data.items.map((r) => ({
      price: rup(r.pricePaise),
      mrp: rup(r.mrpPaise),
      memberPrice: r.memberPricePaise == null ? null : rup(r.memberPricePaise),
      effectiveFrom: String(r.effectiveFrom),
      effectiveTo: r.effectiveTo ? String(r.effectiveTo) : null,
    })),
  };
}

/** A catalogue write changes what customers see: refresh the lists here and the storefront cache. */
async function afterCatalogueWrite(): Promise<void> {
  await Promise.all([reloadAdmin("products", "offers", "brands", "categories"), hydrateCatalogFromApi()]);
}

export interface NewSkuInput {
  skuCode: string;
  variantKey: string;
  skuName: string;
  barcode: string;
  price: number;
  mrp: number;
  memberPrice?: number | null;
}

const skuBody = (s: NewSkuInput) => ({
  skuCode: s.skuCode.trim(),
  variantKey: s.variantKey.trim() || "default",
  skuName: s.skuName.trim(),
  barcode: s.barcode.trim(),
  pricePaise: rupeesToPaise(s.price),
  mrpPaise: rupeesToPaise(s.mrp),
  memberPricePaise: s.memberPrice ? rupeesToPaise(s.memberPrice) : null,
});

export interface NewProductInput {
  productCode: string;
  slug: string;
  name: string;
  department: AdminProductRow["department"];
  categoryCode: string;
  brandCode: string;
  returnPolicyCode: string;
  hsnCode: string;
  gstRatePct: number;
  description: string;
  unit: string;
  status: "draft" | "active";
  subscribable?: boolean;
  imageSrc?: string;
  skus: NewSkuInput[];
}

export async function createProductAdminApi(input: NewProductInput): Promise<ApiResult<{ productCode: string }>> {
  const res = await apiRequest<{ productCode: string }>("POST", "/admin/catalogue/products", {
    productCode: input.productCode.trim(),
    slug: input.slug.trim(),
    name: input.name.trim(),
    department: input.department,
    categoryCode: input.categoryCode,
    brandCode: input.brandCode,
    returnPolicyCode: input.returnPolicyCode,
    hsnCode: input.hsnCode.trim(),
    gstRatePct: input.gstRatePct,
    description: input.description.trim() || input.name.trim(),
    unit: input.unit.trim(),
    status: input.status,
    subscribable: Boolean(input.subscribable),
    images: input.imageSrc ? [{ src: input.imageSrc, alt: input.name.trim(), isPrimary: true }] : [],
    skus: input.skus.map(skuBody),
    reason: "Created from the Admin portal",
  });
  if (res.ok) await afterCatalogueWrite();
  return res;
}

export async function updateProductAdminApi(
  productCode: string,
  patch: Partial<{
    name: string;
    description: string;
    status: "draft" | "active" | "discontinued";
    categoryCode: string;
    brandCode: string;
    returnPolicyCode: string;
    hsnCode: string;
    gstRatePct: number;
    unit: string;
    subscribable: boolean;
  }>,
  reason: string,
): Promise<ApiResult<unknown>> {
  const res = await apiRequest("PATCH", `/admin/catalogue/products/${encodeURIComponent(productCode)}`, { ...patch, reason });
  if (res.ok) await afterCatalogueWrite();
  return res;
}

export async function addSkuAdminApi(productCode: string, sku: NewSkuInput): Promise<ApiResult<unknown>> {
  const res = await apiRequest("POST", `/admin/catalogue/products/${encodeURIComponent(productCode)}/skus`, skuBody(sku));
  if (res.ok) await afterCatalogueWrite();
  return res;
}

export type PriceOutcome =
  | { status: "applied" }
  | { status: "approval_required"; pctChange: number; thresholdPct: number };

/** The backend either applies the price or says it needs approval (HTTP 202); the UI only reports which. */
export async function updateSkuPriceAdminApi(
  skuCode: string,
  p: { price: number; mrp: number; memberPrice?: number | null },
  reason: string,
): Promise<ApiResult<PriceOutcome>> {
  const res = await apiRequest<Raw>("PUT", `/admin/catalogue/skus/${encodeURIComponent(skuCode)}/price`, {
    pricePaise: rupeesToPaise(p.price),
    mrpPaise: rupeesToPaise(p.mrp),
    memberPricePaise: p.memberPrice ? rupeesToPaise(p.memberPrice) : null,
    reason,
  });
  if (!res.ok) return res;
  const d = res.data;
  if (d.status === "approval_required") {
    return { ok: true, data: { status: "approval_required", pctChange: Number(d.pctChange), thresholdPct: Number(d.thresholdPct) } };
  }
  await afterCatalogueWrite();
  return { ok: true, data: { status: "applied" } };
}

export async function createBrandAdminApi(b: { brandCode: string; name: string; department: string }): Promise<ApiResult<unknown>> {
  const res = await apiRequest("POST", "/admin/catalogue/brands", {
    brandCode: b.brandCode.trim(),
    name: b.name.trim(),
    departments: [b.department],
  });
  if (res.ok) await reloadAdmin("brands");
  return res;
}

export interface OfferInput {
  offerCode: string;
  productCode: string;
  offerType: "deal" | "bundle" | "flash" | "near_expiry" | "clearance" | "member";
  label: string;
  discountPct: number;
  memberExtraPct: number;
  /** ISO instants. The form takes IST wall-clock times and converts them before calling. */
  startsAt: string;
  endsAt: string;
  stackable: boolean;
  dealStockCap?: number | null;
  perCustomerLimit?: number | null;
}

export interface OfferConflict {
  existingOfferCode: string;
  existingDiscountPct: number;
  newDiscountPct: number;
  winnerOfferCode: string;
}

export async function createOfferAdminApi(o: OfferInput, reason: string): Promise<ApiResult<{ offerCode: string; conflicts: OfferConflict[] }>> {
  const res = await apiRequest<{ offerCode: string; conflicts: OfferConflict[] }>("POST", "/admin/catalogue/offers", {
    ...o,
    cityCodes: [],
    active: true,
    reason,
  });
  if (res.ok) await afterCatalogueWrite();
  return res;
}

export async function updateOfferAdminApi(
  offerCode: string,
  patch: Partial<{ label: string; discountPct: number; memberExtraPct: number; startsAt: string; endsAt: string; stackable: boolean; active: boolean }>,
  reason: string,
): Promise<ApiResult<unknown>> {
  const res = await apiRequest("PATCH", `/admin/catalogue/offers/${encodeURIComponent(offerCode)}`, { ...patch, reason });
  if (res.ok) await afterCatalogueWrite();
  return res;
}

/** IST wall-clock "YYYY-MM-DDTHH:mm" (from a datetime-local input) to an ISO instant. */
export function istInputToIso(local: string): string {
  return new Date(`${local}:00+05:30`).toISOString();
}

/** An ISO instant as an IST "YYYY-MM-DDTHH:mm" for a datetime-local input. */
export function isoToIstInput(iso: string): string {
  const d = new Date(Date.parse(iso) + 5.5 * 3_600_000);
  return d.toISOString().slice(0, 16);
}

export type { AdminSkuRow };
