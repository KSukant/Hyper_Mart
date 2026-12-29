import { apiRequest } from "./http";
import type { ApiResult } from "./types";

export interface DeliveryPromise {
  label: string;
  date: string;
  slotCode: string | null;
  slotStart: string | null;
  reason: string | null;
}

export interface OfferForecastResult {
  dealPricePaise: number;
  expectedUnitsPerDay: number;
  expectedOrdersPerDay: number;
  dailyCapacity: number;
  totalAvailableStock: number;
  stockRunwayDays: number;
  warnings: string[];
  suggestedCap: number;
  suggestedLimit: number;
  days: {
    day: string;
    expectedOrders: number;
    capacity: number;
    overCapacity: boolean;
  }[];
}

export interface OfferLiveMetrics {
  offerCode: string;
  status: string;
  claimed: number;
  cap: number | null;
  remaining: number | null;
  orders: number;
  avgPerOrder: number;
}

export interface ReorderSuggestionRow {
  id: string;
  skuId: string;
  skuCode: string;
  productName: string;
  avgDailySales: number;
  daysLeft: number;
  suggestedQty: number;
  status: "open" | "ordered" | "dismissed" | string;
  decidedBy: string | null;
  reason: string | null;
  createdAt: string;
}

export function getDeliveryPromiseApi(pincode = "641004"): Promise<ApiResult<DeliveryPromise>> {
  return apiRequest("GET", `/catalogue/promise?pincode=${encodeURIComponent(pincode)}`);
}

export function forecastOfferImpactApi(payload: {
  skuIds: string[];
  dealPricePaise: number;
  startsAt: string;
  endsAt: string;
  cap?: number;
  limit?: number;
}): Promise<ApiResult<OfferForecastResult>> {
  return apiRequest("POST", "/admin/offers/forecast", payload);
}

export function getOfferLiveMetricsApi(offerId: string): Promise<ApiResult<OfferLiveMetrics>> {
  return apiRequest("GET", `/admin/offers/${encodeURIComponent(offerId)}/live`);
}

export function listReorderSuggestionsApi(
  status?: string
): Promise<ApiResult<{ items: ReorderSuggestionRow[] }>> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest("GET", `/inventory/reorder-suggestions${qs}`);
}

export function markReorderOrderedApi(
  id: string,
  qty?: number
): Promise<ApiResult<{ id: string; status: string; suggestedQty: number }>> {
  return apiRequest("POST", `/inventory/reorder-suggestions/${encodeURIComponent(id)}/order`, {
    qty: qty ?? null,
  });
}

export function dismissReorderSuggestionApi(
  id: string,
  reason: string
): Promise<ApiResult<{ id: string; status: string }>> {
  return apiRequest("POST", `/inventory/reorder-suggestions/${encodeURIComponent(id)}/dismiss`, {
    reason,
  });
}
