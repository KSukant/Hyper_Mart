import { computeDashboardMetrics, computeReconciliationMismatches, useHm } from "@/store/hm";
import { apiRequest, withDataSource } from "./http";
import type { ApiResult } from "./types";

export interface SalesReportData {
  orderCount: number;
  grossSalesPaise: number;
  discountsPaise: number;
  creditsPaise: number;
  refundsPaise: number;
  netRevenuePaise: number;
  byDay: Array<{ dateIst: string; orders: number; grossPaise: number; netPaise: number }>;
  byMethod: Array<{ method: string; orders: number; netPaise: number }>;
  byDomain: Array<{ department: string; orders: number; revenuePaise: number }>;
}

export interface GstReportData {
  byHsn: Array<{
    hsnCode: string;
    gstRatePct: number;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    taxPaise: number;
    totalPaise: number;
  }>;
  invoiceRegister: Array<{
    invoiceNo: string | null;
    invoiceDateIst: string;
    orderCode: string;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    taxPaise: number;
    totalPaise: number;
  }>;
  totals: {
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    taxPaise: number;
    totalPaise: number;
  };
}

export interface PaymentsReportData {
  payments: Array<{
    paymentCode: string;
    orderCode: string;
    method: string;
    status: string;
    amountPaise: number;
    gatewayOrderId: string | null;
    gatewayPaymentId: string | null;
    createdAt: string;
  }>;
  mismatches: Array<{
    type: string;
    orderCode?: string;
    depositCode?: string;
    expectedPaise?: number;
    actualPaise?: number;
    differencePaise?: number;
    amountPaise?: number;
    detail?: string;
  }>;
  mismatchCount: number;
}

export interface RefundsReportData {
  totalCount: number;
  totalAmountPaise: number;
  byStatus: Record<string, { count: number; totalPaise: number }>;
  bySource: Record<string, { count: number; totalPaise: number }>;
  items: Array<{
    refundCode: string;
    orderCode: string;
    source: string;
    method: string;
    status: string;
    amountPaise: number;
    createdAtIst: string;
  }>;
}

export interface CodReportData {
  totalCollectedPaise: number;
  totalDepositedPaise: number;
  totalSettledPaise: number;
  collections: Array<{
    collectionCode: string;
    orderCode: string;
    partnerCode: string;
    expectedPaise: number;
    collectedPaise: number;
    differencePaise: number;
    status: string;
  }>;
  deposits: Array<{
    depositCode: string;
    partnerCode: string;
    amountPaise: number;
    reference: string;
    status: string;
  }>;
}

export interface OrderInvoiceData {
  invoiceNo: string | null;
  orderCode: string;
  invoiceDateIst: string;
  customerName: string;
  lines: Array<{
    skuCode: string;
    name: string;
    hsnCode: string;
    gstRatePct: number;
    qty: number;
    unitPricePaise: number;
    lineTotalPaise: number;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
  }>;
  totals: {
    itemsTotalPaise: number;
    discountPaise: number;
    deliveryFeePaise: number;
    codFeePaise: number;
    creditsPaise: number;
    finalPayablePaise: number;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    taxPaise: number;
  };
}

