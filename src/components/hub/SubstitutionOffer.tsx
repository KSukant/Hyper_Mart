import { useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  fetchSubstitutionRequestApi,
  offerSubstitutionApi,
  pickLineShortApi,
  type ActiveSubstitution,
  type SubstitutionCandidate,
} from "@/lib/api/orderEdits";
import { formatClock, useSecondsLeft } from "@/lib/useCountdown";
import { formatINR } from "@/lib/format";

const rs = (paise: number) => formatINR(Math.round(paise / 100));

function StatusChip({ requestId }: { requestId: string }) {
  const [req, setReq] = useState<ActiveSubstitution | null>(null);
  const left = useSecondsLeft(req?.status === "waiting" ? req.expiresAt : null);
  useEffect(() => {
    let live = true;
    const load = () =>
      void fetchSubstitutionRequestApi(requestId).then((r) => {
        if (live && r.ok) setReq(r.data);
      });
    load();
    const id = window.setInterval(load, 8000);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [requestId]);
  if (!req) return <span className="text-xs text-gray-500">Checking…</span>;
  if (req.status === "waiting")
    return (
      <span
        aria-live="polite"
        className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-900"
      >
        Waiting · {formatClock(left ?? 0)}
      </span>
    );
  return (
    <span
      aria-live="polite"
      className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-900"
    >
      {req.resultText ?? "Decided"}
    </span>
  );
}

/** Picker: mark a line short, review the swap candidates, ask the customer. Never blocks other lines. */
export function SubstitutionOffer({
  lineRef,
  lineName,
  maxQty,
}: {
  lineRef: string;
  lineName: string;
  maxQty: number;
}) {
  const [step, setStep] = useState<"idle" | "qty" | "pick">("idle");
  const [qty, setQty] = useState(1);
  const [cands, setCands] = useState<SubstitutionCandidate[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);

  async function findSwaps() {
    setBusy(true);
    setError(null);
    const res = await pickLineShortApi(lineRef, qty);
    setBusy(false);
    if (!res.ok) {
      setError("We couldn't find swaps. Please try again.");
      return;
    }
    setCands(res.data.candidates);
    setStep("pick");
  }

  async function ask() {
    setBusy(true);
    setError(null);
    const res = await offerSubstitutionApi(
      lineRef,
      qty,
      cands.map((c) => c.skuId)
    );
    setBusy(false);
    if (!res.ok) {
      setError("We couldn't send this to the customer. Please try again.");
      return;
    }
    setRequestId(res.data.requestId);
    setStep("idle");
  }

  if (requestId) return <StatusChip requestId={requestId} />;

  return (
    <div className="space-y-2">
      {step === "idle" && (
        <button
          type="button"
          onClick={() => setStep("qty")}
          className="min-h-[44px] rounded-lg border border-gray-300 bg-white px-3 text-xs font-bold text-gray-800"
        >
          Short · offer a swap
        </button>
      )}
      {step === "qty" && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs">
          <p className="font-bold">How many are missing? ({lineName})</p>
          <div className="mt-2 flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={maxQty}
              value={qty}
              aria-label="Missing quantity"
              onChange={(e) => setQty(Math.max(1, Math.min(maxQty, Number(e.target.value) || 1)))}
              className="h-11 w-20 rounded border border-gray-300 px-2"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void findSwaps()}
              className="min-h-[44px] rounded-lg bg-[#087A4A] px-3 font-bold text-white disabled:opacity-50"
            >
              {busy ? "Finding…" : "Find swaps"}
            </button>
            <button type="button" onClick={() => setStep("idle")} className="min-h-[44px] px-2">
              Cancel
            </button>
          </div>
        </div>
      )}
      {step === "pick" && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs">
          {cands.length === 0 ? (
            <p className="font-bold">
              No suitable swap found. We'll follow the customer's choice (default: remove &amp; refund).
            </p>
          ) : (
            <ul className="space-y-1">
              {cands.map((c) => (
                <li key={c.skuId} className="flex items-center justify-between gap-2 rounded bg-white p-2">
                  <span className="min-w-0">
                    <strong className="block truncate">{c.productName}</strong>
                    <span className="text-gray-600">
                      {c.unit} · {rs(c.pricePaise)} · {c.matchReason}
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${c.productName}`}
                    onClick={() => setCands((list) => list.filter((x) => x.skuId !== c.skuId))}
                    className="flex h-11 w-11 shrink-0 items-center justify-center"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void ask()}
            className="mt-2 min-h-[44px] w-full rounded-lg bg-[#087A4A] font-bold text-white disabled:opacity-50"
          >
            {busy ? "Sending…" : cands.length === 0 ? "Continue" : "Ask customer"}
          </button>
        </div>
      )}
      {error && <p className="text-xs font-bold text-rose-700">{error}</p>}
    </div>
  );
}
