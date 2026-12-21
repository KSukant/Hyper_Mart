import { useEffect, useState } from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  RefreshCw,
  ShieldCheck,
  WifiOff,
  XCircle,
} from "lucide-react";
import { btn } from "@/components/ui/primitives";
import { formatINR } from "@/lib/format";
import { getCheckoutSessionStatusApi } from "@/lib/api/checkoutV2";
import { connectCustomerSse } from "@/lib/api/notifications";

export type PaymentOverlayState =
  | { kind: "idle" }
  | { kind: "processing"; sessionCode: string; orderCode: string | null }
  | {
      kind: "failed";
      message: string;
      moneyDeductedHint?: boolean;
      codAllowed?: boolean;
      holdExpiresAt?: string | null;
    }
  | { kind: "pending_long"; orderCode: string }
  | { kind: "price_changed"; newTotalPaise: number; changes: string[] }
  | { kind: "expired" };

export function useNetworkOffline(): boolean {
  const [offline, setOffline] = useState(
    typeof navigator !== "undefined" ? !navigator.onLine : false
  );
  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return offline;
}

export function OfflineBanner() {
  const offline = useNetworkOffline();
  if (!offline) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-900"
    >
      <WifiOff className="h-4 w-4 shrink-0" />
      <span>You&apos;re offline – we&apos;ll continue when you&apos;re back.</span>
    </div>
  );
}

