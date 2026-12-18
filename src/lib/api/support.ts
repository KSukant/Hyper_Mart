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
