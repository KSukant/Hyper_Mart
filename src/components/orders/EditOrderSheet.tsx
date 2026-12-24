import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Minus, Plus, X } from "lucide-react";
import { toast } from "@/components/ui/primitives";
import { apiRequest, newIdempotencyKey } from "@/lib/api/http";
import {
  applyEditApi,
  previewEditApi,
  verifyEditPaymentApi,
  type EditChange,
  type EditPreview,
} from "@/lib/api/orderEdits";
import { openAdjustmentPayment } from "@/lib/payAdjustment";
import { formatCountdown, useSecondsLeft } from "@/lib/useCountdown";
import { formatINR } from "@/lib/format";

interface RawVariant {
  skuCode: string;
  label: string;
  inStock: boolean;
}
interface RawItem {
  lineCode: string;
  skuCode: string;
  name: string;
  qtyOrdered: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  soldByWeight: boolean;
  estimatedWeightGrams: number | null;
  itemStatus: string;
  variants?: RawVariant[];
}
interface RawOrder {
  items: RawItem[];
  pricing: { finalPayablePaise: number };
  actions?: { edit?: { allowed: boolean; reason?: string; until?: string | null } };
}

interface Draft {
  qty: number; // units, or grams for weighted lines
  sku: string;
  removed: boolean;
}

interface Props {
  orderId: string;
  open: boolean;
  onClose: () => void;
  onUpdated?: () => void;
  onHelp?: () => void;
}

const WEIGHT_STEP = 250;
const rs = (paise: number) => formatINR(Math.round(paise / 100));