export function PaymentStateOverlay({
  state,
  onConfirmed,
  onRetrySame,
  onTryAnother,
  onSwitchCod,
  onConfirmNewPrice,
  onReviewPrice,
  onRehold,
  onPendingTooLong,
}: {
  state: PaymentOverlayState;
  onConfirmed: (orderCode: string) => void;
  onRetrySame: () => void;
  onTryAnother: () => void;
  onSwitchCod?: () => void;
  onConfirmNewPrice: () => void;
  onReviewPrice: () => void;
  onRehold: () => void;
  onPendingTooLong: (orderCode: string) => void;
}) {
  const [stepIdx, setStepIdx] = useState(0);

  // Back/unload guard + SSE + status polling during processing
  useEffect(() => {
    if (state.kind !== "processing") return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "Your payment is being confirmed – leaving won't cancel it.";
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    const stepTimer = window.setInterval(() => {
      setStepIdx((prev) => (prev < 2 ? prev + 1 : prev));
    }, 1800);

    let alive = true;
    const startedAt = Date.now();
    const disconnectSse = connectCustomerSse((eventName, raw) => {
      if (!alive) return;
      const ev = (raw ?? {}) as { orderCode?: string; extra?: { sessionCode?: string; status?: string } };
      if (
        eventName === "checkout.status" &&
        ev.extra?.sessionCode === state.sessionCode &&
        ev.extra?.status === "paid" &&
        ev.orderCode
      ) {
        onConfirmed(String(ev.orderCode));
      }
    });

    let delay = 2000;
    let pollTimer: number | undefined;
    const poll = async () => {
      if (!alive) return;
      if (Date.now() - startedAt > 120_000) {
        onPendingTooLong(state.orderCode ?? "");
        return;
      }
      const res = await getCheckoutSessionStatusApi(state.sessionCode);
      if (!alive) return;
      if (res.ok) {
        if (
          (res.data.status === "paid" || res.data.status === "converted") &&
          res.data.orderCode
        ) {
          onConfirmed(res.data.orderCode);
          return;
        }
        if (res.data.status === "failed") {
          onTryAnother();
          return;
        }
      }
      delay = Math.min(8000, Math.round(delay * 1.4));
      pollTimer = window.setTimeout(poll, delay);
    };
    pollTimer = window.setTimeout(poll, 2000);

    return () => {
      alive = false;
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.clearInterval(stepTimer);
      if (pollTimer) window.clearTimeout(pollTimer);
      disconnectSse();
    };
  }, [state, onConfirmed, onPendingTooLong, onTryAnother]);

  if (state.kind === "idle") return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-live="polite"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
        {state.kind === "processing" && (
          <div className="space-y-5 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
              <Loader2 className="h-7 w-7 animate-spin motion-reduce:animate-none" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-ink">Confirming your payment…</h2>
              <p className="mt-1 text-sm text-muted">
                Please stay on this screen for a moment. Your payment is safe.
              </p>
            </div>
            <ol className="space-y-2.5 rounded-2xl bg-stone-50 p-4 text-left text-sm">
              {["Payment received", "Order created", "Slot booked"].map((label, idx) => {
                const done = idx < stepIdx;
                const active = idx === stepIdx;
                return (
                  <li key={label} className="flex items-center gap-3">
                    {done ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    ) : active ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-700 motion-reduce:animate-none" />
                    ) : (
                      <Clock className="h-4 w-4 shrink-0 text-stone-400" />
                    )}
                    <span className={done || active ? "font-semibold text-ink" : "text-muted"}>
                      {label}
                    </span>
                  </li>
                );
              })}
            </ol>
            <p className="flex items-center justify-center gap-1.5 text-xs text-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
              Leaving won&apos;t cancel an already-authorised payment
            </p>
          </div>
        )}

        {state.kind === "failed" && (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <XCircle className="mt-0.5 h-6 w-6 shrink-0 text-rose-600" />
              <div>
                <h2 className="text-lg font-bold text-ink">Payment didn&apos;t go through</h2>
                <p className="mt-1 text-sm text-muted">
                  {state.moneyDeductedHint
                    ? "If money was deducted, it will be auto-refunded in 5–7 days."
                    : "No money was taken."}
                </p>
                {state.message && (
                  <p className="mt-1 text-xs text-rose-700">
                    {/order not found|online payment not found|^not found$/i.test(state.message.trim())
                      ? "We couldn't confirm this payment attempt. Please retry or choose another payment method."
                      : state.message}
                  </p>
                )}
              </div>
            </div>
            <div className="space-y-2.5 pt-2">
              <button
                type="button"
                onClick={onRetrySame}
                className={`${btn("primary", "md", "w-full justify-center")} min-h-[44px]`}
              >
                <RefreshCw className="h-4 w-4" /> Retry same method
              </button>
              <button
                type="button"
                onClick={onTryAnother}
                className={`${btn("secondary", "md", "w-full justify-center")} min-h-[44px]`}
              >
                <CreditCard className="h-4 w-4" /> Try another method
              </button>
              {state.codAllowed && onSwitchCod && (
                <button
                  type="button"
                  onClick={onSwitchCod}
                  className={`${btn("ghost", "md", "w-full justify-center")} min-h-[44px]`}
                >
                  Switch to Cash on delivery
                </button>
              )}
            </div>
          </div>
        )}

        {state.kind === "pending_long" && (
          <div className="space-y-4 text-center">
            <Clock className="mx-auto h-10 w-10 text-amber-600" />
            <h2 className="text-lg font-bold text-ink">
              Your bank is taking longer than usual
            </h2>
            <p className="text-sm text-muted">
              We&apos;ll confirm automatically – you&apos;ll get a notification. You can safely
              close this page.
            </p>
            <Link
              to={state.orderCode ? `/orders/${state.orderCode}` : "/orders"}
              className={`${btn("primary", "md", "w-full justify-center")} min-h-[44px]`}
            >
              View order status{state.orderCode ? ` (${state.orderCode})` : ""}
            </Link>
          </div>
        )}

        {state.kind === "price_changed" && (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-600" />
              <div>
                <h2 className="text-lg font-bold text-ink">
                  Price updated · New total {formatINR(Math.round(state.newTotalPaise / 100))}
                </h2>
                <ul className="mt-2 space-y-1 text-sm text-muted">
                  {state.changes.map((c) => (
                    <li key={c}>• {c}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="flex flex-col gap-2 pt-2 sm:flex-row">
              <button
                type="button"
                onClick={onConfirmNewPrice}
                className={`${btn("primary", "md", "flex-1 justify-center")} min-h-[44px]`}
              >
                Confirm &amp; pay {formatINR(Math.round(state.newTotalPaise / 100))}
              </button>
              <button
                type="button"
                onClick={onReviewPrice}
                className={`${btn("secondary", "md", "justify-center")} min-h-[44px]`}
              >
                Review
              </button>
            </div>
          </div>
        )}

        {state.kind === "expired" && (
          <div className="space-y-4 text-center">
            <Clock className="mx-auto h-10 w-10 text-amber-600" />
            <h2 className="text-lg font-bold text-ink">Your items were released</h2>
            <p className="text-sm text-muted">
              The 15-minute hold ended. Tap below to hold them again if still in stock.
            </p>
            <button
              type="button"
              onClick={onRehold}
              className={`${btn("primary", "md", "w-full justify-center")} min-h-[44px]`}
            >
              Hold items again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
