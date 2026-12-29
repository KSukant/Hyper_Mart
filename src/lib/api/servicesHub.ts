import { apiRequest } from "@/lib/api/http";

export interface RefurbUnitItem {
  id: string;
  unitCode: string;
  productId: string;
  productName: string;
  productSlug: string;
  skuCode: string;
  serialNumber: string;
  imei: string | null;
  sourceType: string;
  grade: "A" | "B" | "C";
  gradeNotes: string;
  inspection: Array<{ key: string; label: string; passed: boolean; note: string }>;
  inspectionPassed: boolean;
  inspectedBy: string | null;
  inspectedAt: string | null;
  pricePaise: number;
  status: string;
  warrantyMonths: number;
  warrantyType: string;
}

export interface RegionalTagItem {
  code: string;
  label: string;
  region: string;
  description: string;
  active: boolean;
  sortOrder: number;
}

export interface MakerSummary {
  code: string;
  slug: string;
  name: string;
  location?: string;
  city: string;
  kitchenType: string;
  verified: boolean;
  fssaiNo: string | null;
  story?: string;
  foundedYear?: number | null;
  certs?: string[];
}

export interface HomemadeProductItem {
  id: string;
  productCode: string;
  slug: string;
  name: string;
  department: string;
  regionalTag: string | null;
  isHomemade: boolean;
  madeOn: string | null;
  skuCode: string | null;
  pricePaise: number;
  mrpPaise: number;
  maker: MakerSummary | null;
}

export async function getServicesHubSummary() {
  return apiRequest<{
    refurbReadyCount: number;
    activeMakersCount: number;
    homemadeProductsCount: number;
    refurbWarrantyMonths: number;
    repairOnHold: boolean;
  }>("GET", "/services/hub");
}

export async function listRefurbUnitsPublic(grade?: string) {
  const qs = grade ? `?grade=${encodeURIComponent(grade)}` : "";
  return apiRequest<{ items: RefurbUnitItem[] }>("GET", `/refurbished${qs}`);
}

export async function listHomemadeFood(region?: string, maker?: string) {
  const qs = new URLSearchParams();
  if (region) qs.set("region", region);
  if (maker) qs.set("maker", maker);
  const q = qs.toString();
  return apiRequest<{
    tags: RegionalTagItem[];
    makers: MakerSummary[];
    items: HomemadeProductItem[];
  }>("GET", `/food/home-made${q ? `?${q}` : ""}`);
}

export async function getMakerBySlug(slug: string) {
  return apiRequest<{ maker: MakerSummary; products: HomemadeProductItem[] }>(
    "GET",
    `/makers/${encodeURIComponent(slug)}`
  );
}

export async function smartSearch(params: {
  q?: string;
  department?: string;
  regional?: string;
  homemade?: boolean;
}) {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.department) qs.set("department", params.department);
  if (params.regional) qs.set("regional", params.regional);
  if (params.homemade) qs.set("homemade", "true");
  return apiRequest<{
    items: Array<{
      id: string;
      productCode: string;
      slug: string;
      name: string;
      department: string;
      regionalTag: string | null;
      isHomemade: boolean;
      skuCode: string | null;
      pricePaise: number;
      mrpPaise: number;
    }>;
    total: number;
    expandedTerms: string[];
    appliedFilters: Array<{ key: string; label: string; value: string }>;
  }>("GET", `/search/smart?${qs.toString()}`);
}

export async function staffListRefurbUnits(status?: string) {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest<{ items: RefurbUnitItem[] }>("GET", `/staff/refurbished${qs}`);
}

export async function staffIntakeRefurbUnit(payload: {
  skuCode: string;
  serialNumber: string;
  imei?: string;
  sourceType: "exchange" | "return" | "open_box";
  grade: "A" | "B" | "C";
  pricePaise: number;
}) {
  return apiRequest<RefurbUnitItem>("POST", "/staff/refurbished", payload);
}

export async function staffInspectRefurbUnit(
  unitCode: string,
  payload: {
    checks: Array<{ key: string; passed: boolean; note?: string }>;
    grade: "A" | "B" | "C";
    gradeNotes: string;
    pricePaise: number;
    publish: boolean;
  }
) {
  return apiRequest<RefurbUnitItem>(
    "POST",
    `/staff/refurbished/${encodeURIComponent(unitCode)}/inspect`,
    payload
  );
}
