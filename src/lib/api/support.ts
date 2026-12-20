import { performAction } from "@/lib/orderFlow";
import { useHm } from "@/store/hm";
import { demoCustomers } from "@/data/customers";
import type { HmActor, HmOrder, HmSupportCase } from "@/store/hmTypes";
import type { Customer } from "@/types";
import { apiRequest, isApiDataSource, withDataSource } from "./http";
import { createSupportCaseApi, syncMySupportCasesApi } from "./customerOrders";
import type { ApiResult } from "./types";

export async function listSupportCases(orderId?: string): Promise<ApiResult<HmSupportCase[]>> {
  return withDataSource(
    () => ({
      ok: true,
      data: useHm.getState().supportCases.filter((c) => !orderId || c.orderId === orderId),
    }),
    () => apiRequest<HmSupportCase[]>("GET", `/support/cases${orderId ? `?orderId=${encodeURIComponent(orderId)}` : ""}`)
  );
}

export async function lookupCustomerAndOrders(query: string): Promise<
  ApiResult<{
    orders: HmOrder[];
    customers: Customer[];
    cases: HmSupportCase[];
  }>
> {
  const q = query.trim().toLowerCase();
  const s = useHm.getState();
  if (!q) {
    return {
      ok: true,
      data: { orders: s.orders, customers: demoCustomers, cases: s.supportCases },
    };
  }
  const orders = s.orders.filter(
    (o) =>
      o.id.toLowerCase().includes(q) ||
      o.customerId.toLowerCase().includes(q) ||
      o.customerName.toLowerCase().includes(q) ||
      o.customerPhone.replace(/\s+/g, "").includes(q.replace(/\s+/g, ""))
  );
  const customers = demoCustomers.filter(
    (c) =>
      c.id.toLowerCase().includes(q) ||
      c.name.toLowerCase().includes(q) ||
      c.phone.replace(/\s+/g, "").includes(q.replace(/\s+/g, ""))
  );
  const cases = s.supportCases.filter(
    (c) =>
      c.id.toLowerCase().includes(q) ||
      c.orderId.toLowerCase().includes(q) ||
      c.customerName.toLowerCase().includes(q) ||
      c.customerPhone.replace(/\s+/g, "").includes(q.replace(/\s+/g, ""))
  );
  return { ok: true, data: { orders, customers, cases } };
}

export async function createSupportCase(
  actor: HmActor,
  orderId: string,
  message: string,
  opts?: { category?: HmSupportCase["category"]; priority?: HmSupportCase["priority"]; customerId?: string; customerName?: string; customerPhone?: string }
): Promise<ApiResult<HmSupportCase>> {
  if (isApiDataSource() && actor.portal === "customer") {
    const res = await createSupportCaseApi({ orderCode: orderId || undefined, category: "other", message });
    if (!res.ok) return res;
    await syncMySupportCasesApi(orderId || undefined);
    const created = useHm.getState().supportCases.find((c) => c.id === res.data.caseCode);
    if (created) return { ok: true, data: created };
    return { ok: true, data: { id: res.data.caseCode, orderId, messages: [] } as unknown as HmSupportCase };
  }
  return performAction({
    actor,
    action: "create",
    entity: "support_case",
    id: orderId,
    payload: { message, ...opts },
    reason: message,
  }) as ApiResult<HmSupportCase>;
}

export async function replySupportCase(
  actor: HmActor,
  caseId: string,
  body: string,
  internal = false
): Promise<ApiResult<unknown>> {
  return performAction({
    actor,
    action: "reply",
    entity: "support_case",
    id: caseId,
    payload: { body, internal },
  });
}

export async function routeSupportCase(
  actor: HmActor,
  caseId: string,
  routedTo: "warehouse" | "finance" | "operations"
): Promise<ApiResult<HmSupportCase>> {
  return performAction({
    actor,
    action: "route",
    entity: "support_case",
    id: caseId,
    payload: { routedTo },
  }) as ApiResult<HmSupportCase>;
}

export async function resolveSupportCase(
  actor: HmActor,
  caseId: string,
  resolutionNote?: string
): Promise<ApiResult<HmSupportCase>> {
  return performAction({
    actor,
    action: "resolve",
    entity: "support_case",
    id: caseId,
    reason: resolutionNote,
  }) as ApiResult<HmSupportCase>;
}

/* ── Backend Support Portal API (Phase 9B-2c) ── */

export interface SupportCaseCustomerSummary {
  id?: string;
  customerCode: string;
  name: string;
  phone: string;
  email?: string | null;
  masked: boolean;
}

export interface SupportCaseSummary {
  caseCode: string;
  orderCode: string | null;
  category: string;
  priority: string;
  status: string;
  assignedTo: string | null;
  routedTo: string | null;
  linkedReturnCode?: string | null;
  slaDueAt: string | null;
  slaBreached: boolean;
  createdAt: string;
  updatedAt?: string;
  customer: SupportCaseCustomerSummary;
}

export interface SupportCaseMessageItem {
  authorId: string;
  authorRole: string;
  internal: boolean;
  body: string;
  at: string;
}

export interface SupportLinkedOrder {
  orderCode: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  payablePaise: number;
  slotDate: string;
  slotCode: string;
  createdAt: string;
  items: {
    lineCode: string;
    name: string;
    department: string;
    qtyOrdered: number;
    lineTotalPaise: number;
    itemStatus: string;
  }[];
}

export interface SupportCaseDetail extends SupportCaseSummary {
  photoObjectKey?: string | null;
  photoUrl?: string | null;
  linkedOrder: SupportLinkedOrder | null;
  messages: SupportCaseMessageItem[];
}

