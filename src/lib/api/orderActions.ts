import { apiRequest, newIdempotencyKey } from "./http";
import type { ApiResult } from "./types";

export interface OrderActionPermission {
  allowed: boolean;
  reason?: string;
  isSubscription?: boolean;
  until?: string | null;
}

export interface OrderActionsMap {
  calendar: OrderActionPermission;
  share: OrderActionPermission;
  edit?: OrderActionPermission;
  addItems?: OrderActionPermission;
  change: OrderActionPermission;
  cancel: OrderActionPermission;
  invoice: OrderActionPermission;
  help: OrderActionPermission;
}

export interface ShareLinkData {
  token: string;
  orderCode: string;
  expiresAt: string;
  viewCount: number;
}

export interface PublicTrackData {
  orderCode: string;
  status: string;
  slot: { date: string; code: string; label: string };
  etaText: string;
  riderFirstName: string | null;
  itemsCount: number;
  timeline: Array<{ status: string; at: string; atIst: string | null }>;
  shipments: Array<{
    shipmentCode: string;
    shipmentType: string;
    status: string;
    slotDate: string;
    slotCode: string;
  }>;
}

export async function createOrderShareLinkApi(
  orderCode: string
): Promise<ApiResult<ShareLinkData>> {
  return apiRequest("POST", `/me/orders/${encodeURIComponent(orderCode)}/share-link`, {});
}

export async function revokeOrderShareLinkApi(
  orderCode: string
): Promise<ApiResult<{ revoked: number; orderCode: string }>> {
  return apiRequest("DELETE", `/me/orders/${encodeURIComponent(orderCode)}/share-link`);
}

export async function fetchPublicTrackApi(token: string): Promise<ApiResult<PublicTrackData>> {
  return apiRequest("GET", `/track/${encodeURIComponent(token)}`);
}

export async function changeOrderSlotApi(
  orderCode: string,
  body: { slotDate: string; slotCode: string; shipmentCode?: string | null }
): Promise<
  ApiResult<{ orderCode: string; slotDate: string; slotCode: string; slotLabel: string }>
> {
  return apiRequest("POST", `/me/orders/${encodeURIComponent(orderCode)}/change-slot`, body, {
    "Idempotency-Key": newIdempotencyKey(),
  });
}

export async function changeOrderAddressApi(
  orderCode: string,
  addressId: string
): Promise<ApiResult<{ orderCode: string; address: Record<string, unknown> }>> {
  return apiRequest(
    "POST",
    `/me/orders/${encodeURIComponent(orderCode)}/change-address`,
    { addressId },
    { "Idempotency-Key": newIdempotencyKey() }
  );
}

export async function cancelOrderV2Api(
  orderCode: string,
  reason: string
): Promise<
  ApiResult<{
    orderCode: string;
    status: string;
    cancelledAt: string;
    refundPending: boolean;
    refundCode?: string | null;
    refundStatus?: string | null;
  }>
> {
  return apiRequest(
    "POST",
    `/me/orders/${encodeURIComponent(orderCode)}/cancel`,
    { reason },
    { "Idempotency-Key": newIdempotencyKey() }
  );
}

export async function downloadOrderBlobApi(
  url: string,
  filename: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) {
      let msg = "Could not download file right now.";
      try {
        const json = (await res.json()) as { error?: { message?: string } };
        if (json?.error?.message) msg = json.error.message;
      } catch {
        // ignore non-json
      }
      return { ok: false, message: msg };
    }
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    return { ok: true };
  } catch {
    return { ok: false, message: "Network error while downloading." };
  }
}