function dateQs(dateFrom?: string, dateTo?: string, extra?: Record<string, string>): string {
  const p = new URLSearchParams();
  if (dateFrom) p.set("dateFrom", dateFrom);
  if (dateTo) p.set("dateTo", dateTo);
  if (extra) Object.entries(extra).forEach(([k, v]) => p.set(k, v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

export async function getDashboardMetrics(): Promise<ApiResult<ReturnType<typeof computeDashboardMetrics>>> {
  return withDataSource(
    () => ({ ok: true, data: computeDashboardMetrics(useHm.getState()) }),
    () => apiRequest("GET", "/reports/dashboard")
  );
}

interface BackendSalesReportRaw {
  totalOrders?: number;
  activeOrders?: number;
  orderCount?: number;
  grossSalesPaise?: number;
  discountsPaise?: number;
  creditsPaise?: number;
  refundsPaise?: number;
  netRevenuePaise?: number;
  byDay?: Array<{ date?: string; dateIst?: string; orders?: number; grossPaise?: number; netPaise?: number }>;
  byPaymentMethod?: Record<string, { orders?: number; netPaise?: number }>;
  byMethod?: Array<{ method: string; orders: number; netPaise: number }>;
  byDomain?:
    | Record<string, { orders?: number; itemsTotalPaise?: number; revenuePaise?: number }>
    | Array<{ department: string; orders: number; revenuePaise: number }>;
}

export async function getSalesReportApi(dateFrom?: string, dateTo?: string): Promise<ApiResult<SalesReportData>> {
  const res = await apiRequest<BackendSalesReportRaw>("GET", `/reports/sales${dateQs(dateFrom, dateTo)}`);
  if (!res.ok) return res;
  const r = res.data;
  const byDay = (r.byDay ?? []).map((d) => ({
    dateIst: d.dateIst ?? d.date ?? "",
    orders: d.orders ?? 0,
    grossPaise: d.grossPaise ?? 0,
    netPaise: d.netPaise ?? 0,
  }));
  const byMethod = Array.isArray(r.byMethod)
    ? r.byMethod
    : Object.entries(r.byPaymentMethod ?? {}).map(([method, v]) => ({
        method,
        orders: v.orders ?? 0,
        netPaise: v.netPaise ?? 0,
      }));
  const byDomain = Array.isArray(r.byDomain)
    ? r.byDomain
    : Object.entries(r.byDomain ?? {}).map(([department, v]) => ({
        department,
        orders: v.orders ?? 0,
        revenuePaise: v.itemsTotalPaise ?? v.revenuePaise ?? 0,
      }));
  return {
    ok: true,
    data: {
      orderCount: r.orderCount ?? r.activeOrders ?? r.totalOrders ?? 0,
      grossSalesPaise: r.grossSalesPaise ?? 0,
      discountsPaise: r.discountsPaise ?? 0,
      creditsPaise: r.creditsPaise ?? 0,
      refundsPaise: r.refundsPaise ?? 0,
      netRevenuePaise: r.netRevenuePaise ?? 0,
      byDay,
      byMethod,
      byDomain,
    },
  };
}

export async function getGstReportApi(dateFrom?: string, dateTo?: string): Promise<ApiResult<GstReportData>> {
  return apiRequest("GET", `/reports/gst${dateQs(dateFrom, dateTo)}`);
}

export async function getPaymentsReportApi(dateFrom?: string, dateTo?: string): Promise<ApiResult<PaymentsReportData>> {
  return apiRequest("GET", `/reports/payments${dateQs(dateFrom, dateTo)}`);
}

export async function getRefundsReportApi(dateFrom?: string, dateTo?: string): Promise<ApiResult<RefundsReportData>> {
  return apiRequest("GET", `/reports/refunds${dateQs(dateFrom, dateTo)}`);
}

export async function getCodReportApi(dateFrom?: string, dateTo?: string): Promise<ApiResult<CodReportData>> {
  return apiRequest("GET", `/reports/cod${dateQs(dateFrom, dateTo)}`);
}

export async function getOrderInvoiceApi(orderCode: string): Promise<ApiResult<OrderInvoiceData>> {
  return apiRequest("GET", `/orders/${encodeURIComponent(orderCode)}/invoice`);
}

export async function downloadInvoicePdfApi(
  orderCode: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  const url = `/api/v1/orders/${encodeURIComponent(orderCode)}/invoice.pdf`;
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    return {
      ok: false,
      message: payload?.error?.message ?? `Invoice PDF unavailable (${res.status})`,
    };
  }
  const blob = await res.blob();
  if (typeof document !== "undefined") {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${orderCode}_invoice.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
  }
  return { ok: true };
}

export async function downloadInvoicesZipApi(
  dateFrom?: string,
  dateTo?: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  const url = `/api/v1/reports/invoices.zip${dateQs(dateFrom, dateTo)}`;
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    return {
      ok: false,
      message: payload?.error?.message ?? `Invoice ZIP export failed (${res.status})`,
    };
  }
  const blob = await res.blob();
  if (typeof document !== "undefined") {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "hypermart_invoices.zip";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
  }
  return { ok: true };
}

export async function downloadReportCsvApi(
  kind: "sales" | "gst" | "payments" | "refunds" | "cod",
  dateFrom?: string,
  dateTo?: string
): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const url = `/api/v1/reports/${kind}${dateQs(dateFrom, dateTo, { format: "csv" })}`;
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) return { ok: false, message: `Export failed (${res.status})` };
  const text = await res.text();
  if (typeof document !== "undefined") {
    const blob = new Blob([text], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${kind}_report.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
  }
  return { ok: true, text };
}

export async function getReconciliationSummary(): Promise<ApiResult<unknown>> {
  return withDataSource(
    () => {
      const s = useHm.getState();
      return {
        ok: true as const,
        data: {
          mismatches: computeReconciliationMismatches(s),
          codCollections: s.codCollections,
          codDeposits: s.codDeposits,
          refunds: s.refunds,
          payments: s.payments,
        },
      };
    },
    () => apiRequest<unknown>("GET", "/reports/payments")
  );
}