export function EditOrderSheet({ orderId, open, onClose, onUpdated, onHelp }: Props) {
  const [order, setOrder] = useState<RawOrder | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [preview, setPreview] = useState<EditPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [closedState, setClosedState] = useState(false);
  const [saving, setSaving] = useState(false);
  const idemRef = useRef<string>(newIdempotencyKey());

  const until = order?.actions?.edit?.until ?? null;
  const secondsLeft = useSecondsLeft(until);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    const res = await apiRequest<RawOrder>("GET", `/orders/${encodeURIComponent(orderId)}`);
    setLoading(false);
    if (!res.ok) {
      setLoadError(true);
      return;
    }
    setOrder(res.data);
    const items = res.data.items.filter((i) => i.itemStatus !== "cancelled");
    setDrafts(
      Object.fromEntries(
        items.map((i) => [
          i.lineCode,
          {
            qty: i.soldByWeight ? (i.estimatedWeightGrams ?? 1000) : i.qtyOrdered,
            sku: i.skuCode,
            removed: false,
          },
        ])
      )
    );
    setPreview(null);
    setNote(null);
    setClosedState(!(res.data.actions?.edit?.allowed ?? false));
  }, [orderId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const items = useMemo(
    () => (order?.items ?? []).filter((i) => i.itemStatus !== "cancelled"),
    [order]
  );

  const changes: EditChange[] = useMemo(() => {
    const out: EditChange[] = [];
    for (const it of items) {
      const d = drafts[it.lineCode];
      if (!d) continue;
      if (d.removed) {
        out.push({ kind: "remove", lineId: it.lineCode });
        continue;
      }
      const baseQty = it.soldByWeight ? (it.estimatedWeightGrams ?? 1000) : it.qtyOrdered;
      if (d.sku !== it.skuCode) out.push({ kind: "variant", lineId: it.lineCode, skuId: d.sku });
      else if (d.qty !== baseQty)
        out.push(
          it.soldByWeight
            ? { kind: "qty", lineId: it.lineCode, weightGrams: d.qty }
            : { kind: "qty", lineId: it.lineCode, qty: d.qty }
        );
    }
    return out;
  }, [items, drafts]);

  const changesKey = JSON.stringify(changes);
  useEffect(() => {
    if (!open || !order || changes.length === 0 || closedState) {
      setPreview(null);
      return;
    }
    setPreviewing(true);
    const t = window.setTimeout(async () => {
      const res = await previewEditApi(orderId, changes);
      setPreviewing(false);
      idemRef.current = newIdempotencyKey();
      if (res.ok) {
        setPreview(res.data);
        setNote(null);
      } else if (res.error.code === "EDIT_WINDOW_CLOSED") {
        setClosedState(true);
      } else if (res.error.code === "OUT_OF_STOCK") {
        setNote(res.error.message);
      } else {
        setNote("We couldn't update the total. Please try again.");
      }
    }, 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changesKey, open, order, closedState]);

  useEffect(() => {
    if (open && secondsLeft === 0 && until) setClosedState(true);
  }, [open, secondsLeft, until]);

  function setDraft(line: string, patch: Partial<Draft>) {
    setDrafts((prev) => ({ ...prev, [line]: { ...prev[line], ...patch } }));
  }

  const delta = preview?.deltaPaise ?? 0;
  const allRemoved = preview?.allRemoved ?? false;
  const buttonLabel = allRemoved
    ? "Cancel order"
    : delta > 0
      ? `Save & pay ${rs(delta)}`
      : delta < 0
        ? `Save · refund ${rs(-delta)}`
        : "Save changes";

  async function save() {
    if (!preview || saving) return;
    setSaving(true);
    const res = await applyEditApi(orderId, changes, preview.quoteVersion, idemRef.current);
    if (!res.ok) {
      setSaving(false);
      if (res.error.code === "QUOTE_CHANGED") {
        const d = res.error.details as { preview?: EditPreview } | undefined;
        if (d?.preview) setPreview(d.preview);
        idemRef.current = newIdempotencyKey();
        setNote("Prices changed a moment ago. Please review the new total.");
      } else if (res.error.code === "EDIT_WINDOW_CLOSED") {
        setClosedState(true);
      } else if (res.error.code === "EDIT_PENDING_PAYMENT") {
        setNote("Finish paying for your last change first.");
      } else {
        setNote(res.error.message || "We couldn't save your changes. Please try again.");
      }
      return;
    }
    let result = res.data;
    if (result.status === "pending_payment" && result.payment) {
      const outcome = await openAdjustmentPayment(result.payment, `Order ${orderId} change`);
      if (outcome.kind !== "paid") {
        setSaving(false);
        setNote(
          outcome.kind === "error"
            ? outcome.message
            : "Payment wasn't completed. Pay within a few minutes to keep your change."
        );
        return;
      }
      const ver = await verifyEditPaymentApi(orderId, outcome.payload);
      if (!ver.ok) {
        setSaving(false);
        setNote("We couldn't confirm your payment yet. We'll update your order shortly.");
        return;
      }
      result = ver.data;
    }
    setSaving(false);
    toast(result.status === "applied" ? "Order updated ✓" : "Change not saved");
    onUpdated?.();
    onClose();
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-stretch sm:justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Edit your order"
    >
      <div className="flex max-h-[92vh] w-full flex-col rounded-t-3xl bg-white shadow-xl sm:max-h-none sm:max-w-md sm:rounded-none">
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4">
          <h3 className="text-base font-extrabold text-ink">
            Edit your order
            {!closedState && until && (
              <span aria-live="polite" className="ml-2 text-sm font-semibold text-[#085A2E]">
                · {formatCountdown(until, secondsLeft)}
                {secondsLeft !== null && secondsLeft < 600 ? " left" : ""}
              </span>
            )}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#085A2E]"
          >
            <X className="h-5 w-5 text-muted" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {loading && (
            <div className="space-y-3" aria-busy="true">
              {[0, 1].map((n) => (
                <div key={n} className="h-24 animate-pulse rounded-2xl bg-stone-100" />
              ))}
            </div>
          )}
          {loadError && (
            <div className="rounded-2xl border border-stone-200 p-4 text-center text-sm">
              <p className="text-ink">We couldn't load your order.</p>
              <button
                type="button"
                onClick={() => void load()}
                className="mt-2 min-h-[44px] rounded-full bg-[#085A2E] px-5 text-sm font-bold text-white"
              >
                Try again
              </button>
            </div>
          )}
          {!loading && !loadError && closedState && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p className="font-bold">
                Changes are allowed for 5 minutes after ordering. Need help? We're here.
              </p>
              {onHelp && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onHelp();
                  }}
                  className="mt-2 min-h-[44px] font-bold text-[#085A2E] underline"
                >
                  Need help
                </button>
              )}
            </div>
          )}
          {!loading &&
            !loadError &&
            !closedState &&
            items.map((it) => {
              const d = drafts[it.lineCode];
              if (!d) return null;
              const step = it.soldByWeight ? WEIGHT_STEP : 1;
              return (
                <div
                  key={it.lineCode}
                  className={`rounded-2xl border p-3 ${d.removed ? "border-stone-100 bg-stone-50 opacity-60" : "border-stone-200"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-ink">{it.name}</p>
                      <p className="text-xs text-muted">{rs(it.unitPricePaise)} each</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDraft(it.lineCode, { removed: !d.removed })}
                      className="min-h-[44px] px-2 text-xs font-bold text-red-700 underline"
                    >
                      {d.removed ? "Undo" : "Remove"}
                    </button>
                  </div>
                  {!d.removed && (it.variants?.length ?? 0) > 1 && (
                    <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Choose variant">
                      {it.variants!.map((v) => (
                        <button
                          key={v.skuCode}
                          type="button"
                          disabled={!v.inStock && v.skuCode !== it.skuCode}
                          aria-pressed={d.sku === v.skuCode}
                          onClick={() => setDraft(it.lineCode, { sku: v.skuCode })}
                          className={`min-h-[44px] rounded-full border px-3 text-xs font-bold disabled:opacity-40 ${
                            d.sku === v.skuCode
                              ? "border-[#085A2E] bg-[#F0F8EC] text-[#085A2E]"
                              : "border-stone-200 text-ink"
                          }`}
                        >
                          {v.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {!d.removed && (
                    <div className="mt-2 flex items-center gap-3">
                      <button
                        type="button"
                        aria-label={`Decrease ${it.name}`}
                        disabled={d.qty <= step}
                        onClick={() => setDraft(it.lineCode, { qty: d.qty - step })}
                        className="flex h-11 w-11 items-center justify-center rounded-full border border-stone-200 disabled:opacity-40"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="min-w-[3.5rem] text-center text-sm font-bold" aria-live="polite">
                        {it.soldByWeight ? `${d.qty} g` : d.qty}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase ${it.name}`}
                        onClick={() => setDraft(it.lineCode, { qty: d.qty + step })}
                        className="flex h-11 w-11 items-center justify-center rounded-full border border-stone-200"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
        </div>

        {!loading && !loadError && !closedState && order && (
          <div className="space-y-2 border-t border-stone-100 px-5 py-4" aria-live="polite">
            {previewing && <div className="h-10 animate-pulse rounded-xl bg-stone-100" />}
            {!previewing && preview && (
              <>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-muted">Order total</span>
                  <span>
                    <span className="mr-2 text-muted line-through">
                      {rs(order.pricing.finalPayablePaise)}
                    </span>
                    <strong className="text-ink">{rs(preview.newQuote.totalPaise)}</strong>
                  </span>
                </div>
                {delta !== 0 && (
                  <p className={`text-sm font-bold ${delta > 0 ? "text-amber-700" : "text-green-700"}`}>
                    {delta > 0
                      ? `You pay ${rs(delta)} more`
                      : `${rs(-delta)} will be refunded`}
                  </p>
                )}
                {preview.changes.map((c, i) => (
                  <p key={i} className="text-xs text-muted">
                    {c.text}
                  </p>
                ))}
              </>
            )}
            {note && (
              <p className="rounded-xl bg-amber-50 p-2 text-xs font-semibold text-amber-900">{note}</p>
            )}
            <button
              type="button"
              disabled={!preview || changes.length === 0 || saving || previewing}
              onClick={() => void save()}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#085A2E] text-sm font-bold text-white disabled:opacity-40"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {buttonLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
