import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { toast } from "@/components/ui/primitives";
import {
  fetchOpsCallTasksApi,
  fetchOpsSubstitutionsApi,
  patchOpsCallTaskApi,
  staffDecideSubstitutionApi,
  type OpsCallTask,
  type OpsSubstitution,
} from "@/lib/api/orderEdits";
import { formatClock, useSecondsLeft } from "@/lib/useCountdown";

type Tab = "waiting" | "auto" | "calls";

function TimeLeft({ at }: { at: string }) {
  const left = useSecondsLeft(at) ?? 0;
  return <span aria-live="off">{formatClock(left)}</span>;
}

export default function OpsSubstitutionsPage() {
  const [tab, setTab] = useState<Tab>("waiting");
  const [subs, setSubs] = useState<OpsSubstitution[] | null>(null);
  const [calls, setCalls] = useState<OpsCallTask[] | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(false);
    if (tab === "calls") {
      const r = await fetchOpsCallTasksApi("open");
      if (r.ok) setCalls(r.data);
      else setError(true);
    } else {
      const r = await fetchOpsSubstitutionsApi(tab === "waiting" ? "waiting" : "auto_applied");
      if (r.ok) setSubs(r.data);
      else setError(true);
    }
  }, [tab]);

  useEffect(() => {
    setSubs(null);
    setCalls(null);
    void load();
    const id = window.setInterval(() => void load(), 15000);
    return () => window.clearInterval(id);
  }, [load]);

  async function decide(r: OpsSubstitution, body: { skuId?: string; skip?: boolean }) {
    const note = window.prompt("Add a short note for the audit log (why on the customer's behalf?)");
    if (!note || note.trim().length < 3) return;
    setBusy(r.requestId);
    const res = await staffDecideSubstitutionApi(r.requestId, { ...body, note: note.trim() });
    setBusy(null);
    if (!res.ok) {
      toast("We couldn't save that decision. It may have already been decided.");
    } else toast("Decision saved");
    void load();
  }

  async function markCalled(t: OpsCallTask) {
    setBusy(t.id);
    const res = await patchOpsCallTaskApi(t.id, { status: "done", note: "Customer called" });
    setBusy(null);
    if (!res.ok) toast("We couldn't update that task.");
    void load();
  }

  const TABS: Array<[Tab, string]> = [
    ["waiting", "Waiting"],
    ["auto", "Auto-applied"],
    ["calls", "Call tasks"],
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <ArrowLeftRight className="h-6 w-6 text-amber-700" />
        <div>
          <h1 className="text-2xl font-black text-gray-900">Substitutions</h1>
          <p className="text-sm text-gray-600">Out-of-stock swaps waiting on customers.</p>
        </div>
      </div>
      <div role="tablist" className="flex gap-2">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`min-h-[44px] rounded-full border px-4 text-sm font-bold ${
              tab === id ? "border-[#087A4A] bg-[#087A4A] text-white" : "border-gray-300 bg-white"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-gray-200 p-4 text-sm">
          We couldn't load this list.{" "}
          <button className="min-h-[44px] font-bold text-[#087A4A] underline" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      {!error && tab !== "calls" && subs === null && (
        <div className="h-24 animate-pulse rounded-xl bg-gray-100" aria-busy="true" />
      )}
      {!error && tab !== "calls" && subs?.length === 0 && (
        <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-600">
          {tab === "waiting"
            ? "Nothing waiting right now. New swaps appear here as pickers send them."
            : "No automatic decisions yet."}
        </p>
      )}
      {!error && tab !== "calls" && subs && subs.length > 0 && (
        <ul className="space-y-3">
          {subs.map((r) => (
            <li key={r.requestId} className="rounded-2xl border border-gray-200 bg-white p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="font-mono">{r.orderCode}</strong> · {r.itemName} × {r.shortQty}
                </span>
                {r.status === "waiting" ? (
                  <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-900">
                    <TimeLeft at={r.expiresAt} /> left
                  </span>
                ) : (
                  <span className="rounded-full bg-gray-100 px-2 py-1 text-xs font-bold">
                    {r.status.replace("_", " ")}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-gray-600">Customer {r.customerPhone}</p>
              {r.resultText && <p className="mt-1 text-xs text-gray-800">{r.resultText}</p>}
              {r.status === "waiting" && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {r.candidates.map((c) => (
                    <button
                      key={c.skuId}
                      disabled={busy === r.requestId}
                      onClick={() => void decide(r, { skuId: c.skuId })}
                      className="min-h-[44px] rounded-lg border border-gray-300 px-3 text-xs font-bold"
                    >
                      Choose {c.productName}
                    </button>
                  ))}
                  <button
                    disabled={busy === r.requestId}
                    onClick={() => void decide(r, { skip: true })}
                    className="min-h-[44px] rounded-lg bg-gray-900 px-3 text-xs font-bold text-white"
                  >
                    Skip &amp; refund
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!error && tab === "calls" && calls === null && (
        <div className="h-24 animate-pulse rounded-xl bg-gray-100" aria-busy="true" />
      )}
      {!error && tab === "calls" && calls?.length === 0 && (
        <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-600">
          No calls to make. "Call me" customers show up here.
        </p>
      )}
      {!error && tab === "calls" && calls && calls.length > 0 && (
        <ul className="space-y-3">
          {calls.map((t) => (
            <li
              key={t.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-gray-200 bg-white p-4 text-sm"
            >
              <span>
                <strong className="font-mono">{t.orderCode}</strong> · {t.customerPhone}
              </span>
              <button
                disabled={busy === t.id}
                onClick={() => void markCalled(t)}
                className="min-h-[44px] rounded-lg bg-[#087A4A] px-3 text-xs font-bold text-white"
              >
                Mark called
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
