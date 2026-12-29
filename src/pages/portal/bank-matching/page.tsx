import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Lock,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import {
  approvePendingBankMatchApi,
  confirmSuggestedLineApi,
  getBankReconciliationApi,
  ignoreBankLineApi,
  listBankExpectationsApi,
  listBankLinesApi,
  manualMatchLineApi,
  rejectPendingBankMatchApi,
  uploadBankStatementCsvApi,
  type BankExpectationRow,
  type BankReconciliationSummary,
  type BankStatementLineRow,
} from "@/lib/api/bankTransfer";
import { useGateStaff } from "@/components/hub/StaffGate";
import { formatINR } from "@/lib/format";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

export default function BankMatchingBoardPage() {
  const gate = useGateStaff();
  const isManager = gate?.staff.role === "finance_manager";

  const [lines, setLines] = useState<BankStatementLineRow[]>([]);
  const [expectations, setExpectations] = useState<BankExpectationRow[]>([]);
  const [recon, setRecon] = useState<BankReconciliationSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);
  const [tab, setTab] = useState<"board" | "approvals">("board");
  const [dragLineId, setDragLineId] = useState<string | null>(null);

  // Manual match modal state
  const [linkModal, setLinkModal] = useState<{
    line: BankStatementLineRow;
    orderCode: string;
    reason: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [lRes, eRes, rRes] = await Promise.all([
      listBankLinesApi(),
      listBankExpectationsApi(),
      getBankReconciliationApi(),
    ]);
    setLoading(false);
    if (lRes.ok) setLines(lRes.data.items);
    if (eRes.ok) setExpectations(eRes.data.items);
    if (rRes.ok) setRecon(rRes.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    const res = await uploadBankStatementCsvApi(file, "default");
    setUploading(false);
    if (!res.ok) {
      toast(res.error.message || "Could not import CSV", "error");
      return;
    }
    toast(
      `Imported ${res.data.creditCount} credits: ${res.data.autoMatched} auto-matched, ${res.data.suggested} suggested, ${res.data.unmatched} unmatched`,
      "success"
    );
    void load();
  };

  const autoLines = lines.filter((l) => l.status === "auto_matched" || l.status === "manually_matched");
  const suggestedLines = lines.filter((l) => l.status === "suggested");
  const unmatchedLines = lines.filter((l) => l.status === "unmatched" || l.status === "pending_approval");
  const pendingLines = lines.filter((l) => l.status === "pending_approval");
  const openExpectations = expectations.filter(
    (e) => e.status === "awaiting" || e.status === "partially_paid"
  );

  const submitManualMatch = async () => {
    if (!linkModal || !linkModal.orderCode.trim() || !linkModal.reason.trim()) {
      toast("Order code and reason are required", "error");
      return;
    }
    const res = await manualMatchLineApi(
      linkModal.line.id,
      linkModal.orderCode.trim(),
      linkModal.reason.trim()
    );
    if (!res.ok) {
      toast(res.error.message || "Could not match line", "error");
      return;
    }
    toast(
      res.data.requiresManagerApproval
        ? "Submitted for Finance Manager approval (> ₹50,000)"
        : `Matched to ${linkModal.orderCode}`,
      "success"
    );
    setLinkModal(null);
    void load();
  };

  return (
    <div className="min-h-screen bg-[#FAF8F2] p-4 md:p-6 space-y-6">
      {/* Header + Upload */}
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-extrabold text-[#073922]">Bank Matching Board</h1>
          <p className="text-xs text-[#6B7280]">
            Upload daily bank CSV, confirm close matches, and link unmatched credits to orders
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isManager && (
            <button
              type="button"
              onClick={() => setTab(tab === "board" ? "approvals" : "board")}
              className={cn(
                "min-h-[44px] px-4 rounded-xl text-xs font-bold border cursor-pointer",
                tab === "approvals"
                  ? "bg-[#073922] text-white border-[#073922]"
                  : "bg-white text-[#073922] border-[#D1D5DB]"
              )}
            >
              Approvals ({pendingLines.length})
            </button>
          )}
          <label className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-[#073922] text-white text-xs font-bold hover:bg-[#0B5132] cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>{uploading ? "Importing..." : "Upload CSV"}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(e) => {
                void handleFileUpload(e.target.files?.[0]);
                e.currentTarget.value = "";
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] inline-flex items-center gap-2 px-3.5 rounded-xl border border-[#D1D5DB] bg-white text-xs font-bold cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Refresh
          </button>
        </div>
      </div>

      {/* Daily Reconciliation Strip */}
      <div className="max-w-7xl mx-auto grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white border border-[#E5E7EB] rounded-2xl p-4">
          <div className="text-[11px] font-bold uppercase text-[#6B7280]">Credits imported</div>
          <div className="text-xl font-extrabold text-[#073922] mt-1">
            {formatINR((recon?.importedCreditsPaise ?? 0) / 100)}
          </div>
          <div className="text-[11px] text-[#6B7280]">{recon?.importedCreditsCount ?? 0} lines</div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-2xl p-4">
          <div className="text-[11px] font-bold uppercase text-[#6B7280]">Matched</div>
          <div className="text-xl font-extrabold text-[#0B5132] mt-1">
            {formatINR(((recon?.autoMatchedPaise ?? 0) + (recon?.manualMatchedPaise ?? 0)) / 100)}
          </div>
          <div className="text-[11px] text-[#6B7280]">
            {(recon?.autoMatchedCount ?? 0) + (recon?.manualMatchedCount ?? 0)} lines
          </div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-2xl p-4">
          <div className="text-[11px] font-bold uppercase text-[#6B7280]">Unmatched</div>
          <div className="text-xl font-extrabold text-rose-700 mt-1">
            {formatINR((recon?.unmatchedPaise ?? 0) / 100)}
          </div>
          <div className="text-[11px] text-[#6B7280]">{recon?.unmatchedCount ?? 0} lines</div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-2xl p-4">
          <div className="text-[11px] font-bold uppercase text-[#6B7280]">Awaiting transfers</div>
          <div className="text-xl font-extrabold text-[#111827] mt-1">
            {formatINR((recon?.awaitingExpectationsPaise ?? 0) / 100)}
          </div>
          <div className="text-[11px] text-[#6B7280]">{recon?.awaitingExpectationsCount ?? 0} orders</div>
        </div>
      </div>

      {tab === "approvals" && isManager ? (
        <div className="max-w-7xl mx-auto bg-white border border-[#E5E7EB] rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-extrabold text-[#073922]">
            Pending Finance Manager Approvals (&gt; ₹50,000)
          </h2>
          {pendingLines.length === 0 ? (
            <p className="text-sm text-[#6B7280]">No matches waiting for approval.</p>
          ) : (
            pendingLines.map((l) => (
              <div
                key={l.id}
                className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-amber-200 bg-amber-50"
              >
                <div>
                  <div className="text-sm font-extrabold text-[#111827]">
                    {formatINR(l.amountPaise / 100)} → {l.matchedOrderCode} ({l.matchedCustomerMasked})
                  </div>
                  <div className="text-xs text-[#6B7280]">
                    {l.txnDate} · UTR: {l.utr || "—"} · {l.narration}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      if (!l.pendingMatchId) return;
                      const res = await approvePendingBankMatchApi(l.pendingMatchId);
                      if (res.ok) {
                        toast("Match approved", "success");
                        void load();
                      } else toast(res.error.message, "error");
                    }}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-[#073922] text-white text-xs font-bold cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!l.pendingMatchId) return;
                      const res = await rejectPendingBankMatchApi(l.pendingMatchId, "Rejected");
                      if (res.ok) {
                        toast("Match rejected", "info");
                        void load();
                      } else toast(res.error.message, "error");
                    }}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl border border-rose-300 text-rose-700 bg-white text-xs font-bold cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                    Reject
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left 8 cols: 3 matching groups */}
          <div className="lg:col-span-8 space-y-5">
            {/* Auto-matched (collapsible) */}
            <section className="bg-white border border-[#E5E7EB] rounded-2xl p-4">
              <button
                type="button"
                onClick={() => setAutoOpen((v) => !v)}
                className="w-full flex items-center justify-between text-left cursor-pointer"
              >
                <div className="flex items-center gap-2 text-sm font-extrabold text-[#0B5132]">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Auto & Confirmed Matches ({autoLines.length})</span>
                </div>
                {autoOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </button>
              {autoOpen && (
                <div className="mt-3 divide-y divide-[#F3F4F6]">
                  {autoLines.map((l) => (
                    <div key={l.id} className="py-2.5 flex justify-between text-xs">
                      <span>
                        <strong>{l.matchedOrderCode}</strong> · {l.narration}
                      </span>
                      <span className="font-bold text-[#073922]">{formatINR(l.amountPaise / 100)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Needs a look (suggested) */}
            <section className="bg-white border border-[#E5E7EB] rounded-2xl p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-extrabold text-amber-800">
                <AlertTriangle className="w-4 h-4" />
                <span>Needs a Look ({suggestedLines.length})</span>
              </div>
              {loading ? (
                <div className="h-20 rounded-xl bg-[#F3F4F6] animate-pulse" />
              ) : suggestedLines.length === 0 ? (
                <p className="text-xs text-[#6B7280]">No suggested close matches right now.</p>
              ) : (
                suggestedLines.map((l) => (
                  <div
                    key={l.id}
                    className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/60 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <div className="text-sm font-extrabold text-[#111827]">
                        {formatINR(l.amountPaise / 100)} · {l.txnDate}
                      </div>
                      <div className="text-xs text-[#4B5563]">{l.narration}</div>
                      {l.matchedOrderCode && (
                        <div className="text-xs font-bold text-[#073922]">
                          Candidate: {l.matchedOrderCode} ({l.matchedCustomerMasked})
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await confirmSuggestedLineApi(
                          l.id,
                          l.matchedExpectationId ?? undefined
                        );
                        if (res.ok) {
                          toast("Match confirmed", "success");
                          void load();
                        } else toast(res.error.message, "error");
                      }}
                      className="min-h-[44px] px-4 rounded-xl bg-[#073922] text-white text-xs font-bold cursor-pointer"
                    >
                      Confirm match
                    </button>
                  </div>
                ))
              )}
            </section>

            {/* Unmatched (draggable) */}
            <section className="bg-white border border-[#E5E7EB] rounded-2xl p-4 space-y-3">
              <div className="text-sm font-extrabold text-rose-700">
                Unmatched Credits ({unmatchedLines.length})
              </div>
              {unmatchedLines.length === 0 ? (
                <p className="text-xs text-[#6B7280]">All imported credit lines are matched.</p>
              ) : (
                unmatchedLines.map((l) => (
                  <div
                    key={l.id}
                    draggable={l.status === "unmatched"}
                    onDragStart={() => setDragLineId(l.id)}
                    onDragEnd={() => setDragLineId(null)}
                    className="p-3.5 rounded-xl border border-[#E5E7EB] bg-[#FAF8F2] flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-extrabold text-[#111827]">
                          {formatINR(l.amountPaise / 100)}
                        </span>
                        {l.status === "pending_approval" && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                            <Lock className="w-3 h-3" />
                            Needs Manager Approval
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#6B7280]">
                        {l.txnDate} · UTR: {l.utr || "—"} · {l.narration}
                      </div>
                    </div>
                    {l.status === "unmatched" && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setLinkModal({ line: l, orderCode: "", reason: "" })}
                          className="min-h-[44px] px-3.5 rounded-xl border border-[#073922] text-[#073922] bg-white text-xs font-bold cursor-pointer"
                        >
                          Link to order…
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await ignoreBankLineApi(l.id);
                            if (res.ok) {
                              toast("Line ignored", "info");
                              void load();
                            }
                          }}
                          className="min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] text-xs font-semibold cursor-pointer"
                        >
                          Ignore
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </section>
          </div>

          {/* Right 4 cols: Expected orders (drop targets) */}
          <aside className="lg:col-span-4 bg-white border border-[#E5E7EB] rounded-2xl p-4 space-y-3">
            <h2 className="text-sm font-extrabold text-[#073922]">
              Awaiting Expectations ({openExpectations.length})
            </h2>
            <p className="text-[11px] text-[#6B7280]">
              Drag an unmatched bank line onto an order below to link them.
            </p>
            <div className="space-y-2.5 max-h-[540px] overflow-y-auto">
              {openExpectations.map((e) => (
                <div
                  key={e.id}
                  onDragOver={(ev) => ev.preventDefault()}
                  onDrop={() => {
                    if (!dragLineId) return;
                    const line = lines.find((x) => x.id === dragLineId);
                    if (line) setLinkModal({ line, orderCode: e.orderCode, reason: "" });
                  }}
                  className={cn(
                    "p-3 rounded-xl border transition",
                    dragLineId
                      ? "border-dashed border-[#0B5132] bg-[#EAF7EF]/50"
                      : "border-[#E5E7EB] bg-[#FAF8F2]"
                  )}
                >
                  <div className="flex justify-between text-xs font-extrabold text-[#073922]">
                    <span>{e.orderCode}</span>
                    <span>{formatINR(e.duePaise / 100)}</span>
                  </div>
                  <div className="text-[11px] text-[#6B7280] mt-0.5">
                    {e.customerMasked} · {e.customerUtr ? `UTR: ${e.customerUtr}` : "No UTR yet"}
                  </div>
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}

      {/* Manual link modal */}
      {linkModal && (
        <div className="fixed inset-0 z-50 bg-black/40 grid place-items-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h2 className="text-lg font-extrabold text-[#073922]">
              Link {formatINR(linkModal.line.amountPaise / 100)} to Order
            </h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-[#374151] mb-1">Order code</label>
                <input
                  type="text"
                  value={linkModal.orderCode}
                  onChange={(e) => setLinkModal({ ...linkModal, orderCode: e.target.value })}
                  placeholder="HM-261229-0001"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#374151] mb-1">
                  Reason (logged in audit)
                </label>
                <input
                  type="text"
                  value={linkModal.reason}
                  onChange={(e) => setLinkModal({ ...linkModal, reason: e.target.value })}
                  placeholder="Customer transferred from spouse account"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLinkModal(null)}
                className="min-h-[44px] px-4 rounded-xl border border-[#D1D5DB] text-sm font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={submitManualMatch}
                className="min-h-[44px] px-5 rounded-xl bg-[#073922] text-white text-sm font-bold cursor-pointer"
              >
                Link transfer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
