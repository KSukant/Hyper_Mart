import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { toast } from "@/components/ui/primitives";
import {
  decideSubstitutionApi,
  verifySubstitutionPaymentApi,
  type ActiveSubstitution,
  type SubstitutionCandidate,
} from "@/lib/api/orderEdits";
import { newIdempotencyKey } from "@/lib/api/http";
import { openAdjustmentPayment } from "@/lib/payAdjustment";
import { formatClock, useSecondsLeft } from "@/lib/useCountdown";
import { formatINR } from "@/lib/format";

const rs = (paise: number) => formatINR(Math.round(paise / 100));
const RING = 2 * Math.PI * 20;

function diffChip(c: SubstitutionCandidate): { text: string; cls: string } {
  if (c.diffPaise === 0) return { text: "same price", cls: "bg-stone-100 text-stone-700" };
  if (c.diffPaise > 0)
    return { text: `+${rs(c.diffPaise)}`, cls: "bg-amber-100 text-amber-800" };
  return { text: `−${rs(-c.diffPaise)}`, cls: "bg-green-100 text-green-800" };
}

interface Props {
  request: ActiveSubstitution;
  onDone: () => void;
}

/** The live "pick a swap" card: 3 options, countdown ring, skip & refund. */
export function SubstitutionCard({ request, onDone }: Props) {
  const secondsLeft = useSecondsLeft(request.expiresAt) ?? 0;
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const total = 600;
  const frac = Math.min(1, secondsLeft / total);

  useEffect(() => {
    if (secondsLeft === 0 && !result) {
      const t = window.setTimeout(onDone, 2500);
      return () => window.clearTimeout(t);
    }
  }, [secondsLeft, result, onDone]);

  async function decide(body: { skuId?: string; skip?: boolean }, key: string) {
    setBusy(key);
    setError(null);
    const res = await decideSubstitutionApi(request.requestId, body, newIdempotencyKey());
    if (!res.ok) {
      setBusy(null);
      if (res.error.code === "SUBSTITUTION_EXPIRED") {
        const d = res.error.details as { resultText?: string } | undefined;
        setResult(d?.resultText ?? "Time's up. We followed your earlier choice.");
        return;
      }
      setError("We couldn't save your choice. Please try again.");
      return;
    }
    let data = res.data;
    if (data.needsPayment && data.payment) {
      const outcome = await openAdjustmentPayment(data.payment, `Swap for ${request.itemName ?? "item"}`);
      if (outcome.kind !== "paid") {
        setBusy(null);
        setError(
          outcome.kind === "error"
            ? outcome.message
            : "Payment wasn't completed. Choose again or skip & refund."
        );
        return;
      }
      const ver = await verifySubstitutionPaymentApi(request.requestId, outcome.payload);
      if (!ver.ok) {
        setBusy(null);
        setError("We couldn't confirm your payment yet. We'll update you shortly.");
        return;
      }
      data = ver.data;
    }
    setBusy(null);
    setResult(data.resultText ?? "Done ✓");
    toast("Thanks! Swap updated");
    window.setTimeout(onDone, 3000);
  }

  return (
    <section
      className="rounded-3xl border border-amber-200 bg-amber-50 p-4 shadow-sm"
      aria-label="Pick a swap"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-extrabold text-ink">
            {request.itemName ?? "An item"} is out of stock today. Pick a swap:
          </p>
          {request.orderCode && <p className="text-xs text-muted">Order {request.orderCode}</p>}
        </div>
        {!result && (
          <div className="relative h-14 w-14 shrink-0" role="timer" aria-label="Time left to choose">
            <svg viewBox="0 0 48 48" className="h-14 w-14 -rotate-90">
              <circle cx="24" cy="24" r="20" fill="none" stroke="#e7e5e4" strokeWidth="4" />
              <circle
                cx="24"
                cy="24"
                r="20"
                fill="none"
                stroke="#085A2E"
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray={RING}
                strokeDashoffset={RING * (1 - frac)}
                className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-1000"
              />
            </svg>
            <span
              aria-live="polite"
              className="absolute inset-0 flex items-center justify-center text-xs font-extrabold text-ink"
            >
              {formatClock(secondsLeft)}
            </span>
          </div>
        )}
      </div>

      {result ? (
        <p className="mt-3 flex items-center gap-2 rounded-xl bg-white p-3 text-sm font-bold text-[#085A2E]">
          <Check className="h-4 w-4" /> {result}
        </p>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {request.candidates.map((c) => {
              const chip = diffChip(c);
              return (
                <button
                  key={c.skuId}
                  type="button"
                  disabled={busy !== null || secondsLeft === 0}
                  onClick={() => void decide({ skuId: c.skuId }, c.skuId)}
                  className="flex min-h-[44px] flex-col items-start gap-1 rounded-2xl border border-stone-200 bg-white p-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#085A2E] disabled:opacity-50"
                >
                  {c.image && (
                    <img src={c.image} alt="" className="h-14 w-14 rounded-lg object-cover" />
                  )}
                  <span className="text-sm font-bold text-ink">{c.productName}</span>
                  <span className="text-xs text-muted">{c.unit}</span>
                  <span className="flex items-center gap-2 text-sm font-bold">
                    {rs(c.pricePaise)}
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${chip.cls}`}>
                      {chip.text}
                    </span>
                  </span>
                  {busy === c.skuId && <Loader2 className="h-4 w-4 animate-spin" />}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            disabled={busy !== null || secondsLeft === 0}
            onClick={() => void decide({ skip: true }, "skip")}
            className="mt-3 min-h-[44px] w-full rounded-full border border-stone-300 bg-white text-sm font-bold text-ink disabled:opacity-50"
          >
            {busy === "skip" ? "Saving…" : "Skip & refund"}
          </button>
          {error && <p className="mt-2 text-xs font-semibold text-red-700">{error}</p>}
        </>
      )}
    </section>
  );
}
