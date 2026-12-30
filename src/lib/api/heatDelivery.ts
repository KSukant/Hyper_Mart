import { apiRequest } from "@/lib/api/http";

export interface HeatStatus {
  city: string;
  date: string;
  forecastMaxC: number;
  hotTempC: number;
  isHotDay: boolean;
  source: string;
  manualOverride: boolean | null;
  overrideReason: string | null;
  boxMaxMinutes: number;
}

export interface ConsentText {
  id: string;
  key: string;
  version: number;
  title: string;
  bodyText: string;
  active: boolean;
}

export interface HeatBoardData {
  weather: HeatStatus;
  activeOrders: {
    orderCode: string;
    status: string;
    dropPreference: string;
    dropSpot: string | null;
    heatPouchApplied: boolean;
    heatBoxOpenedAt: string | null;
    boxMinutesOpen: number | null;
    boxOverdue: boolean;
  }[];
  openBoxes: HeatBoardData["activeOrders"];
  doorRefusals: {
    id: string;
    refusalCode: string;
    reason: string;
    resolution: string;
    riderId: string;
    createdAt: string;
  }[];
}

export async function getHeatStatusApi(targetDate?: string) {
  const q = targetDate ? `?target_date=${encodeURIComponent(targetDate)}` : "";
  return apiRequest<HeatStatus>("GET", `/delivery/heat-status${q}`);
}

export async function getConsentTextApi(key = "leave_at_door_heat") {
  return apiRequest<ConsentText>("GET", `/delivery/consent-texts/${encodeURIComponent(key)}`);
}

export async function setOrderDropPreferenceApi(
  orderCode: string,
  body: { dropPreference: "hand_to_me" | "leave_at_door" | "call_me"; dropSpot?: string; consentAccepted?: boolean }
) {
  return apiRequest<{ orderCode: string; dropPreference: string; dropSpot: string | null }>(
    "POST",
    `/me/orders/${encodeURIComponent(orderCode)}/drop-preference`,
    body
  );
}

export async function packerHeatPouchApi(pkgId: string, applied: boolean) {
  return apiRequest<{ orderCode: string; heatPouchApplied: boolean }>(
    "POST",
    `/fulfilment/packages/${encodeURIComponent(pkgId)}/heat-pouch`,
    { applied }
  );
}

export async function riderOpenHeatBoxApi(orderCode: string) {
  return apiRequest<{ orderCode: string; heatBoxOpenedAt: string }>(
    "POST",
    `/delivery/orders/${encodeURIComponent(orderCode)}/heat-box-open`,
    {}
  );
}

export async function riderLeftAtDoorApi(
  orderCode: string,
  body: { dropSpot: string; photoKey?: string; note?: string }
) {
  return apiRequest<{ orderCode: string; dropSpot: string }>(
    "POST",
    `/delivery/orders/${encodeURIComponent(orderCode)}/left-at-door`,
    body
  );
}

export async function riderDoorRefusalApi(
  orderCode: string,
  body: { reason: string; photoKey?: string; resolution: "pending" | "redeliver" | "refund_requested" }
) {
  return apiRequest<{ id: string; refusalCode: string; orderCode: string; resolution: string; refundId: string | null }>(
    "POST",
    `/delivery/orders/${encodeURIComponent(orderCode)}/door-refusal`,
    body
  );
}

export async function riderReturnToWarehouseApi(orderCode: string, reason: string) {
  return apiRequest<{ orderCode: string; status: string; freeRedelivery: boolean }>(
    "POST",
    `/delivery/orders/${encodeURIComponent(orderCode)}/return-to-warehouse`,
    { reason }
  );
}

export async function getHeatBoardApi() {
  return apiRequest<HeatBoardData>("GET", "/ops/heat-board");
}

export async function adminHeatOverrideApi(body: {
  weatherDate?: string;
  hotDay: boolean | null;
  reason: string;
}) {
  return apiRequest<HeatStatus>("PUT", "/admin/heat/override", body);
}

export async function adminUpdateConsentTextApi(
  key: string,
  body: { title: string; bodyText: string }
) {
  return apiRequest<ConsentText>(
    "PUT",
    `/admin/consent-texts/${encodeURIComponent(key)}`,
    body
  );
}
