import { apiRequest, newIdempotencyKey } from "./http";
import type { AdjustmentPayment, VerifyPayload } from "./orderEdits";
import type { ApiResult } from "./types";

const enc = encodeURIComponent;

export interface ReturnRule {
  summary: string;
  type: "returnable" | "exchange_only" | "not_returnable";
  windowDays: number;
  openedRule: "any" | "sealed_only" | "defective_only";
  exchangeAllowed: boolean;
  requirements: Array<{ key: string; label: string }>;
}

/** Current rule for a product (the product detail response carries `returnRule`). */
export async function fetchProductReturnRuleApi(slug: string): Promise<ApiResult<ReturnRule | null>> {
  const res = await apiRequest<{ returnRule?: ReturnRule | null }>("GET", `/products/${enc(slug)}`);
  if (!res.ok) return res;
  return { ok: true, data: res.data.returnRule ?? null };
}

export function verifyExchangePaymentApi(returnId: string, body: VerifyPayload) {
  return apiRequest<{ returnId: string; exchangeDiffState: string | null }>(
    "POST",
    `/me/returns/${enc(returnId)}/exchange-payment/verify`,
    body
  );
}

export function retryExchangePaymentApi(returnId: string) {
  return apiRequest<{ payment: AdjustmentPayment }>("POST", `/me/returns/${enc(returnId)}/exchange-payment`);
}

export interface ReturnLineEligibility {
  lineId: string;
  name: string;
  eligible: boolean;
  returnableQty: number;
  returnUntil: string;
  type: string | null;
  summary: string | null;
  reasons: string[];
  evidenceRequiredFor: string[];
  evidenceAlways: boolean;
  exchangeAllowed: boolean;
  exchangeOnly: boolean;
  exchangeOptions: Array<{ skuId: string; label: string; inStock: boolean; diffPaise?: number }>;
  serialTracked: boolean;
}

export interface PickupSlot {
  slotId: string;
  date: string;
  label: string;
}

export interface ReturnEligibility {
  orderCode: string;
  delivered: boolean;
  maxPhotos?: number;
  lines: ReturnLineEligibility[];
  pickupSlots?: PickupSlot[];
}

export function fetchReturnEligibilityApi(orderCode: string) {
  return apiRequest<ReturnEligibility>("GET", `/me/orders/${enc(orderCode)}/returns/eligibility`);
}

export interface CreateReturnBody {
  lines: Array<{ lineId: string; qty: number; reason: string; evidenceKeys: string[] }>;
  resolution: "refund" | "size_exchange";
  exchangeSkuId?: string;
  refundMethod?: "original" | "wallet";
  pickupSlotId: string;
  pickupDate: string;
}

export function createReturnV2Api(orderCode: string, body: CreateReturnBody, key = newIdempotencyKey()) {
  return apiRequest<{
    returnId?: string;
    status?: string;
    pickupSlotLabel?: string;
    kind?: string;
    caseCode?: string;
    needsPayment?: boolean;
    payment?: AdjustmentPayment;
  }>("POST", `/me/orders/${enc(orderCode)}/returns`, body, { "Idempotency-Key": key });
}

export interface ReturnTimelineStep {
  key: string;
  label: string;
  at: string | null;
  done: boolean;
}

export interface ReturnDetailV2 {
  returnId: string;
  orderCode: string;
  status: string;
  resolution: "refund" | "size_exchange" | null;
  refundMethod: string | null;
  pickupSlotLabel: string | null;
  exchange: { label: string | null; state: string } | null;
  items: Array<{ lineId: string; name: string; qty: number; reason: string | null }>;
  timeline: ReturnTimelineStep[];
  handover: {
    riderFirstName: string | null;
    checking: boolean;
    awaitingCustomer: boolean;
    handoverAt: string | null;
    exchangeAwaitingConfirm: boolean;
  };
  hasReceipt: boolean;
  qcFailedReason: string | null;
  partialRefundPaise: number | null;
  canCancel: boolean;
  canChooseAfterQc: boolean;
}

export function fetchMyReturnsV2Api() {
  return apiRequest<Array<{ returnId: string; orderCode: string; status: string; resolution: string | null }>>(
    "GET",
    "/me/returns"
  );
}

export function fetchReturnDetailV2Api(returnId: string) {
  return apiRequest<ReturnDetailV2>("GET", `/me/returns/${enc(returnId)}`);
}

export interface PickupCode {
  returnId: string;
  qrPayload: string;
  qrSvg?: string;
  shortCode: string;
  expiresAt: string;
}

export function fetchPickupCodeApi(returnId: string, refresh = false) {
  return apiRequest<PickupCode>("GET", `/me/returns/${enc(returnId)}/pickup-code${refresh ? "?refresh=true" : ""}`);
}

export function confirmHandoverApi(returnId: string, kind: "handover" | "exchange" = "handover") {
  return apiRequest("POST", `/me/returns/${enc(returnId)}/handover-confirm`, { kind });
}

export function cancelReturnV2Api(returnId: string) {
  return apiRequest("POST", `/me/returns/${enc(returnId)}/cancel`, {});
}

export function chooseAfterQcApi(returnId: string, choice: "send_back" | "accept_partial") {
  return apiRequest("POST", `/me/returns/${enc(returnId)}/qc-choice`, { choice }, { "Idempotency-Key": newIdempotencyKey() });
}

export function receiptUrl(returnId: string): string {
  return `/api/v1/me/returns/${enc(returnId)}/receipt.pdf`;
}

