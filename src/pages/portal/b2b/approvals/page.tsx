import { useCallback, useEffect, useState } from "react";
import { Building2, CheckCircle2, RefreshCw, ShieldAlert, XCircle } from "lucide-react";
import {
  staffApproveBusinessApi,
  staffListBusinessApplicationsApi,
  staffRejectBusinessApi,
  staffSuspendBusinessApi,
  type BusinessAccountDto,
} from "@/lib/api/b2b";
import { btn, Pill, toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

const STATUS_FILTERS = [
  { key: "", label: "All" },
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "suspended", label: "Suspended" },
];

function tone(status: string): "green" | "lime" | "red" | "grey" {
  if (status === "approved") return "green";
  if (status === "pending") return "lime";
  if (status === "rejected" || status === "suspended") return "red";
  return "grey";
}

export default function B2bApprovalsPage() {
  const [statusFilter, setStatusFilter] = useState("pending");
  const [items, setItems] = useState<BusinessAccountDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reasonTarget, setReasonTarget] = useState<{
    id: string;
    legalName: string;
    action: "reject" | "suspend";
  } | null>(null);
  const [reasonText, setReasonText] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const res = await staffListBusinessApplicationsApi(statusFilter || undefined);
    setLoading(false);
    if (res.ok) {
      setItems(res.data.items);
    } else {
      toast(res.error.message);
    }
  }, [statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleApprove(ba: BusinessAccountDto) {
    setBusyId(ba.id);
    const res = await staffApproveBusinessApi(ba.id);
    setBusyId(null);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`${ba.legalName} approved for B2B quotes`);
    await load();
  }

  async function handleReasonSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reasonTarget) return;
    const reason = reasonText.trim();
    if (reason.length < 3) {
      toast("Please enter a brief reason (at least 3 characters).");
      return;
    }
    setBusyId(reasonTarget.id);
    const res =
      reasonTarget.action === "reject"
        ? await staffRejectBusinessApi(reasonTarget.id, reason)
        : await staffSuspendBusinessApi(reasonTarget.id, reason);
    setBusyId(null);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(
      reasonTarget.action === "reject"
        ? `${reasonTarget.legalName} rejected`
        : `${reasonTarget.legalName} suspended`
    );
    setReasonTarget(null);
    setReasonText("");
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#111915] flex items-center gap-2">
            <Building2 className="w-6 h-6 text-[#073922]" />
            Business Account Approvals
          </h1>
          <p className="text-sm text-[#54625a] mt-0.5">
            Verify GSTIN applications before businesses can request bulk quotes.
          </p>
        </div>
        <button type="button" onClick={load} className={btn("secondary", "sm")}>
          <RefreshCw className="w-4 h-4 mr-1.5" /> Refresh
        </button>
      </div>

      {/* Filter pills */}
      <div className="flex flex-wrap gap-2">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setStatusFilter(f.key)}
            className={cn(
              "px-3.5 py-2 rounded-xl text-xs font-bold transition-colors min-h-[40px]",
              statusFilter === f.key
                ? "bg-[#073922] text-white"
                : "bg-white border border-black/10 text-[#111915] hover:bg-[#f6f6f2]"
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Reason dialog */}
      {reasonTarget && (
        <form
          onSubmit={handleReasonSubmit}
          className="rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-3"
        >
          <div className="text-sm font-bold text-amber-950">
            {reasonTarget.action === "reject" ? "Reject" : "Suspend"} {reasonTarget.legalName}
          </div>
          <input
            value={reasonText}
            onChange={(e) => setReasonText(e.target.value)}
            placeholder="Reason (logged in audit trail & shown to customer)"
            className="w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-sm"
            autoFocus
            required
          />
          <div className="flex gap-2 justify-end">
            <button
              type="button"
              onClick={() => {
                setReasonTarget(null);
                setReasonText("");
              }}
              className={btn("ghost", "sm")}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId === reasonTarget.id}
              className={btn("primary", "sm")}
            >
              Confirm {reasonTarget.action}
            </button>
          </div>
        </form>
      )}

      {/* List */}
      {loading ? (
        <div className="rounded-2xl bg-white border border-black/10 p-6 space-y-3 animate-pulse">
          <div className="h-5 w-1/3 bg-black/10 rounded" />
          <div className="h-12 w-full bg-black/5 rounded-xl" />
          <div className="h-12 w-full bg-black/5 rounded-xl" />
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl bg-white border border-black/10 p-10 text-center text-sm text-[#54625a]">
          No business applications in this filter.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((ba) => (
            <div
              key={ba.id}
              className="rounded-2xl bg-white border border-black/10 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1 min-w-[240px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-[#54625a]">{ba.accountCode}</span>
                  <Pill tone={tone(ba.status)}>{ba.status.toUpperCase()}</Pill>
                </div>
                <div className="text-base font-extrabold text-[#111915]">
                  {ba.legalName}
                  {ba.tradeName && (
                    <span className="text-xs font-normal text-[#54625a] ml-2">
                      ({ba.tradeName})
                    </span>
                  )}
                </div>
                <div className="text-xs text-[#54625a] font-mono">
                  GSTIN: {ba.gstin} · State {ba.stateCode}
                </div>
                <div className="text-xs text-[#54625a]">
                  {ba.billingAddress?.line1}, {ba.billingAddress?.city} –{" "}
                  {ba.billingAddress?.pincode} · Contact: {ba.contactName} ({ba.contactPhone})
                </div>
                {ba.rejectReason && (
                  <div className="text-xs text-red-700">Reason: {ba.rejectReason}</div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {ba.status !== "approved" && (
                  <button
                    type="button"
                    disabled={busyId === ba.id}
                    onClick={() => handleApprove(ba)}
                    className={btn("primary", "sm")}
                  >
                    <CheckCircle2 className="w-4 h-4 mr-1" /> Approve
                  </button>
                )}
                {ba.status === "pending" && (
                  <button
                    type="button"
                    disabled={busyId === ba.id}
                    onClick={() =>
                      setReasonTarget({
                        id: ba.id,
                        legalName: ba.legalName,
                        action: "reject",
                      })
                    }
                    className={btn("secondary", "sm")}
                  >
                    <XCircle className="w-4 h-4 mr-1" /> Reject
                  </button>
                )}
                {ba.status === "approved" && (
                  <button
                    type="button"
                    disabled={busyId === ba.id}
                    onClick={() =>
                      setReasonTarget({
                        id: ba.id,
                        legalName: ba.legalName,
                        action: "suspend",
                      })
                    }
                    className={btn("secondary", "sm")}
                  >
                    <ShieldAlert className="w-4 h-4 mr-1" /> Suspend
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
