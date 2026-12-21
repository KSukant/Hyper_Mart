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
