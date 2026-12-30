import { apiRequest } from "@/lib/api/http";
import type { TryOnArea, TryOnConfig, TryOnSkuItem } from "@/features/tryon/engine/types";

export interface IncompleteTryOnSku {
  skuId: string;
  skuCode: string;
  productCode: string;
  productName: string;
  shadeName: string;
  tryOnArea: TryOnArea | null;
  tryOnEnabled: boolean;
  missingFields: string[];
}

export async function getTryOnConfigApi() {
  return apiRequest<TryOnConfig>("GET", "/beauty/try-on/config");
}

export async function getTryOnCatalogApi(params?: {
  area?: TryOnArea;
  q?: string;
  family?: string;
  cursor?: number;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params?.area) qs.set("area", params.area);
  if (params?.q) qs.set("q", params.q);
  if (params?.family) qs.set("family", params.family);
  if (params?.cursor) qs.set("cursor", String(params.cursor));
  if (params?.limit) qs.set("limit", String(params.limit));
  const q = qs.toString();
  return apiRequest<{
    items: TryOnSkuItem[];
    total: number;
    nextCursor: number | null;
  }>("GET", `/beauty/try-on/catalog${q ? `?${q}` : ""}`);
}

export async function adminListIncompleteTryOnApi() {
  return apiRequest<{ items: IncompleteTryOnSku[] }>(
    "GET",
    "/admin/beauty/try-on/incomplete"
  );
}

export async function adminBulkToggleTryOnApi(skuCodes: string[], enabled: boolean) {
  return apiRequest<{ updated: number }>(
    "POST",
    "/admin/beauty/try-on/bulk-toggle",
    { skuCodes, enabled }
  );
}
