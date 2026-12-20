import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Eye, FileText, ShieldAlert } from "lucide-react";
import { MetricCard } from "@/components/portal/MetricCard";
import { computeReconciliationMismatches, useHm } from "@/store/hm";
import { useGateStaff } from "@/components/hub/StaffGate";
import { useStaffSession } from "@/store/staffSession";
import { isApiDataSource } from "@/lib/api/http";
import { staffActor, type ApiResult } from "@/lib/api/types";
import {
  approveRefund,
  listRefunds,
  rejectRefund,
  releaseRefund,
  revealRefundPayout,
  reviewRefund,
} from "@/lib/api/refunds";
import {
  approveCodSettlement,
  getCodSummaryApi,
  verifyCodDeposit,
  type CodSummaryResponse,
} from "@/lib/api/cod";
import {
  downloadInvoicePdfApi,
  downloadInvoicesZipApi,
  downloadReportCsvApi,
  getCodReportApi,
  getGstReportApi,
  getOrderInvoiceApi,
  getPaymentsReportApi,
  getRefundsReportApi,
  getSalesReportApi,
  type CodReportData,
  type GstReportData,
  type OrderInvoiceData,
  type PaymentsReportData,
  type RefundsReportData,
  type SalesReportData,
} from "@/lib/api/reports";
import { ActionMessage, EmptyNote, SmallButton, fmtTime, useHubAction } from "@/components/hub/ui";
import { formatINR } from "@/lib/format";
import type { StaffRole } from "@/lib/staff";
import type { HmRefund } from "@/store/hmTypes";

function useFinanceActor() {
  const gate = useGateStaff();
  const profiles = useStaffSession((s) => s.profiles);
  const apiMode = isApiDataSource();
  const profile = apiMode ? Object.values(profiles)[0] : undefined;
  const actor = gate
    ? staffActor(gate.staff)
    : { id: "FIN-202", name: "Finance Staff", role: "finance_executive" as StaffRole };
  const hasPerm = (perm: string, fallback: boolean) =>
    apiMode && profile ? perm in profile.permissions : fallback;
  return { actor, hasPerm, apiMode };
}

function toIstDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  } catch {
    return iso.slice(0, 10);
  }
}

