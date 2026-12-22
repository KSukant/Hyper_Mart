import { apiRequest } from "./http";
import type { ApiResult } from "./types";

export interface OrderShipmentData {
  shipmentCode: string;
  shipmentType: "bike" | "van" | "courier";
  slotDate: string;
  slotCode: string;
  partnerId?: string | null;
  status: string;
  handlingTags: string[];
  separateBagRequired: boolean;
}

export async function fetchMyOrderShipmentsApi(
  orderCode: string
): Promise<ApiResult<{ shipments: OrderShipmentData[] }>> {
  return apiRequest("GET", `/me/orders/${encodeURIComponent(orderCode)}/shipments`);
}

export interface CourierRuleData {
  ruleCode: string;
  handlingTag: string;
  allowAir: boolean;
  allowBike: boolean;
  allowVan: boolean;
  blockHeatHours: boolean;
  separateBagRequired: boolean;
  notes?: string | null;
}

export async function adminListCourierRulesApi(): Promise<
  ApiResult<{ items: CourierRuleData[] }>
> {
  return apiRequest("GET", "/admin/courier-rules");
}

export async function adminUpsertCourierRuleApi(body: {
  ruleCode?: string | null;
  handlingTag: string;
  allowAir?: boolean;
  allowBike?: boolean;
  allowVan?: boolean;
  blockHeatHours?: boolean;
  separateBagRequired?: boolean;
  notes?: string | null;
}): Promise<ApiResult<CourierRuleData>> {
  return apiRequest("POST", "/admin/courier-rules", body);
}
