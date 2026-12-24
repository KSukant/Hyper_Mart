import { useCallback, useEffect, useState } from "react";
import { Loader2, Minus, Plus, X } from "lucide-react";
import { toast } from "@/components/ui/primitives";
import {
  addItemsApi,
  fetchEligibleOrdersApi,
  previewAddItemsApi,
  verifyEditPaymentApi,
  type EditPreview,
  type EligibleOrder,
} from "@/lib/api/orderEdits";
import { newIdempotencyKey } from "@/lib/api/http";
import { openAdjustmentPayment } from "@/lib/payAdjustment";
import { formatCountdown, useSecondsLeft } from "@/lib/useCountdown";
import { formatINR } from "@/lib/format";
import { useAuth } from "@/store";

const rs = (paise: number) => formatINR(Math.round(paise / 100));
const cache = new Map<string, { at: number; data: EligibleOrder[] }>();

export function invalidateEligibleOrders(): void {
  cache.clear();
}

const inflight = new Map<string, Promise<EligibleOrder[]>>();

/** Cards share one un-filtered lookup; the product page also checks vehicle/heat rules. */
function useEligibleOrders(skuCode: string, filtered: boolean): EligibleOrder[] {
  const key = filtered ? skuCode : "*";
  const customerId = useAuth((s) => s.customerId);
  const [orders, setOrders] = useState<EligibleOrder[]>([]);
  useEffect(() => {
    if (!customerId) {
      setOrders([]);
      return;
    }
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 30_000) {
      setOrders(hit.data);
      return;
    }
    let live = true;
    let p = inflight.get(key);
    if (!p) {
      p = fetchEligibleOrdersApi(filtered ? skuCode : undefined).then((r) => {
        const data = r.ok ? r.data : [];
        cache.set(key, { at: Date.now(), data });
        inflight.delete(key);
        return data;
      });
      inflight.set(key, p);
    }
    void p.then((data) => {
      if (live) setOrders(data);
    });
    return () => {
      live = false;
    };
  }, [customerId, skuCode, key, filtered]);
  return orders;
}