export function LivePaymentLedgerView() {
  const payments = useHm((s) => s.payments);
  const apiMode = isApiDataSource();
  const [methodFilter, setMethodFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [invoice, setInvoice] = useState<OrderInvoiceData | null>(null);
  const [invoiceErr, setInvoiceErr] = useState<string | null>(null);

  const openInvoice = async (orderCode: string) => {
    setInvoiceErr(null);
    const res = await getOrderInvoiceApi(orderCode);
    if (res.ok) setInvoice(res.data);
    else setInvoiceErr(res.error.message);
  };

  const filtered = useMemo(
    () =>
      payments.filter((p) => {
        if (methodFilter !== "All" && p.method !== methodFilter.toLowerCase()) return false;
        if (search.trim()) {
          const q = search.toLowerCase();
          return (
            p.id.toLowerCase().includes(q) ||
            p.orderId.toLowerCase().includes(q) ||
            p.reference.toLowerCase().includes(q)
          );
        }
        return true;
      }),
    [payments, methodFilter, search]
  );

  const totalSettled = payments.filter((p) => p.status === "successful").reduce((s, p) => s + p.amount, 0);
  const totalPending = payments.filter((p) => p.status === "pending" || p.status === "initiated").reduce((s, p) => s + p.amount, 0);
  const totalRefunded = payments.filter((p) => p.status === "refunded" || p.status === "partially_refunded").reduce((s, p) => s + p.amount, 0);

  return (
    <div className="space-y-6" data-testid="finance-payment-ledger">
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <MetricCard label="Total Transactions" value={payments.length} dotColor="gray" />
        <MetricCard label="Successful Volume" value={formatINR(totalSettled)} dotColor="emerald" />
        <MetricCard label="Pending / COD" value={formatINR(totalPending)} dotColor="amber" />
        <MetricCard label="Refunded Orders" value={formatINR(totalRefunded)} dotColor="blue" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white border border-gray-200 p-4">
        <div className="flex flex-wrap gap-2 text-xs">
          {["All", "UPI", "Card", "Netbanking", "Wallet", "COD"].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMethodFilter(m)}
              className={`px-3 py-1.5 rounded-lg font-bold border ${methodFilter === m ? "bg-rose-700 text-white border-rose-700" : "bg-white text-gray-700 border-gray-200"}`}
            >
              {m}
            </button>
          ))}
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search order ID / ref…"
          className="h-9 w-60 rounded-lg border border-gray-300 px-3 text-xs"
        />
      </div>

      <div className="rounded-2xl bg-white border border-gray-200 p-4 overflow-x-auto">
        {filtered.length === 0 ? (
          <EmptyNote>No payment transactions yet — payments appear here as customers place orders.</EmptyNote>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-gray-200 text-gray-500 uppercase text-[10px]">
              <tr>
                <th className="py-2">Payment ID</th>
                <th>Order</th>
                <th>Method</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Reference</th>
                <th>Time (IST)</th>
                {apiMode && <th className="text-right">Invoice</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 font-mono font-bold">{p.id}</td>
                  <td className="font-mono font-semibold text-rose-700">{p.orderId}</td>
                  <td className="uppercase">{p.method}</td>
                  <td className="font-bold">{formatINR(p.amount)}</td>
                  <td>
                    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-bold uppercase">
                      {p.status.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td className="font-mono text-gray-600">{p.reference}</td>
                  <td className="text-gray-500">{fmtTime(p.createdAt)}</td>
                  {apiMode && (
                    <td className="text-right">
                      <button
                        type="button"
                        onClick={() => void openInvoice(p.orderId)}
                        className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 text-[11px] font-bold text-gray-700 hover:bg-gray-50"
                      >
                        <FileText className="h-3 w-3" /> Invoice
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {invoiceErr && <p className="mt-2 text-xs font-semibold text-rose-700">{invoiceErr}</p>}
      </div>

      {invoice && (
        <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-3" data-testid="order-invoice-panel">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-gray-900">
                Invoice {invoice.invoiceNo ?? "Draft"} · Order {invoice.orderCode}
              </h3>
              <p className="text-xs text-gray-500">
                Date (IST): {invoice.invoiceDateIst} · Customer: {invoice.customerName}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <SmallButton
                onClick={() =>
                  void downloadInvoicePdfApi(invoice.orderCode).then((r) => {
                    if (!r.ok) setInvoiceErr(r.message);
                  })
                }
              >
                <Download className="inline h-3.5 w-3.5 mr-1" /> Download invoice (PDF)
              </SmallButton>
              <SmallButton tone="plain" onClick={() => setInvoice(null)}>
                Close
              </SmallButton>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b text-gray-500 uppercase text-[10px]">
                <tr>
                  <th className="py-1.5">Item</th>
                  <th>HSN</th>
                  <th>GST %</th>
                  <th className="text-right">Qty</th>
                  <th className="text-right">Taxable</th>
                  <th className="text-right">CGST</th>
                  <th className="text-right">SGST</th>
                  <th className="text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {invoice.lines.map((l) => (
                  <tr key={l.skuCode}>
                    <td className="py-1.5 font-semibold">{l.name}</td>
                    <td className="font-mono">{l.hsnCode}</td>
                    <td>{l.gstRatePct}%</td>
                    <td className="text-right">{l.qty}</td>
                    <td className="text-right">{formatINR(l.taxablePaise / 100)}</td>
                    <td className="text-right">{formatINR(l.cgstPaise / 100)}</td>
                    <td className="text-right">{formatINR(l.sgstPaise / 100)}</td>
                    <td className="text-right font-bold">{formatINR(l.lineTotalPaise / 100)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-4 border-t pt-2 text-xs text-gray-700">
            <span>Taxable: <strong>{formatINR(invoice.totals.taxablePaise / 100)}</strong></span>
            <span>CGST: <strong>{formatINR(invoice.totals.cgstPaise / 100)}</strong></span>
            <span>SGST: <strong>{formatINR(invoice.totals.sgstPaise / 100)}</strong></span>
            <span>Credits: <strong>{formatINR(invoice.totals.creditsPaise / 100)}</strong></span>
            <span>Final Payable: <strong>{formatINR(invoice.totals.finalPayablePaise / 100)}</strong></span>
          </div>
        </div>
      )}
    </div>
  );
}

export function LiveRefundProcessingView() {
  const { actor, hasPerm, apiMode } = useFinanceActor();
  const isManagerFallback = actor.role === "finance_manager" || actor.role === "super_admin";
  const canPrepare = hasPerm("refund.prepare", true);
  const canApprove = hasPerm("refund.approve", isManagerFallback);
  const canRelease = hasPerm("refund.release", isManagerFallback);

  const refunds = useHm((s) => s.refunds) as Array<
    HmRefund & {
      approvedBy?: string;
      gatewayRefundId?: string;
      hasPayoutDetails?: boolean;
      needsSupportReview?: boolean;
    }
  >;
  const { msg, runAsync } = useHubAction();
  const [sourceFilter, setSourceFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [methodFilter, setMethodFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [utrById, setUtrById] = useState<Record<string, string>>({});
  const [revealId, setRevealId] = useState<string | null>(null);
  const [revealReason, setRevealReason] = useState("");
  const [revealedText, setRevealedText] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [apiItems, setApiItems] = useState<typeof refunds | null>(null);

  useEffect(() => {
    if (!apiMode) return;
    let alive = true;
    void listRefunds().then((res) => {
      if (alive && res.ok) setApiItems(res.data as typeof refunds);
    });
    return () => {
      alive = false;
    };
  }, [apiMode, refunds]);

  const rows = apiMode && apiItems ? apiItems : refunds;
  const filtered = useMemo(
    () =>
      rows.filter((r) => {
        if (sourceFilter !== "all" && r.source !== sourceFilter) return false;
        if (statusFilter !== "all" && r.status !== statusFilter) return false;
        if (methodFilter !== "all" && (r.method as string) !== methodFilter) return false;
        if (dateFilter && toIstDate(r.createdAt) !== dateFilter) return false;
        return true;
      }),
    [rows, sourceFilter, statusFilter, methodFilter, dateFilter]
  );

  const awaiting = filtered.filter((r) => ["requested", "under_review", "approved"].includes(r.status)).length;
  const releasedSum = filtered.filter((r) => r.status === "successful").reduce((s, r) => s + r.amount, 0);

  const guardRun = async (id: string, fn: () => Promise<ApiResult<unknown>>, okMsg?: string) => {
    if (busyId === id) return false;
    setBusyId(id);
    try {
      return await runAsync(fn, okMsg);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6" data-testid="finance-refunds">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricCard label="Total Refund Requests" value={filtered.length} dotColor="gray" />
        <MetricCard label="Awaiting Release" value={awaiting} dotColor="amber" />
        <MetricCard label="Released Refunds" value={formatINR(releasedSum)} dotColor="emerald" />
      </div>

      <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-gray-600">
            Signed in as <strong>{actor.name}</strong> ({actor.role.replace(/_/g, " ")}).{" "}
            {canRelease
              ? "Finance Manager: you can Approve, Reject, and Release refunds."
              : "Finance Executive: you can Review & Verify refunds (Manager sign-off required to Approve or Release)."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select aria-label="Filter refund source" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="h-9 rounded-lg border border-gray-300 px-2">
            <option value="all">All sources</option>
            <option value="return">Return</option>
            <option value="weight_adjustment">Weight adjustment</option>
            <option value="shortage">Shortage</option>
            <option value="cancel">Cancel</option>
            <option value="rto">RTO</option>
            <option value="goodwill">Goodwill</option>
            <option value="complaint">Complaint</option>
            <option value="late_payment">Late payment</option>
          </select>
          <select aria-label="Filter refund status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-9 rounded-lg border border-gray-300 px-2">
            <option value="all">All statuses</option>
            <option value="requested">Requested</option>
            <option value="under_review">Under review</option>
            <option value="approved">Approved</option>
            <option value="processing">Processing</option>
            <option value="successful">Successful</option>
            <option value="failed">Failed</option>
            <option value="rejected">Rejected</option>
          </select>
          <select aria-label="Filter refund method" value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)} className="h-9 rounded-lg border border-gray-300 px-2">
            <option value="all">All methods</option>
            <option value="online">Online</option>
            <option value="cod_upi">COD UPI</option>
            <option value="cod_bank">COD Bank</option>
            <option value="wallet">Wallet</option>
          </select>
          <input aria-label="Filter refund date" type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} className="h-9 rounded-lg border border-gray-300 px-2" />
        </div>

        <ActionMessage msg={msg} />
        {filtered.length === 0 ? (
          <EmptyNote>No refund requests yet — generated automatically from cancellations, returns or weight differences.</EmptyNote>
        ) : (
          <div className="divide-y divide-gray-100">
            {filtered.map((rf) => {
              const needsUtr = apiMode && (rf.method as string) !== "online";
              return (
                <div key={rf.id} data-testid={`refund-row-${rf.id}`} className="py-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong className="font-mono text-sm">{rf.id}</strong> · Order <strong className="font-mono">{rf.orderId}</strong> · {formatINR(rf.amount)} ({rf.method.toUpperCase()})
                      <p className="text-gray-600">{rf.source.replace(/_/g, " ")} — {rf.reason}</p>
                      <p className="text-[11px] text-gray-500">
                        Status: <strong className="uppercase">{rf.status.replace(/_/g, " ")}</strong>
                        {rf.preparedBy && <> · Reviewed by {rf.preparedBy}</>}
                        {rf.approvedBy && <> · Approved by {rf.approvedBy}</>}
                        {rf.releasedBy && <> · Released by {rf.releasedBy}</>}
                        {rf.gatewayRefundId && <> · Ref: <span className="font-mono">{rf.gatewayRefundId}</span></>}
                      </p>
                      {revealedText[rf.id] && (
                        <p className="text-[11px] font-mono text-emerald-800">Payout: {revealedText[rf.id]}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {rf.hasPayoutDetails && (
                        <SmallButton tone="plain" onClick={() => setRevealId(revealId === rf.id ? null : rf.id)}>
                          <Eye className="inline h-3 w-3 mr-1" />Reveal payout
                        </SmallButton>
                      )}
                      {rf.status === "requested" && canPrepare && (
                        <SmallButton
                          tone="plain"
                          disabled={busyId === rf.id}
                          onClick={() => void guardRun(rf.id, () => reviewRefund(actor, rf.id), `Refund ${rf.id} reviewed.`)}
                        >
                          Review &amp; Verify
                        </SmallButton>
                      )}
                      {(rf.status === "requested" || rf.status === "under_review") && canApprove && (
                        <>
                          <SmallButton
                            disabled={busyId === rf.id}
                            onClick={() => void guardRun(rf.id, () => approveRefund(actor, rf.id), `Approved ${rf.id}.`)}
                          >
                            Approve
                          </SmallButton>
                          <SmallButton
                            tone="danger"
                            disabled={busyId === rf.id}
                            onClick={() => setRejectId(rejectId === rf.id ? null : rf.id)}
                          >
                            Reject
                          </SmallButton>
                        </>
                      )}
                      {["requested", "under_review", "approved"].includes(rf.status) && canRelease && (
                        <>
                          {needsUtr && (
                            <input
                              aria-label={`UTR for ${rf.id}`}
                              value={utrById[rf.id] ?? ""}
                              onChange={(e) => setUtrById((m) => ({ ...m, [rf.id]: e.target.value }))}
                              placeholder="UTR / ref…"
                              className="h-8 w-32 rounded-lg border border-gray-300 px-2 text-xs"
                            />
                          )}
                          <SmallButton
                            disabled={busyId === rf.id}
                            onClick={() =>
                              void guardRun(
                                rf.id,
                                () => releaseRefund(actor, rf.id, needsUtr ? utrById[rf.id] : undefined),
                                `Released ${rf.id}.`
                              )
                            }
                          >
                            Release Refund
                          </SmallButton>
                        </>
                      )}
                    </div>
                  </div>
                  {revealId === rf.id && (
                    <div className="flex gap-2">
                      <input
                        aria-label="Reveal payout reason"
                        value={revealReason}
                        onChange={(e) => setRevealReason(e.target.value)}
                        placeholder="Audit reason to reveal payout details…"
                        className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs"
                      />
                      <SmallButton
                        tone="plain"
                        onClick={() =>
                          void guardRun(rf.id, async () => {
                            const r = await revealRefundPayout(rf.id, revealReason);
                            if (!r.ok) return r;
                            setRevealedText((m) => ({
                              ...m,
                              [rf.id]:
                                r.data.payoutDetails ??
                                r.data.payoutUpiId ??
                                r.data.maskedPayout ??
                                r.data.masked ??
                                "Verified",
                            }));
                            setRevealId(null);
                            setRevealReason("");
                            return { ok: true, data: r.data };
                          }, `Payout revealed for ${rf.id}.`)
                        }
                      >
                        Confirm Reveal
                      </SmallButton>
                    </div>
                  )}
                  {rejectId === rf.id && (
                    <div className="flex gap-2">
                      <input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Rejection reason…" className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
                      <SmallButton
                        tone="danger"
                        onClick={() =>
                          void guardRun(rf.id, () => rejectRefund(actor, rf.id, rejectReason)).then((ok) => {
                            if (ok) setRejectId(null);
                          })
                        }
                      >
                        Confirm Reject
                      </SmallButton>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function LiveCodSettlementView() {
  const { actor, hasPerm, apiMode } = useFinanceActor();
  const isManagerFallback = actor.role === "finance_manager" || actor.role === "super_admin";
  const canVerify = hasPerm("cod.deposit.verify", true);
  const canSettle = hasPerm("cod.settlement.approve", isManagerFallback);

  const collections = useHm((s) => s.codCollections);
  const deposits = useHm((s) => s.codDeposits);
  const { msg, runAsync } = useHubAction();
  const [summary, setSummary] = useState<CodSummaryResponse | null>(null);
  const [mismatchId, setMismatchId] = useState<string | null>(null);
  const [mismatchNote, setMismatchNote] = useState("");

  const loadSummary = useCallback(async () => {
    if (!apiMode) return;
    const res = await getCodSummaryApi();
    if (res.ok) setSummary(res.data);
  }, [apiMode]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, deposits]);

  const totalCollected = apiMode && summary
    ? (summary.cashHeldByPartner.reduce((s, p) => s + p.cashInHandPaise, 0) +
        Object.values(summary.depositsByStatus).reduce((s, b) => s + b.totalPaise, 0)) / 100
    : collections.reduce((s, c) => s + c.collected, 0);
  const pendingDeposits = apiMode && summary
    ? summary.depositsByStatus.submitted?.count ?? 0
    : deposits.filter((d) => d.status === "submitted").length;
  const settledSum = apiMode && summary
    ? (summary.depositsByStatus.settled?.totalPaise ?? 0) / 100
    : deposits.filter((d) => d.status === "settled").reduce((s, d) => s + d.amount, 0);

  return (
    <div className="space-y-6" data-testid="finance-cod">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricCard label="COD Collections" value={formatINR(totalCollected)} dotColor="blue" />
        <MetricCard label="Deposits Pending Verify" value={pendingDeposits} dotColor="amber" />
        <MetricCard label="COD Settled" value={formatINR(settledSum)} dotColor="emerald" />
      </div>

      {apiMode && summary && summary.cashHeldByPartner.length > 0 && (
        <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-2">
          <h3 className="text-sm font-bold text-gray-900">Cash Held by Delivery Partners</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b text-gray-500">
                <tr><th className="py-1.5">Partner</th><th>Collections</th><th>Cash in Hand</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {summary.cashHeldByPartner.map((p) => (
                  <tr key={p.partnerCode}>
                    <td className="py-1.5 font-mono font-bold">{p.partnerCode} ({p.partnerName})</td>
                    <td>{p.collectionCount}</td>
                    <td className="font-bold">{formatINR(p.cashInHandPaise / 100)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-4">
        <ActionMessage msg={msg} />
        <h3 className="text-sm font-bold text-gray-900">Submitted COD Deposits</h3>
        {deposits.length === 0 ? (
          <EmptyNote>No COD deposits submitted by delivery partners yet.</EmptyNote>
        ) : (
          <div className="divide-y divide-gray-100">
            {deposits.map((d) => (
              <div key={d.id} data-testid={`cod-deposit-${d.id}`} className="py-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="font-mono text-sm">{d.id}</strong> · Partner <strong className="font-mono">{d.partnerId}</strong> · {formatINR(d.amount)} · Ref: <span className="font-mono">{d.reference}</span>
                    <p className="text-gray-600">
                      {d.orderIds.length > 0 && <>Orders: {d.orderIds.join(", ")} · </>}
                      Status: <strong className="uppercase">{d.status}</strong>
                      {d.verifiedBy && <> · Verified by {d.verifiedBy}</>}
                      {d.approvedBy && <> · Settled by {d.approvedBy}</>}
                    </p>
                    {d.mismatchNote && <p className="text-rose-700 font-semibold">{d.mismatchNote}</p>}
                  </div>
                  <div className="flex gap-2">
                    {d.status === "submitted" && canVerify && (
                      <>
                        <SmallButton tone="plain" onClick={() => void runAsync(async () => { const r = await verifyCodDeposit(actor, d.id); if (r.ok) await loadSummary(); return r; }, `Deposit ${d.id} verified.`)}>
                          Verify Deposit
                        </SmallButton>
                        <SmallButton tone="danger" onClick={() => setMismatchId(mismatchId === d.id ? null : d.id)}>
                          Flag Mismatch
                        </SmallButton>
                      </>
                    )}
                    {(d.status === "verified" || d.status === "mismatch") && (canSettle || !apiMode) && (
                      <SmallButton
                        disabled={!canSettle}
                        onClick={() => void runAsync(async () => { const r = await approveCodSettlement(actor, d.id, "Settled by Finance Manager"); if (r.ok) await loadSummary(); return r; }, `Settlement ${d.id} approved.`)}
                      >
                        Approve Settlement
                      </SmallButton>
                    )}
                  </div>
                </div>
                {mismatchId === d.id && (
                  <div className="flex gap-2">
                    <input value={mismatchNote} onChange={(e) => setMismatchNote(e.target.value)} placeholder="Mismatch reason…" className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
                    <SmallButton
                      tone="danger"
                      onClick={() =>
                        void runAsync(async () => {
                          const r = await verifyCodDeposit(actor, d.id, "short_cash", mismatchNote || "Cash mismatch");
                          if (r.ok) {
                            setMismatchId(null);
                            setMismatchNote("");
                            await loadSummary();
                          }
                          return r;
                        }, `Mismatch flagged on ${d.id}.`)
                      }
                    >
                      Confirm Mismatch
                    </SmallButton>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <h3 className="text-sm font-bold text-gray-900 pt-2">COD Collections per Order</h3>
        {collections.length === 0 ? (
          <EmptyNote>No COD order collections recorded yet.</EmptyNote>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-gray-500 border-b"><tr><th className="py-1.5">Order</th><th>Partner</th><th>Expected</th><th>Collected</th><th>Diff</th><th>Status</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {collections.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2 font-mono font-bold">{c.orderId}</td>
                    <td className="font-mono">{c.partnerId}</td>
                    <td>{formatINR(c.expected)}</td>
                    <td className="font-bold">{formatINR(c.collected)}</td>
                    <td className={c.difference !== 0 ? "text-rose-700 font-bold" : "text-gray-500"}>{formatINR(c.difference)} {c.reason ? `(${c.reason})` : ""}</td>
                    <td className="uppercase font-bold">{c.status.replace(/_/g, " ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function LiveReconciliationView() {
  const hm = useHm();
  const apiMode = isApiDataSource();
  const localMismatches = useMemo(() => computeReconciliationMismatches(hm), [hm]);

  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [tab, setTab] = useState<"sales" | "gst" | "refunds" | "cod">("sales");
  const [payReport, setPayReport] = useState<PaymentsReportData | null>(null);
  const [salesReport, setSalesReport] = useState<SalesReportData | null>(null);
  const [gstReport, setGstReport] = useState<GstReportData | null>(null);
  const [refundsReport, setRefundsReport] = useState<RefundsReportData | null>(null);
  const [codReport, setCodReport] = useState<CodReportData | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!apiMode) return;
    let alive = true;
    const f = dateFrom || undefined;
    const t = dateTo || undefined;
    void Promise.all([
      getPaymentsReportApi(f, t),
      getSalesReportApi(f, t),
      getGstReportApi(f, t),
      getRefundsReportApi(f, t),
      getCodReportApi(f, t),
    ]).then(([p, s, g, r, c]) => {
      if (!alive) return;
      if (p.ok) setPayReport(p.data);
      if (s.ok) setSalesReport(s.data);
      if (g.ok) setGstReport(g.data);
      if (r.ok) setRefundsReport(r.data);
      if (c.ok) setCodReport(c.data);
    });
    return () => {
      alive = false;
    };
  }, [apiMode, dateFrom, dateTo, hm.orders.length, hm.refunds.length, hm.codDeposits.length]);

  const mismatchCount = apiMode && payReport ? payReport.mismatchCount : localMismatches.length;

  return (
    <div className="space-y-6">
      <div className="space-y-4 rounded-2xl bg-white border border-gray-200 p-4" data-testid="finance-reconciliation">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-gray-900">
            Computed Financial Reconciliation ({mismatchCount} mismatch{mismatchCount === 1 ? "" : "es"})
          </h3>
        </div>
        {mismatchCount === 0 ? (
          <EmptyNote>No mismatches detected across payments, refunds, and COD settlements.</EmptyNote>
        ) : apiMode && payReport ? (
          <ul className="divide-y divide-gray-100 text-xs">
            {payReport.mismatches.map((m, idx) => (
              <li key={idx} className="flex items-center justify-between py-2 text-rose-800">
                <span>
                  <ShieldAlert className="mr-1 inline h-3.5 w-3.5" />
                  <strong>{m.type.replace(/_/g, " ")}</strong> · {m.orderCode ?? m.depositCode} {m.detail ? `· ${m.detail}` : ""}
                </span>
                <span className="font-mono font-bold">
                  Diff {formatINR(((m.differencePaise ?? m.amountPaise ?? 0) as number) / 100)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="divide-y divide-gray-100 text-xs">
            {localMismatches.map((m) => (
              <li key={m.id} className="flex items-center justify-between py-2 text-rose-800">
                <span>
                  <ShieldAlert className="mr-1 inline h-3.5 w-3.5" />
                  <strong>{m.type.replace(/_/g, " ")}</strong> · {m.detail}
                </span>
                <span className="font-mono font-bold">Diff {formatINR(m.difference)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {apiMode && (
        <div className="space-y-4 rounded-2xl bg-white border border-gray-200 p-4" data-testid="finance-reports-panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2 text-xs">
              {(["sales", "gst", "refunds", "cod"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTab(k)}
                  className={`px-3 py-1.5 rounded-lg font-bold border uppercase ${tab === k ? "bg-rose-700 text-white border-rose-700" : "bg-white text-gray-700 border-gray-200"}`}
                >
                  {k}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input aria-label="Report date from" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-9 rounded-lg border border-gray-300 px-2" />
              <input aria-label="Report date to" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-9 rounded-lg border border-gray-300 px-2" />
              <SmallButton
                tone="plain"
                onClick={() =>
                  void downloadReportCsvApi(tab, dateFrom || undefined, dateTo || undefined).then((r) =>
                    setExportMsg(r.ok ? `Downloaded ${tab}_report.csv` : r.message)
                  )
                }
              >
                <Download className="inline h-3.5 w-3.5 mr-1" />Export CSV
              </SmallButton>
              <SmallButton
                tone="plain"
                onClick={() =>
                  void downloadInvoicesZipApi(dateFrom || undefined, dateTo || undefined).then((r) =>
                    setExportMsg(r.ok ? "Downloaded hypermart_invoices.zip" : r.message)
                  )
                }
              >
                <Download className="inline h-3.5 w-3.5 mr-1" />Export all invoices (ZIP)
              </SmallButton>
            </div>
          </div>
          {exportMsg && <p className="text-xs font-semibold text-emerald-800">{exportMsg}</p>}

          {tab === "sales" && salesReport && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs" data-testid="finance-sales-report">
              <MetricCard label="Orders" value={salesReport.orderCount} dotColor="gray" />
              <MetricCard label="Gross Sales" value={formatINR(salesReport.grossSalesPaise / 100)} dotColor="blue" />
              <MetricCard label="Refunds" value={formatINR(salesReport.refundsPaise / 100)} dotColor="amber" />
              <MetricCard label="Net Revenue" value={formatINR(salesReport.netRevenuePaise / 100)} dotColor="emerald" />
            </div>
          )}

          {tab === "gst" && gstReport && (
            <div className="space-y-3 text-xs" data-testid="finance-gst-report">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <MetricCard label="Taxable" value={formatINR(gstReport.totals.taxablePaise / 100)} dotColor="gray" />
                <MetricCard label="CGST" value={formatINR(gstReport.totals.cgstPaise / 100)} dotColor="blue" />
                <MetricCard label="SGST" value={formatINR(gstReport.totals.sgstPaise / 100)} dotColor="blue" />
                <MetricCard label="Total Tax" value={formatINR(gstReport.totals.taxPaise / 100)} dotColor="emerald" />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="border-b text-gray-500 uppercase text-[10px]">
                    <tr><th className="py-1.5">HSN</th><th>Rate</th><th className="text-right">Taxable</th><th className="text-right">CGST</th><th className="text-right">SGST</th><th className="text-right">Total</th></tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {gstReport.byHsn.map((h) => (
                      <tr key={`${h.hsnCode}-${h.gstRatePct}`}>
                        <td className="py-1.5 font-mono">{h.hsnCode}</td>
                        <td>{h.gstRatePct}%</td>
                        <td className="text-right">{formatINR(h.taxablePaise / 100)}</td>
                        <td className="text-right">{formatINR(h.cgstPaise / 100)}</td>
                        <td className="text-right">{formatINR(h.sgstPaise / 100)}</td>
                        <td className="text-right font-bold">{formatINR(h.totalPaise / 100)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === "refunds" && refundsReport && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs" data-testid="finance-refunds-report">
              <MetricCard label="Refund Count" value={refundsReport.totalCount} dotColor="gray" />
              <MetricCard label="Total Refund Amount" value={formatINR(refundsReport.totalAmountPaise / 100)} dotColor="amber" />
            </div>
          )}

          {tab === "cod" && codReport && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs" data-testid="finance-cod-report">
              <MetricCard label="Total Collected" value={formatINR(codReport.totalCollectedPaise / 100)} dotColor="blue" />
              <MetricCard label="Total Deposited" value={formatINR(codReport.totalDepositedPaise / 100)} dotColor="amber" />
              <MetricCard label="Total Settled" value={formatINR(codReport.totalSettledPaise / 100)} dotColor="emerald" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
