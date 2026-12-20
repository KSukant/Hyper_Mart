import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { toast } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api/http";
import { formatINR } from "@/lib/format";
import { useStaffSession } from "@/store/staffSession";

export interface PriceApprovalItem {
  requestCode: string;
  skuCode: string;
  skuName: string;
  productCode: string;
  productName: string;
  cityCode: string;
  currentPricePaise: number;
  requestedPricePaise: number;
  requestedMrpPaise: number | null;
  requestedMemberPricePaise: number | null;
  pctChange: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requestedBy: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export default function ProductApprovalsPage() {
  const profiles = useStaffSession((s) => s.profiles);
  const myEmployeeId = Object.values(profiles)[0]?.employeeId ?? "";

  const [items, setItems] = useState<PriceApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"pending" | "approved" | "rejected">("pending");
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadApprovals = useCallback(async () => {
    setLoading(true);
    const res = await apiRequest<{ items: PriceApprovalItem[] }>("GET", "/admin/catalogue/price-approvals");
    if (res.ok) {
      setItems(res.data.items);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadApprovals();
    const onRefresh = () => void loadApprovals();
    window.addEventListener("hm:staff-refresh", onRefresh);
    return () => window.removeEventListener("hm:staff-refresh", onRefresh);
  }, [loadApprovals]);

  const pendingCount = items.filter((i) => i.status === "pending").length;
  const approvedCount = items.filter((i) => i.status === "approved").length;
  const rejectedCount = items.filter((i) => i.status === "rejected").length;

  const filteredItems = items.filter((item) => item.status === activeTab);
  const selectedItem = filteredItems.find((i) => i.requestCode === selectedCode) ?? filteredItems[0] ?? null;

  const handleDecide = async (requestCode: string, decision: "approve" | "reject") => {
    setSubmitting(true);
    const res = await apiRequest<{ requestCode: string; status: string }>(
      "POST",
      `/admin/catalogue/price-approvals/${encodeURIComponent(requestCode)}/decide`,
      { decision, note: reviewNote.trim() || undefined }
    );
    setSubmitting(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`Price request ${requestCode} ${res.data.status}.`);
    setReviewNote("");
    await loadApprovals();
  };

  return (
    <div className="space-y-6" data-testid="admin-price-approvals">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-gray-950 tracking-tight">Price Change Approvals</h1>
          <p className="text-xs text-gray-500 mt-1">
            Price changes exceeding the approval threshold require sign-off from another authorized reviewer.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadApprovals()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      <div className="flex gap-2 border-b border-gray-200 pb-2">
        {(
          [
            { id: "pending", label: `Pending (${pendingCount})` },
            { id: "approved", label: `Approved (${approvedCount})` },
            { id: "rejected", label: `Rejected (${rejectedCount})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
              activeTab === tab.id ? "bg-emerald-900 text-white" : "bg-white text-gray-600 hover:bg-gray-100"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 rounded-2xl border border-gray-200 bg-white divide-y divide-gray-100">
          {loading && items.length === 0 ? (
            <div className="p-6 text-xs text-gray-500">Loading approval queue…</div>
          ) : filteredItems.length === 0 ? (
            <div className="p-6 text-xs text-gray-500">No {activeTab} price change requests.</div>
          ) : (
            filteredItems.map((item) => {
              const active = selectedItem?.requestCode === item.requestCode;
              return (
                <button
                  key={item.requestCode}
                  type="button"
                  onClick={() => setSelectedCode(item.requestCode)}
                  className={`w-full text-left p-4 text-xs transition ${active ? "bg-emerald-50/70" : "hover:bg-gray-50"}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-gray-950">{item.requestCode}</span>
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                      {item.pctChange}% change
                    </span>
                  </div>
                  <div className="mt-1 font-semibold text-gray-900">
                    {item.productName} · {item.skuName}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-gray-500">
                    <span>
                      {formatINR(Math.round(item.currentPricePaise / 100))} →{" "}
                      <strong className="text-gray-900">{formatINR(Math.round(item.requestedPricePaise / 100))}</strong>
                    </span>
                    <span>By {item.requestedBy}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7 rounded-2xl border border-gray-200 bg-white p-5">
          {!selectedItem ? (
            <div className="py-12 text-center text-xs text-gray-500">Select a price approval request to review.</div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-mono text-lg font-black text-gray-950">{selectedItem.requestCode}</h2>
                    <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 text-[11px] font-bold uppercase text-gray-800">
                      {selectedItem.status === "pending" && <Clock className="h-3 w-3 text-amber-600" />}
                      {selectedItem.status === "approved" && <CheckCircle2 className="h-3 w-3 text-emerald-600" />}
                      {selectedItem.status === "rejected" && <XCircle className="h-3 w-3 text-rose-600" />}
                      {selectedItem.status}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-gray-900 mt-1">
                    {selectedItem.productName} — {selectedItem.skuName} ({selectedItem.skuCode})
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Requested by <strong>{selectedItem.requestedBy}</strong> on{" "}
                    {new Date(selectedItem.createdAt).toLocaleString()} · City {selectedItem.cityCode}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="rounded-xl bg-gray-50 p-3">
                  <div className="text-gray-500">Current Price</div>
                  <div className="text-base font-black text-gray-900 mt-0.5">
                    {formatINR(Math.round(selectedItem.currentPricePaise / 100))}
                  </div>
                </div>
                <div className="rounded-xl bg-emerald-50 p-3">
                  <div className="text-emerald-800">Requested Price</div>
                  <div className="text-base font-black text-emerald-950 mt-0.5">
                    {formatINR(Math.round(selectedItem.requestedPricePaise / 100))}
                  </div>
                </div>
                <div className="rounded-xl bg-amber-50 p-3">
                  <div className="text-amber-800">Delta</div>
                  <div className="text-base font-black text-amber-950 mt-0.5">{selectedItem.pctChange}%</div>
                </div>
              </div>

              <div className="rounded-xl border border-gray-100 bg-gray-50 p-3 text-xs">
                <div className="font-bold text-gray-700">Reason</div>
                <p className="mt-1 text-gray-800">{selectedItem.reason}</p>
              </div>

              {selectedItem.status === "pending" ? (
                selectedItem.requestedBy === myEmployeeId ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    You submitted this request ({myEmployeeId}). Another authorized reviewer must approve or reject it.
                  </div>
                ) : (
                  <div className="space-y-3 pt-2">
                    <input
                      value={reviewNote}
                      onChange={(e) => setReviewNote(e.target.value)}
                      placeholder="Optional review note (logged in audit)…"
                      className="h-10 w-full rounded-xl border border-gray-300 px-3 text-xs"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleDecide(selectedItem.requestCode, "approve")}
                        className="rounded-xl bg-emerald-800 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
                      >
                        Approve &amp; Apply Price
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleDecide(selectedItem.requestCode, "reject")}
                        className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                )
              ) : (
                <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700">
                  Decided by <strong>{selectedItem.decidedBy}</strong> at{" "}
                  {selectedItem.decidedAt ? new Date(selectedItem.decidedAt).toLocaleString() : "—"}
                  {selectedItem.decisionNote && <p className="mt-1">Note: {selectedItem.decisionNote}</p>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