function Sheet({
  skuCode,
  name,
  orders,
  onClose,
}: {
  skuCode: string;
  name: string;
  orders: EligibleOrder[];
  onClose: () => void;
}) {
  const [orderCode, setOrderCode] = useState(orders[0]?.orderCode ?? "");
  const [qty, setQty] = useState(1);
  const [preview, setPreview] = useState<EditPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [separate, setSeparate] = useState(false);
  const [saving, setSaving] = useState(false);
  const chosen = orders.find((o) => o.orderCode === orderCode);

  const load = useCallback(async () => {
    if (!orderCode) return;
    setLoading(true);
    setError(null);
    setSeparate(false);
    const res = await previewAddItemsApi(orderCode, [{ skuId: skuCode, qty }]);
    setLoading(false);
    if (res.ok) setPreview(res.data);
    else {
      setPreview(null);
      if (res.error.code === "NEEDS_SEPARATE_DELIVERY") setSeparate(true);
      else if (res.error.code === "ADD_WINDOW_CLOSED")
        setError("This order can't take new items now. Add it to a new order instead.");
      else if (res.error.code === "OUT_OF_STOCK") setError(`Sorry, ${name} just went out of stock.`);
      else setError("We couldn't check the price. Please try again.");
    }
  }, [orderCode, skuCode, qty, name]);

  useEffect(() => {
    void load();
  }, [load]);

  const secondsLeft = useSecondsLeft(chosen?.addUntil ?? null);
  const delta = preview?.deltaPaise ?? 0;

  async function confirm() {
    if (!preview || saving) return;
    setSaving(true);
    const res = await addItemsApi(
      orderCode,
      [{ skuId: skuCode, qty }],
      preview.quoteVersion,
      newIdempotencyKey()
    );
    if (!res.ok) {
      setSaving(false);
      if (res.error.code === "QUOTE_CHANGED") {
        const d = res.error.details as { preview?: EditPreview } | undefined;
        if (d?.preview) setPreview(d.preview);
        setError("Prices changed a moment ago. Please review the new total.");
      } else setError(res.error.message || "We couldn't add it. Please try again.");
      return;
    }
    let result = res.data;
    if (result.status === "pending_payment" && result.payment) {
      const outcome = await openAdjustmentPayment(result.payment, `Add to ${orderCode}`);
      if (outcome.kind !== "paid") {
        setSaving(false);
        setError(
          outcome.kind === "error" ? outcome.message : "Payment wasn't completed. Please try again."
        );
        return;
      }
      const ver = await verifyEditPaymentApi(orderCode, outcome.payload);
      if (!ver.ok) {
        setSaving(false);
        setError("We couldn't confirm your payment yet. We'll update your order shortly.");
        return;
      }
      result = ver.data;
    }
    setSaving(false);
    invalidateEligibleOrders();
    toast(`Added to your ${chosen?.slotLabel ?? "next"} delivery ✓`);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Add to your delivery"
    >
      <div className="w-full max-w-md space-y-3 rounded-t-3xl bg-white p-5 shadow-xl sm:rounded-3xl">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold text-ink">Add to your delivery</h3>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full"
          >
            <X className="h-5 w-5 text-muted" />
          </button>
        </div>
        {orders.length > 1 && (
          <div role="radiogroup" aria-label="Choose an order" className="space-y-2">
            {orders.map((o) => (
              <label
                key={o.orderCode}
                className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border p-3 text-xs ${
                  orderCode === o.orderCode ? "border-[#085A2E] bg-[#F0F8EC]" : "border-stone-200"
                }`}
              >
                <input
                  type="radio"
                  name="add-order"
                  checked={orderCode === o.orderCode}
                  onChange={() => setOrderCode(o.orderCode)}
                />
                <span>
                  <strong>{o.slotLabel}</strong> · {o.orderCode}
                </span>
              </label>
            ))}
          </div>
        )}
        <p className="text-sm font-bold text-ink">{name}</p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Decrease quantity"
            disabled={qty <= 1}
            onClick={() => setQty((q) => q - 1)}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-stone-200 disabled:opacity-40"
          >
            <Minus className="h-4 w-4" />
          </button>
          <span className="min-w-[2rem] text-center font-bold" aria-live="polite">
            {qty}
          </span>
          <button
            type="button"
            aria-label="Increase quantity"
            onClick={() => setQty((q) => q + 1)}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-stone-200"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
        {loading && <div className="h-10 animate-pulse rounded-xl bg-stone-100" aria-busy="true" />}
        {!loading && preview && (
          <div className="space-y-1 text-sm" aria-live="polite">
            <p className="font-semibold text-green-800">No extra delivery fee</p>
            <p className="text-ink">
              {chosen?.paymentMode === "cod"
                ? `Added to cash due: ${rs(delta)}`
                : delta > 0
                  ? `Pay ${rs(delta)} now`
                  : "Nothing more to pay"}
            </p>
            {chosen?.addUntil && secondsLeft !== null && secondsLeft > 0 && (
              <p className="text-xs text-muted">
                You can add items {formatCountdown(chosen.addUntil, secondsLeft)}
              </p>
            )}
          </div>
        )}
        {separate && (
          <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900">
            This item needs a separate delivery. Add it to your cart instead.
          </p>
        )}
        {error && <p className="rounded-xl bg-amber-50 p-3 text-xs font-semibold text-amber-900">{error}</p>}
        {error && (
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] text-xs font-bold text-[#085A2E] underline"
          >
            Try again
          </button>
        )}
        <button
          type="button"
          disabled={!preview || saving || loading}
          onClick={() => void confirm()}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#085A2E] text-sm font-bold text-white disabled:opacity-40"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {delta > 0 && chosen?.paymentMode !== "cod" ? `Add & pay ${rs(delta)}` : "Add to delivery"}
        </button>
      </div>
    </div>
  );
}

export function AddToDeliveryButton({
  skuCode,
  name,
  variant,
}: {
  skuCode: string;
  name: string;
  variant: "pdp" | "card";
}) {
  const orders = useEligibleOrders(skuCode, variant === "pdp");
  const [open, setOpen] = useState(false);
  if (orders.length === 0) return null;
  const first = orders[0];
  const left = first.addUntil ? Math.max(0, Math.ceil((new Date(first.addUntil).getTime() - Date.now()) / 60000)) : 0;
  const hint = left >= 60 ? `${Math.floor(left / 60)}h ${left % 60}m` : `${left}m`;
  return (
    <>
      {variant === "pdp" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-stone-300 bg-white px-4 py-3 text-sm font-bold text-ink"
        >
          <span>Add to {first.slotLabel.toLowerCase().startsWith("tomorrow") ? "tomorrow's" : "your"} delivery · {first.slotLabel.replace(/^(Today|Tomorrow)\s*/i, "")}</span>
          <span className="text-xs font-semibold text-muted">for {hint} more</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="min-h-[44px] text-xs font-bold text-[#085A2E] underline"
        >
          + Add to delivery
        </button>
      )}
      {open && <Sheet skuCode={skuCode} name={name} orders={orders} onClose={() => setOpen(false)} />}
    </>
  );
}