/* ── rider ── */
export interface RiderReturn {
  returnId: string;
  orderCode: string;
  slot: string | null;
  items: Array<{ name: string; qty: number }>;
  exchangeLabel: string | null;
}

export function fetchRiderReturnsApi() {
  return apiRequest<RiderReturn[]>("GET", "/delivery/returns/mine");
}

export interface ScanResult {
  returnId: string;
  items: Array<{ lineId: string; name: string; qty: number }>;
  checklist: Array<{ key: string; label: string }>;
  serialRequired: boolean;
  photoRequired: { aboveValue: boolean; reasons: string[] };
  exchange: { label: string | null; state: string } | null;
}

export function scanReturnApi(input: { token?: string; shortCode?: string }) {
  return apiRequest<ScanResult>("POST", "/delivery/returns/scan", input);
}

export function submitCheckApi(
  returnId: string,
  body: {
    checklist: Array<{ key: string; pass: boolean }>;
    photos: string[];
    serialSeen?: string;
    mismatch: boolean;
    note?: string;
  }
) {
  return apiRequest<{ passed: boolean; mismatch: boolean; exchangeBlocked: boolean; refundHold: boolean }>(
    "POST",
    `/delivery/returns/${enc(returnId)}/check`,
    body
  );
}

export function handoverOtpApi(returnId: string, otp: string) {
  return apiRequest("POST", `/delivery/returns/${enc(returnId)}/handover-otp`, { otp });
}

export function exchangeHandoverApi(returnId: string) {
  return apiRequest("POST", `/delivery/returns/${enc(returnId)}/exchange-handover`, {}, { "Idempotency-Key": newIdempotencyKey() });
}

export function completePickupApi(returnId: string) {
  return apiRequest("POST", `/delivery/returns/${enc(returnId)}/complete`, {});
}

/* ── QC ── */
export interface QcItem extends ReturnDetailV2 {
  ageHours: number;
  overdue: boolean;
  qcDueAt: string | null;
  mismatch: boolean;
  swapSuspected: boolean;
  refundHold: boolean;
  snapshots: Array<{ lineId: string; summary?: string; rules?: Record<string, unknown> }>;
  check: {
    checklist: Array<{ key: string; label: string; pass: boolean }>;
    photos: string[];
    serialSeen: string | null;
    serialMatch: boolean | null;
    mismatchNote: string | null;
  } | null;
  serials: Array<{ lineId: string; expected: string[]; seen: string | null; match: boolean | null }>;
}

export function fetchQcQueueApi() {
  return apiRequest<QcItem[]>("GET", "/warehouse/returns/qc-queue");
}

export function qcDecideApi(returnId: string, body: { result: "passed" | "failed"; notes?: string; photos: string[] }) {
  return apiRequest("POST", `/warehouse/returns/${enc(returnId)}/qc`, body, { "Idempotency-Key": newIdempotencyKey() });
}

/* ── support ── */
export function fetchSupportReturnsApi(status?: string) {
  return apiRequest<
    Array<{ returnId: string; orderCode: string; status: string; mismatch: boolean; swapSuspected: boolean; refundHold: boolean; createdAt: string }>
  >("GET", `/support/returns-v2${status ? `?status=${enc(status)}` : ""}`);
}

export function fetchSupportReturnApi(returnId: string) {
  return apiRequest<QcItem>("GET", `/support/returns-v2/${enc(returnId)}`);
}

export function partialRefundApi(returnId: string, amountPaise: number, note: string) {
  return apiRequest("POST", `/support/returns/${enc(returnId)}/partial-refund`, { amountPaise, note }, { "Idempotency-Key": newIdempotencyKey() });
}

/* ── admin ── */
export interface PolicyRules {
  type: "returnable" | "exchange_only" | "not_returnable";
  windowDays: number;
  openedRule: "any" | "sealed_only" | "defective_only";
  requirements: string[];
  exchangeAllowed: boolean;
  evidenceReasons?: string[];
  defectWindowHours?: number;
}

export interface PolicyVersion {
  id: string;
  versionCode: string;
  version: number;
  rules: PolicyRules;
  summaryText: string;
  effectiveFrom: string;
  createdBy: string;
}

export interface PolicyRow {
  id: string;
  policyCode: string;
  label: string;
  currentVersion: PolicyVersion | null;
  categories: Array<{ categoryCode: string; products: number }>;
}

export function fetchPoliciesApi() {
  return apiRequest<PolicyRow[]>("GET", "/admin/return-policies");
}

export function fetchPolicyVersionsApi(id: string) {
  return apiRequest<PolicyVersion[]>("GET", `/admin/return-policies/${enc(id)}/versions`);
}

export function createPolicyVersionApi(id: string, rules: PolicyRules, summaryText?: string) {
  return apiRequest<PolicyVersion>("POST", `/admin/return-policies/${enc(id)}/versions`, { rules, summaryText });
}

export function summaryPreview(rules: PolicyRules): string {
  if (rules.type === "not_returnable") {
    return `Not returnable · report damaged or wrong items within ${rules.defectWindowHours ?? 48} hours`;
  }
  const lead = rules.type === "exchange_only" ? "Exchange only" : "Returnable";
  const parts = [`${lead} within ${rules.windowDays} days`];
  if (rules.requirements.includes("tags_attached")) parts.push("tags must be attached");
  else if (rules.requirements.includes("sealed")) parts.push("must be sealed");
  else if (rules.requirements.includes("serial_match")) parts.push("box, accessories and serial must match");
  return parts.join(" · ");
}
