import { apiRequest } from "./http";
import type { ApiResult } from "./types";

export interface CustodyCheckpointData {
  id: string;
  stage: string;
  actorId: string;
  actorRole: string;
  photoKeys: string[];
  sealCode?: string | null;
  serialScanned?: string | null;
  conditionOk: boolean;
  notes?: string | null;
  createdAt: string;
}

export interface DamageCaseData {
  damageCode: string;
  orderCode?: string;
  supportCaseCode?: string | null;
  claimedSerial?: string | null;
  packedSerial?: string | null;
  serialMismatch: boolean;
  faultStage?: string | null;
  resolution: string;
  photoKeys: string[];
  createdAt: string;
}

export interface OrderCustodyTimeline {
  orderCode: string;
  checkpoints: CustodyCheckpointData[];
  damageCases: DamageCaseData[];
  items: Array<{
    lineCode: string;
    name: string;
    serialNumbers: string[];
    openBoxStatus?: string | null;
  }>;
}

export async function fetchMyOrderCustodyApi(
  orderCode: string
): Promise<ApiResult<OrderCustodyTimeline>> {
  return apiRequest("GET", `/me/orders/${encodeURIComponent(orderCode)}/custody`);
}

export async function submitDamageClaimApi(
  orderCode: string,
  body: {
    orderItemId?: string;
    reason: string;
    claimedSerial?: string;
    photoKeys: string[];
  }
): Promise<
  ApiResult<{
    damageCode: string;
    supportCaseCode: string;
    serialMismatch: boolean;
    status: string;
  }>
> {
  return apiRequest(
    "POST",
    `/me/orders/${encodeURIComponent(orderCode)}/damage-claim`,
    body
  );
}

export async function fetchSupportDamageCasesApi(): Promise<
  ApiResult<{ items: DamageCaseData[] }>
> {
  return apiRequest("GET", "/support/damage-cases");
}

export async function fetchSupportOrderCustodyApi(
  orderCode: string
): Promise<ApiResult<OrderCustodyTimeline>> {
  return apiRequest("GET", `/support/orders/${encodeURIComponent(orderCode)}/custody`);
}

export async function decideDamageCaseApi(
  damageCode: string,
  faultStage: string,
  resolution: "replace_zero" | "refund_full" | "reject_mismatch"
): Promise<ApiResult<{ damageCode: string; faultStage: string; resolution: string }>> {
  return apiRequest(
    "POST",
    `/support/damage-cases/${encodeURIComponent(damageCode)}/decide`,
    { faultStage, resolution }
  );
}
