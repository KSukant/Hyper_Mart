import { apiRequest, newIdempotencyKey } from "./http";
import type { ApiResult } from "./types";

export type SubstitutionPref = "remove_refund" | "best_match" | "call_me";

export type EditChange =
  | { kind: "qty"; lineId: string; qty?: number; weightGrams?: number }
  | { kind: "variant"; lineId: string; skuId: string }
  | { kind: "remove"; lineId: string };

export interface EditPreview {
  quoteVersion: number;
  deltaPaise: number;
  allRemoved?: boolean;
  editUntil?: string | null;
  addUntil?: string | null;
  newQuote: { itemsPaise: number; deliveryPaise: number; totalPaise: number };
  changes: Array<{ type: string; text: string }>;
}

export interface AdjustmentPayment {
  razorpayOrderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
  expiresAt: string | null;
  prefill?: { name?: string | null; contact?: string | null };
}

export interface EditResult {
  status: "applied" | "pending_payment" | "reverted";
  editCode?: string;
  refund?: { amountPaise: number; method: string };
  payment?: AdjustmentPayment;
  cancelled?: boolean;
}

export interface VerifyPayload {
  gatewayOrderId: string;
  gatewayPaymentId: string;
  signature: string;
}

const enc = encodeURIComponent;

export function previewEditApi(orderCode: string, changes: EditChange[]) {
  return apiRequest<EditPreview>("POST", `/me/orders/${enc(orderCode)}/edit-preview`, { changes });
}

export function applyEditApi(
  orderCode: string,
  changes: EditChange[],
  quoteVersion: number,
  idempotencyKey: string = newIdempotencyKey()
): Promise<ApiResult<EditResult>> {
  return apiRequest(
    "POST",
    `/me/orders/${enc(orderCode)}/edit`,
    { changes, quoteVersion },
    { "Idempotency-Key": idempotencyKey }
  );
}

export function verifyEditPaymentApi(orderCode: string, body: VerifyPayload) {
  return apiRequest<EditResult>("POST", `/me/orders/${enc(orderCode)}/edit/verify-payment`, body);
}

export interface EligibleOrder {
  orderCode: string;
  slotLabel: string;
  addUntil: string | null;
  paymentMode: "prepaid" | "cod";
}

export function fetchEligibleOrdersApi(skuCode?: string) {
  const q = skuCode ? `?skuId=${enc(skuCode)}` : "";
  return apiRequest<EligibleOrder[]>("GET", `/me/open-orders/eligible${q}`);
}

export function previewAddItemsApi(orderCode: string, items: Array<{ skuId: string; qty: number }>) {
  return apiRequest<EditPreview>("POST", `/me/orders/${enc(orderCode)}/add-items/preview`, {
    items,
  });
}

export function addItemsApi(
  orderCode: string,
  items: Array<{ skuId: string; qty: number }>,
  quoteVersion: number,
  idempotencyKey: string = newIdempotencyKey()
): Promise<ApiResult<EditResult>> {
  return apiRequest(
    "POST",
    `/me/orders/${enc(orderCode)}/add-items`,
    { items, quoteVersion },
    { "Idempotency-Key": idempotencyKey }
  );
}

export function saveSubstitutionPrefsApi(
  orderCode: string,
  body: { default?: SubstitutionPref; lines?: Array<{ lineId: string; pref: SubstitutionPref }> }
) {
  return apiRequest<{ ok: boolean }>("PUT", `/me/orders/${enc(orderCode)}/substitution-prefs`, body);
}

export interface SubstitutionCandidate {
  skuId: string;
  productName: string;
  image: string | null;
  unit: string;
  pricePaise: number;
  diffPaise: number;
  matchReason: string;
}

export interface ActiveSubstitution {
  requestId: string;
  requestCode: string;
  orderCode: string | null;
  itemName: string | null;
  status: string;
  shortQty: number;
  candidates: SubstitutionCandidate[];
  expiresAt: string;
  resultText: string | null;
}

export function fetchActiveSubstitutionsApi() {
  return apiRequest<ActiveSubstitution[]>("GET", "/me/substitutions/active");
}

export interface DecideResult {
  status: string;
  resultText?: string;
  needsPayment?: boolean;
  payment?: AdjustmentPayment;
}

export function decideSubstitutionApi(
  requestId: string,
  body: { skuId?: string; skip?: boolean },
  idempotencyKey: string = newIdempotencyKey()
): Promise<ApiResult<DecideResult>> {
  return apiRequest("POST", `/me/substitutions/${enc(requestId)}/decide`, body, {
    "Idempotency-Key": idempotencyKey,
  });
}

export function verifySubstitutionPaymentApi(requestId: string, body: VerifyPayload) {
  return apiRequest<DecideResult>("POST", `/me/substitutions/${enc(requestId)}/verify-payment`, body);
}

/* ── warehouse (picker) ── */
export function pickLineShortApi(lineId: string, shortQty: number) {
  return apiRequest<{ lineId: string; shortQty: number; candidates: SubstitutionCandidate[] }>(
    "POST",
    `/fulfilment/pick-lines/${enc(lineId)}/short`,
    { shortQty }
  );
}

export function offerSubstitutionApi(lineId: string, shortQty: number, skuIds: string[]) {
  return apiRequest<ActiveSubstitution>(
    "POST",
    `/fulfilment/pick-lines/${enc(lineId)}/offer-substitution`,
    { shortQty, skuIds }
  );
}

export function fetchSubstitutionRequestApi(requestId: string) {
  return apiRequest<ActiveSubstitution>("GET", `/fulfilment/substitution-requests/${enc(requestId)}`);
}

/* ── ops ── */
export interface OpsSubstitution extends ActiveSubstitution {
  customerPhone: string;
  decidedBy: string | null;
}

export function fetchOpsSubstitutionsApi(status?: string) {
  const q = status ? `?status=${enc(status)}` : "";
  return apiRequest<OpsSubstitution[]>("GET", `/admin/substitutions${q}`);
}

export function staffDecideSubstitutionApi(
  requestId: string,
  body: { skuId?: string; skip?: boolean; note: string }
) {
  return apiRequest<DecideResult>("POST", `/admin/substitutions/${enc(requestId)}/decide`, body);
}

export interface OpsCallTask {
  id: string;
  taskCode: string;
  orderCode: string;
  reason: string;
  status: "open" | "done";
  assignedTo: string | null;
  note: string | null;
  customerPhone: string;
  createdAt: string;
}

export function fetchOpsCallTasksApi(status?: string) {
  const q = status ? `?status=${enc(status)}` : "";
  return apiRequest<OpsCallTask[]>("GET", `/admin/ops-call-tasks${q}`);
}

export function patchOpsCallTaskApi(id: string, body: { status?: "open" | "done"; note?: string }) {
  return apiRequest<{ id: string; status: string }>("PATCH", `/admin/ops-call-tasks/${enc(id)}`, body);
}