export interface SupportCaseCounts {
  total: number;
  open: number;
  inProgress: number;
  routed: number;
  resolved: number;
  assignedToMe: number;
  unassigned: number;
  slaBreached: number;
}

export interface CannedReplyItem {
  id: string;
  title: string;
  category: string;
  body: string;
  createdBy: string;
}

export interface SupportCustomerSearchResult {
  customers: SupportCaseCustomerSummary[];
  orders: {
    orderCode: string;
    status: string;
    paymentMethod: string;
    paymentStatus: string;
    payablePaise: number;
    createdAt: string;
    customerCode: string;
    customerName: string;
  }[];
}

export async function listStaffSupportCasesApi(params?: {
  status?: string;
  category?: string;
  priority?: string;
  assignedTo?: string;
  assignedToMe?: boolean;
  unassigned?: boolean;
  slaBreached?: boolean;
  q?: string;
  sortBy?: string;
  page?: number;
  limit?: number;
}): Promise<ApiResult<{ items: SupportCaseSummary[]; count: number; page: number; limit: number }>> {
  const sp = new URLSearchParams();
  if (params?.status) sp.set("status", params.status);
  if (params?.category) sp.set("category", params.category);
  if (params?.priority) sp.set("priority", params.priority);
  if (params?.assignedTo) sp.set("assignedTo", params.assignedTo);
  if (params?.assignedToMe) sp.set("assignedToMe", "true");
  if (params?.unassigned) sp.set("unassigned", "true");
  if (params?.slaBreached) sp.set("slaBreached", "true");
  if (params?.q) sp.set("q", params.q);
  if (params?.sortBy) sp.set("sortBy", params.sortBy);
  if (params?.page) sp.set("page", String(params.page));
  if (params?.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return apiRequest("GET", `/support/cases${qs ? `?${qs}` : ""}`);
}

export async function getStaffCaseCountsApi(): Promise<ApiResult<SupportCaseCounts>> {
  return apiRequest("GET", "/support/cases/counts");
}

export async function getStaffCaseDetailApi(caseCode: string): Promise<ApiResult<SupportCaseDetail>> {
  return apiRequest("GET", `/support/cases/${encodeURIComponent(caseCode)}`);
}

export async function assignStaffCaseApi(
  caseCode: string,
  employeeId?: string | null
): Promise<ApiResult<SupportCaseDetail>> {
  return apiRequest("POST", `/support/cases/${encodeURIComponent(caseCode)}/assign`, {
    employeeId: employeeId ?? null,
  });
}

export async function replyStaffCaseApi(
  caseCode: string,
  body: string,
  internal = false
): Promise<ApiResult<SupportCaseDetail>> {
  return apiRequest("POST", `/support/cases/${encodeURIComponent(caseCode)}/reply`, {
    body,
    internal,
  });
}

export async function updateStaffCaseStatusApi(
  caseCode: string,
  status: "open" | "in_progress" | "pending_customer" | "routed" | "resolved" | "closed",
  note?: string
): Promise<ApiResult<SupportCaseDetail>> {
  return apiRequest("POST", `/support/cases/${encodeURIComponent(caseCode)}/status`, {
    status,
    note: note || undefined,
  });
}

export async function escalateStaffCaseApi(
  caseCode: string,
  reason: string,
  targetEmployeeId?: string
): Promise<ApiResult<SupportCaseDetail>> {
  return apiRequest("POST", `/support/cases/${encodeURIComponent(caseCode)}/escalate`, {
    reason,
    targetEmployeeId: targetEmployeeId || undefined,
  });
}

export async function requestRefundFromCaseApi(
  caseCode: string,
  amountPaise: number,
  reason: string,
  source?: "goodwill" | "complaint"
): Promise<ApiResult<{ caseCode: string; refundCode: string; refundStatus: string; amountPaise: number }>> {
  return apiRequest("POST", `/support/cases/${encodeURIComponent(caseCode)}/request-refund`, {
    amountPaise,
    reason,
    source: source || undefined,
  });
}

export async function requestReplacementFromCaseApi(
  caseCode: string,
  lineCode: string,
  qty: number,
  reason: string
): Promise<ApiResult<{ caseCode: string; lineCode: string; qty: number; logged: boolean }>> {
  return apiRequest("POST", `/support/cases/${encodeURIComponent(caseCode)}/request-replacement`, {
    lineCode,
    qty,
    reason,
  });
}

export async function linkReturnToCaseApi(
  caseCode: string,
  returnCode: string
): Promise<ApiResult<SupportCaseDetail>> {
  return apiRequest("POST", `/support/cases/${encodeURIComponent(caseCode)}/link-return`, {
    returnCode,
  });
}

export async function revealCaseCustomerContactApi(
  customerId: string,
  reason: string
): Promise<ApiResult<{ phone: string; email?: string | null; name?: string }>> {
  return apiRequest("POST", `/support/customers/${encodeURIComponent(customerId)}/reveal-contact`, {
    reason,
  });
}

export async function searchSupportCustomersAndOrdersApi(
  q: string
): Promise<ApiResult<SupportCustomerSearchResult>> {
  return apiRequest("GET", `/support/cases/customers/search?q=${encodeURIComponent(q)}`);
}

export async function listCannedRepliesApi(): Promise<ApiResult<{ items: CannedReplyItem[] }>> {
  return apiRequest("GET", "/support/cases/canned-replies");
}

export async function createCannedReplyApi(
  title: string,
  category: string,
  body: string
): Promise<ApiResult<CannedReplyItem>> {
  return apiRequest("POST", "/support/cases/canned-replies", { title, category, body });
}

export async function deleteCannedReplyApi(id: string): Promise<ApiResult<{ id: string; deleted: boolean }>> {
  return apiRequest("DELETE", `/support/cases/canned-replies/${encodeURIComponent(id)}`);
}
