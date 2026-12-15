import { useMemo, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { MetricCard } from "@/components/portal/MetricCard";
import { computeReconciliationMismatches, useHm } from "@/store/hm";
import { useGateStaff } from "@/components/hub/StaffGate";
import { staffActor } from "@/lib/api/types";
import { approveRefund, rejectRefund, releaseRefund, reviewRefund } from "@/lib/api/refunds";
import { approveCodSettlement, verifyCodDeposit } from "@/lib/api/cod";
import { ActionMessage, EmptyNote, SmallButton, fmtTime, useHubAction } from "@/components/hub/ui";
import { formatINR } from "@/lib/format";
import type { StaffRole } from "@/lib/staff";

function useFinanceActor() {
  const gate = useGateStaff();
  return gate
    ? staffActor(gate.staff)
    : { id: "FIN-202", name: "Finance Staff", role: "finance_executive" as StaffRole };
}

export function LivePaymentLedgerView() {
  const payments = useHm((s) => s.payments);
  const [methodFilter, setMethodFilter] = useState("All");
  const [search, setSearch] = useState("");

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
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function LiveRefundProcessingView() {
  const actor = useFinanceActor();
  const isManager = actor.role === "finance_manager" || actor.role === "super_admin";
  const refunds = useHm((s) => s.refunds);
  const { msg, runAsync } = useHubAction();
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const awaiting = refunds.filter((r) => ["requested", "under_review", "approved"].includes(r.status)).length;
  const releasedSum = refunds.filter((r) => r.status === "successful").reduce((s, r) => s + r.amount, 0);

  return (
    <div className="space-y-6" data-testid="finance-refunds">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricCard label="Total Refund Requests" value={refunds.length} dotColor="gray" />
        <MetricCard label="Awaiting Release" value={awaiting} dotColor="amber" />
        <MetricCard label="Released Refunds" value={formatINR(releasedSum)} dotColor="emerald" />
      </div>

      <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-gray-600">
            Signed in as <strong>{actor.name}</strong> ({actor.role.replace(/_/g, " ")}).{" "}
            {isManager
              ? "Finance Manager: you can Approve, Reject, and Release refunds."
              : "Finance Executive: you can Review & Verify refunds (Manager sign-off required to Approve or Release)."}
          </p>
        </div>
        <ActionMessage msg={msg} />
        {refunds.length === 0 ? (
          <EmptyNote>No refund requests yet — generated automatically from cancellations, returns or weight differences.</EmptyNote>
        ) : (
          <div className="divide-y divide-gray-100">
            {refunds.map((rf) => (
              <div key={rf.id} className="py-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="font-mono text-sm">{rf.id}</strong> · Order <strong className="font-mono">{rf.orderId}</strong> · {formatINR(rf.amount)} ({rf.method.toUpperCase()})
                    <p className="text-gray-600">{rf.source.replace(/_/g, " ")} — {rf.reason}</p>
                    <p className="text-[11px] text-gray-500">
                      Status: <strong className="uppercase">{rf.status.replace(/_/g, " ")}</strong>
                      {rf.preparedBy && <> · Reviewed by {rf.preparedBy}</>}
                      {rf.releasedBy && <> · Released by {rf.releasedBy}</>}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {rf.status === "requested" && (
                      <SmallButton tone="plain" onClick={() => runAsync(() => reviewRefund(actor, rf.id), `Refund ${rf.id} reviewed.`)}>
                        Review &amp; Verify
                      </SmallButton>
                    )}
                    {(rf.status === "requested" || rf.status === "under_review") && (
                      <>
                        <SmallButton disabled={!isManager} title={!isManager ? "Finance Manager required" : undefined} onClick={() => runAsync(() => approveRefund(actor, rf.id), `Approved ${rf.id}.`)}>
                          Approve
                        </SmallButton>
                        <SmallButton tone="danger" disabled={!isManager} title={!isManager ? "Finance Manager required" : undefined} onClick={() => setRejectId(rejectId === rf.id ? null : rf.id)}>
                          Reject
                        </SmallButton>
                      </>
                    )}
                    {["requested", "under_review", "approved"].includes(rf.status) && (
                      <SmallButton disabled={!isManager} title={!isManager ? "Finance Manager required" : undefined} onClick={() => runAsync(() => releaseRefund(actor, rf.id), `Released ${rf.id}.`)}>
                        Release Refund
                      </SmallButton>
                    )}
                  </div>
                </div>
                {rejectId === rf.id && (
                  <div className="flex gap-2">
                    <input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Rejection reason…" className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
                    <SmallButton tone="danger" onClick={() => runAsync(() => rejectRefund(actor, rf.id, rejectReason)).then((ok) => { if (ok) setRejectId(null); })}>
                      Confirm Reject
                    </SmallButton>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function LiveCodSettlementView() {
  const actor = useFinanceActor();
  const isManager = actor.role === "finance_manager" || actor.role === "super_admin";
  const collections = useHm((s) => s.codCollections);
  const deposits = useHm((s) => s.codDeposits);
  const { msg, runAsync } = useHubAction();

  const totalCollected = collections.reduce((s, c) => s + c.collected, 0);
  const pendingDeposits = deposits.filter((d) => d.status === "submitted").length;
  const settledSum = deposits.filter((d) => d.status === "settled").reduce((s, d) => s + d.amount, 0);

  return (
    <div className="space-y-6" data-testid="finance-cod">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricCard label="COD Collections" value={formatINR(totalCollected)} dotColor="blue" />
        <MetricCard label="Deposits Pending Verify" value={pendingDeposits} dotColor="amber" />
        <MetricCard label="COD Settled" value={formatINR(settledSum)} dotColor="emerald" />
      </div>

      <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-4">
        <ActionMessage msg={msg} />
        <h3 className="text-sm font-bold text-gray-900">Submitted COD Deposits</h3>
        {deposits.length === 0 ? (
          <EmptyNote>No COD deposits submitted by delivery partners yet.</EmptyNote>
        ) : (
          <div className="divide-y divide-gray-100">
            {deposits.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
                <div>
                  <strong className="font-mono text-sm">{d.id}</strong> · Partner <strong className="font-mono">{d.partnerId}</strong> · {formatINR(d.amount)} · Ref: <span className="font-mono">{d.reference}</span>
                  <p className="text-gray-600">Orders: {d.orderIds.join(", ")} · Status: <strong className="uppercase">{d.status}</strong></p>
                  {d.mismatchNote && <p className="text-rose-700 font-semibold">{d.mismatchNote}</p>}
                </div>
                <div className="flex gap-2">
                  {d.status === "submitted" && (
                    <SmallButton tone="plain" onClick={() => runAsync(() => verifyCodDeposit(actor, d.id), `Deposit ${d.id} verified.`)}>
                      Verify Deposit
                    </SmallButton>
                  )}
                  {(d.status === "verified" || d.status === "mismatch") && (
                    <SmallButton disabled={!isManager} title={!isManager ? "Finance Manager required" : undefined} onClick={() => runAsync(() => approveCodSettlement(actor, d.id, "Settled by Finance Manager"), `Settlement ${d.id} approved.`)}>
                      Approve Settlement
                    </SmallButton>
                  )}
                </div>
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
  const mismatches = useMemo(() => computeReconciliationMismatches(hm), [hm]);

  return (
    <div className="space-y-4 rounded-2xl bg-white border border-gray-200 p-4" data-testid="finance-reconciliation">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-gray-900">Computed Financial Reconciliation ({mismatches.length} mismatch{mismatches.length === 1 ? "" : "es"})</h3>
      </div>
      {mismatches.length === 0 ? (
        <EmptyNote>No mismatches detected across payments, refunds, and COD settlements.</EmptyNote>
      ) : (
        <ul className="divide-y divide-gray-100 text-xs">
          {mismatches.map((m) => (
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
  );
}
