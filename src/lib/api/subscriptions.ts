import { apiRequest } from "./http";
import type { ApiResult } from "./types";

export interface SubscriptionItemData {
  id: string;
  skuCode: string;
  productSlug: string;
  productName: string;
  variantLabel: string;
  qtyByWeekday: Record<string, number>;
  ripenessPref?: string | null;
  startDate: string;
  endDate?: string | null;
  active: boolean;
}

export interface SubscriptionPauseData {
  id: string;
  fromDate: string;
  toDate: string;
  reason: string;
}

export interface SubscriptionData {
  subscriptionCode: string;
  status: "active" | "paused" | "cancelled";
  addressId: string;
  addressSummary: string;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  items: SubscriptionItemData[];
  pauses: SubscriptionPauseData[];
}

export interface TomorrowBasketLine {
  skuId: string;
  skuCode: string;
  productId: string;
  productCode: string;
  name: string;
  department: string;
  variantLabel: string;
  qty: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  ripenessPref?: string | null;
}

export interface TomorrowBasketData {
  date: string;
  locked: boolean;
  cutoffTime: string;
  slotWindow: string;
  skipReason?: string | null;
  lines: TomorrowBasketLine[];
  totalPaise: number;
  walletBalancePaise: number;
}

export interface CalendarDayData {
  date: string;
  status:
    | "upcoming"
    | "locked"
    | "built"
    | "skipped_paused"
    | "skipped_low_balance"
    | "skipped_no_items"
    | "delivered"
    | "partially_delivered"
    | "failed";
  basketValuePaise: number;
  chargedPaise: number;
  lines: TomorrowBasketLine[];
  notes?: string | null;
}

export interface WalletSummaryData {
  balancePaise: number;
  ledger: Array<{
    id: string;
    deltaPaise: number;
    reason: string;
    referenceCode: string;
    createdAt: string;
  }>;
}

export interface MorningRunStop {
  assignmentCode: string;
  orderCode: string;
  status: string;
  area: string;
  line1: string;
  pincode: string;
  customerName: string;
  slotDate: string;
  dropPhotoRequired: boolean;
  otpRequired: boolean;
}

export interface AdminSubscriptionsOverview {
  activeCount: number;
  tomorrowDate: string;
  tomorrowBasketsCount: number;
  tomorrowBasketsValuePaise: number;
  skippedByReason: Record<string, number>;
  failuresCount: number;
  slotCapacity: number;
  slotUsed: number;
}

export async function fetchMySubscriptionsApi(): Promise<
  ApiResult<{ subscriptions: SubscriptionData[] }>
> {
  return apiRequest("GET", "/me/subscriptions");
}

export async function createSubscriptionApi(body: {
  addressId: string;
  items: Array<{
    skuCode: string;
    qtyByWeekday: Record<string, number>;
    ripenessPref?: string;
    startDate?: string;
  }>;
}): Promise<ApiResult<SubscriptionData>> {
  return apiRequest("POST", "/me/subscriptions", body);
}

export async function patchSubscriptionApi(
  code: string,
  body: { status?: string; addressId?: string; cancelReason?: string }
): Promise<ApiResult<SubscriptionData>> {
  return apiRequest("PATCH", `/me/subscriptions/${encodeURIComponent(code)}`, body);
}

export async function addSubscriptionItemApi(
  code: string,
  body: {
    skuCode: string;
    qtyByWeekday: Record<string, number>;
    ripenessPref?: string;
    startDate?: string;
  }
): Promise<ApiResult<SubscriptionData>> {
  return apiRequest("POST", `/me/subscriptions/${encodeURIComponent(code)}/items`, body);
}

export async function patchSubscriptionItemApi(
  code: string,
  itemId: string,
  body: { qtyByWeekday?: Record<string, number>; active?: boolean; ripenessPref?: string }
): Promise<ApiResult<SubscriptionData>> {
  return apiRequest(
    "PATCH",
    `/me/subscriptions/${encodeURIComponent(code)}/items/${encodeURIComponent(itemId)}`,
    body
  );
}

export async function deleteSubscriptionItemApi(
  code: string,
  itemId: string
): Promise<ApiResult<{ deleted: boolean }>> {
  return apiRequest(
    "DELETE",
    `/me/subscriptions/${encodeURIComponent(code)}/items/${encodeURIComponent(itemId)}`
  );
}

export async function fetchTomorrowBasketApi(): Promise<ApiResult<TomorrowBasketData>> {
  return apiRequest("GET", "/me/subscriptions/tomorrow");
}

export async function fetchSubscriptionCalendarApi(
  month: string
): Promise<ApiResult<{ month: string; days: CalendarDayData[] }>> {
  return apiRequest("GET", `/me/subscriptions/calendar?month=${encodeURIComponent(month)}`);
}

export async function putSubscriptionDayOverridesApi(
  date: string,
  overrides: Array<{
    subscriptionCode?: string;
    action: "skip_day" | "skip_item" | "set_qty" | "add_once";
    skuCode?: string;
    qty?: number;
    remove?: boolean;
  }>
): Promise<ApiResult<TomorrowBasketData>> {
  return apiRequest("PUT", `/me/subscriptions/days/${encodeURIComponent(date)}`, { overrides });
}

export async function createSubscriptionPauseApi(body: {
  fromDate: string;
  toDate: string;
  reason?: string;
  subscriptionCode?: string;
}): Promise<ApiResult<{ pauseIds: string[]; fromDate: string; toDate: string }>> {
  return apiRequest("POST", "/me/subscriptions/pauses", body);
}

export async function deleteSubscriptionPauseApi(
  pauseId: string
): Promise<ApiResult<{ deleted: boolean }>> {
  return apiRequest("DELETE", `/me/subscriptions/pauses/${encodeURIComponent(pauseId)}`);
}

export async function fetchMyWalletApi(): Promise<ApiResult<WalletSummaryData>> {
  return apiRequest("GET", "/me/wallet");
}

export async function createWalletTopupApi(
  amountPaise: number,
  idempotencyKey: string
): Promise<
  ApiResult<{
    topupCode: string;
    amountPaise: number;
    status: string;
    gatewayOrderId: string;
    keyId: string;
    currency: string;
  }>
> {
  return apiRequest(
    "POST",
    "/me/wallet/topups",
    { amountPaise },
    { idempotencyKey }
  );
}

export async function verifyWalletTopupApi(
  topupCode: string,
  body: { gatewayOrderId: string; gatewayPaymentId: string; signature: string },
  idempotencyKey: string
): Promise<ApiResult<{ topupCode: string; status: string; balancePaise: number }>> {
  return apiRequest(
    "POST",
    `/me/wallet/topups/${encodeURIComponent(topupCode)}/verify`,
    body,
    { idempotencyKey }
  );
}

export async function fetchRiderMorningRunApi(): Promise<
  ApiResult<{ stops: MorningRunStop[] }>
> {
  return apiRequest("GET", "/delivery/morning-run");
}

export async function fetchAdminSubscriptionsOverviewApi(): Promise<
  ApiResult<AdminSubscriptionsOverview>
> {
  return apiRequest("GET", "/admin/subscriptions/overview");
}

export async function fetchAdminSubscriptionsListApi(): Promise<
  ApiResult<{
    items: Array<{
      subscriptionCode: string;
      customerCode: string;
      customerName: string;
      status: string;
      createdAt: string;
    }>;
  }>
> {
  return apiRequest("GET", "/admin/subscriptions");
}
