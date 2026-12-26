import { useCallback, useEffect, useState } from "react";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { btn, toast } from "@/components/ui/primitives";
import { uploadImageApi } from "@/lib/api/http";
import { openAdjustmentPayment } from "@/lib/payAdjustment";
import { connectCustomerSse } from "@/lib/api/notifications";
import {
  cancelReturnV2Api,
  chooseAfterQcApi,
  confirmHandoverApi,
  createReturnV2Api,
  fetchMyReturnsV2Api,
  fetchPickupCodeApi,
  fetchReturnDetailV2Api,
  fetchReturnEligibilityApi,
  receiptUrl,
  retryExchangePaymentApi,
  verifyExchangePaymentApi,
  type PickupCode,
  type ReturnDetailV2,
  type ReturnEligibility,
  type ReturnLineEligibility,
} from "@/lib/api/returnsV2";

const REASONS: Array<{ key: string; label: string; evidence?: boolean }> = [
  { key: "doesnt_fit", label: "Doesn't fit" },
  { key: "changed_mind", label: "Changed my mind" },
  { key: "damaged", label: "Damaged", evidence: true },
  { key: "wrong_item", label: "Wrong item", evidence: true },
  { key: "not_as_described", label: "Not as described", evidence: true },
  { key: "quality", label: "Quality issue", evidence: true },
];

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

function daysLeft(iso: string): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
}

/** Per-item "Return until 31 Dec · 6 days left" chip data, shared by the card and the order lines. */
export function useReturnEligibility(orderCode: string, enabled: boolean) {
  const [data, setData] = useState<ReturnEligibility | null>(null);
  const reload = useCallback(() => {
    if (!enabled) return;
    void fetchReturnEligibilityApi(orderCode).then((r) => setData(r.ok ? r.data : null));
  }, [orderCode, enabled]);
  useEffect(reload, [reload]);
  return { data, reload };
}

function RulesList({ lines }: { lines: ReturnLineEligibility[] }) {
  return (
    <ul className="space-y-1.5">
      {lines.map((l) => (
        <li key={l.lineId} className="flex flex-wrap items-center gap-2 text-xs text-ink">
          <span className="font-semibold">{l.name}</span>
          {l.eligible ? (
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-900">
              Return until {fmtDate(l.returnUntil)} · {daysLeft(l.returnUntil)} days left
            </span>
          ) : (
            <span className="rounded-full bg-stone-100 px-2 py-0.5 font-bold text-stone-700">
              {l.reasons[0] ?? "Not returnable"}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/* ───────────────────────── 6-step request flow ───────────────────────── */

function ReturnFlowSheet({
  elig,
  onClose,
  onDone,
}: {
  elig: ReturnEligibility;
  onClose: () => void;
  onDone: () => void;
}) {
  const lines = elig.lines.filter((l) => l.eligible);
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Record<string, string[]>>({});
  const [resolution, setResolution] = useState<"refund" | "size_exchange">("refund");
  const [method, setMethod] = useState<"original" | "wallet">("original");
  const [exchangeSku, setExchangeSku] = useState<string | null>(null);
  const [slot, setSlot] = useState<{ slotId: string; date: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const chosen = lines.filter((l) => (picked[l.lineId] ?? 0) > 0);
  const needsPhotos = chosen.some((l) => l.evidenceAlways || l.evidenceRequiredFor.includes(reason[l.lineId] ?? ""));
  const exchangeLine = chosen.length === 1 && chosen[0].exchangeAllowed ? chosen[0] : null;
  const steps = ["Items", "Reason", ...(needsPhotos ? ["Photos"] : []), "Resolution", "Pickup", "Confirm"];
  const name = steps[step];
  const maxPhotos = elig.maxPhotos ?? 5;

  const canNext =
    name === "Items"
      ? chosen.length > 0
      : name === "Reason"
        ? chosen.every((l) => reason[l.lineId])
        : name === "Photos"
          ? chosen.every((l) => !(l.evidenceAlways || l.evidenceRequiredFor.includes(reason[l.lineId] ?? "")) || (photos[l.lineId]?.length ?? 0) > 0)
          : name === "Resolution"
            ? resolution === "refund" || Boolean(exchangeSku)
            : name === "Pickup"
              ? Boolean(slot)
              : true;

  const upload = async (lineId: string, file: File) => {
    setMsg(null);
    const r = await uploadImageApi("support-photo", file);
    if (!r.ok) {
      setMsg("We couldn't upload that photo. Please try another one.");
      return;
    }
    setPhotos((p) => ({ ...p, [lineId]: [...(p[lineId] ?? []), r.data.objectKey].slice(0, maxPhotos) }));
  };

  const submit = async () => {
    if (!slot) return;
    setBusy(true);
    setMsg(null);
    const res = await createReturnV2Api(elig.orderCode, {
      lines: chosen.map((l) => ({
        lineId: l.lineId,
        qty: picked[l.lineId],
        reason: reason[l.lineId],
        evidenceKeys: photos[l.lineId] ?? [],
      })),
      resolution,
      exchangeSkuId: resolution === "size_exchange" ? (exchangeSku ?? undefined) : undefined,
      refundMethod: resolution === "refund" ? method : undefined,
      pickupSlotId: slot.slotId,
      pickupDate: slot.date,
    });
    setBusy(false);
    if (!res.ok) {
      const offer = (res.error.details as { offerRefund?: boolean } | undefined)?.offerRefund;
      setMsg(
        offer
          ? "That size just went out of stock. You can choose a refund instead."
          : "We couldn't set up the pickup. Please try again."
      );
      if (offer) {
        setResolution("refund");
        setStep(steps.indexOf("Resolution"));
      }
      return;
    }
    if (res.data.needsPayment && res.data.payment && res.data.returnId) {
      let payment = res.data.payment;
      let paid = false;
      for (let attempt = 0; attempt < 2 && !paid; attempt += 1) {
        const outcome = await openAdjustmentPayment(payment, "Extra for your new size");
        if (outcome.kind === "paid") {
          const ver = await verifyExchangePaymentApi(res.data.returnId, outcome.payload);
          paid = ver.ok;
          if (!ver.ok) break;
        } else {
          const again = await retryExchangePaymentApi(res.data.returnId);
          if (!again.ok) break;
          payment = again.data.payment;
        }
      }
      if (!paid) {
        toast("Pickup scheduled. Pay the extra from this return before the new size is handed over.");
        onDone();
        onClose();
        return;
      }
    }
    toast(res.data.kind === "support_case" ? "We've raised this with our team ✓" : "Pickup scheduled ✓");
    onDone();
    onClose();
  };

  return (
    <BottomSheet open onClose={onClose} title="Return / exchange" description={`Step ${step + 1} of ${steps.length} · ${name}`}>
      <div className="space-y-4 p-4">
        {name === "Items" && (
          <ul className="space-y-2">
            {lines.map((l) => (
              <li key={l.lineId} className="flex items-center justify-between gap-3 rounded-2xl border border-line p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-ink">{l.name}</p>
                  <p className="text-[11px] text-muted">{l.summary}</p>
                </div>
                <div className="flex items-center gap-2" role="group" aria-label={`Quantity for ${l.name}`}>
                  <button
                    type="button"
                    aria-label="Fewer"
                    className="h-11 w-11 rounded-xl border border-line text-lg font-bold"
                    onClick={() => setPicked((p) => ({ ...p, [l.lineId]: Math.max(0, (p[l.lineId] ?? 0) - 1) }))}
                  >
                    −
                  </button>
                  <span className="w-5 text-center text-sm font-bold" aria-live="polite">
                    {picked[l.lineId] ?? 0}
                  </span>
                  <button
                    type="button"
                    aria-label="More"
                    className="h-11 w-11 rounded-xl border border-line text-lg font-bold"
                    onClick={() =>
                      setPicked((p) => ({ ...p, [l.lineId]: Math.min(l.returnableQty, (p[l.lineId] ?? 0) + 1) }))
                    }
                  >
                    +
                  </button>
                </div>
              </li>
            ))}
            {lines.length === 0 && <li className="text-sm text-muted">None of the items in this order can be returned.</li>}
          </ul>
        )}

        {name === "Reason" &&
          chosen.map((l) => (
            <div key={l.lineId} className="space-y-2">
              <p className="text-sm font-bold text-ink">{l.name}</p>
              <div className="flex flex-wrap gap-2">
                {REASONS.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    aria-pressed={reason[l.lineId] === r.key}
                    onClick={() => setReason((p) => ({ ...p, [l.lineId]: r.key }))}
                    className={`min-h-[44px] rounded-full border px-4 text-sm font-semibold ${
                      reason[l.lineId] === r.key ? "border-[#085A2E] bg-[#085A2E] text-white" : "border-line bg-white text-ink"
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
          ))}

        {name === "Photos" &&
          chosen.map((l) => (
            <div key={l.lineId} className="space-y-2">
              <p className="text-sm font-bold text-ink">Photos of {l.name}</p>
              <p className="text-[11px] text-muted">Add up to {maxPhotos} clear photos.</p>
              <div className="flex flex-wrap gap-2">
                {(photos[l.lineId] ?? []).map((k) => (
                  <span key={k} className="grid h-16 w-16 place-items-center rounded-xl bg-emerald-50 text-xl" aria-label="Photo added">
                    ✓
                  </span>
                ))}
                {(photos[l.lineId]?.length ?? 0) < maxPhotos && (
                  <label className="grid h-16 w-16 cursor-pointer place-items-center rounded-xl border border-dashed border-line text-2xl text-muted">
                    +
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void upload(l.lineId, f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                )}
              </div>
            </div>
          ))}

        {name === "Resolution" && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="What would you like">
              <button
                type="button"
                role="radio"
                aria-checked={resolution === "refund"}
                onClick={() => setResolution("refund")}
                className={`min-h-[44px] rounded-full border px-4 text-sm font-semibold ${resolution === "refund" ? "border-[#085A2E] bg-[#085A2E] text-white" : "border-line"}`}
              >
                Refund
              </button>
              {exchangeLine && (
                <button
                  type="button"
                  role="radio"
                  aria-checked={resolution === "size_exchange"}
                  onClick={() => setResolution("size_exchange")}
                  className={`min-h-[44px] rounded-full border px-4 text-sm font-semibold ${resolution === "size_exchange" ? "border-[#085A2E] bg-[#085A2E] text-white" : "border-line"}`}
                >
                  Exchange size
                </button>
              )}
            </div>
            {resolution === "refund" && (
              <div className="flex gap-2" role="radiogroup" aria-label="Refund to">
                {(["original", "wallet"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={method === m}
                    onClick={() => setMethod(m)}
                    className={`min-h-[44px] rounded-full border px-4 text-sm font-semibold ${method === m ? "border-[#085A2E] bg-emerald-50" : "border-line"}`}
                  >
                    {m === "original" ? "Original payment" : "HyperMart wallet"}
                  </button>
                ))}
              </div>
            )}
            {resolution === "size_exchange" && exchangeLine && (
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="New size">
                {exchangeLine.exchangeOptions.map((o) => (
                  <button
                    key={o.skuId}
                    type="button"
                    role="radio"
                    aria-checked={exchangeSku === o.skuId}
                    disabled={!o.inStock}
                    onClick={() => setExchangeSku(o.skuId)}
                    className={`min-h-[44px] min-w-[56px] rounded-xl border px-3 text-sm font-bold disabled:cursor-not-allowed disabled:text-stone-400 disabled:line-through ${exchangeSku === o.skuId ? "border-[#085A2E] bg-emerald-50" : "border-line"}`}
                  >
                    {o.label}
                  </button>
                ))}
                <p className="w-full text-[11px] text-muted">If the new size costs more you pay the extra online; if it costs less the difference is refunded after the check. Your new size is held for you.</p>
              </div>
            )}
          </div>
        )}

        {name === "Pickup" && (
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Pickup slot">
            {(elig.pickupSlots ?? []).map((s) => (
              <button
                key={`${s.date}-${s.slotId}`}
                type="button"
                role="radio"
                aria-checked={slot?.slotId === s.slotId && slot.date === s.date}
                onClick={() => setSlot(s)}
                className={`min-h-[44px] rounded-full border px-4 text-sm font-semibold ${slot?.slotId === s.slotId && slot.date === s.date ? "border-[#085A2E] bg-emerald-50" : "border-line"}`}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}

        {name === "Confirm" && (
          <div className="space-y-2 rounded-2xl bg-bg p-3 text-sm text-ink">
            {chosen.map((l) => (
              <p key={l.lineId}>
                <strong>
                  {picked[l.lineId]} × {l.name}
                </strong>{" "}
                · {REASONS.find((r) => r.key === reason[l.lineId])?.label}
              </p>
            ))}
            <p>
              {resolution === "refund"
                ? `Refund to ${method === "original" ? "your original payment" : "your wallet"}`
                : `Exchange for ${exchangeLine?.exchangeOptions.find((o) => o.skuId === exchangeSku)?.label ?? "new size"}`}
            </p>
            <p>Pickup: {slot?.label}</p>
          </div>
        )}

        {msg && (
          <p role="alert" className="text-sm font-semibold text-amber-900">
            {msg}
          </p>
        )}

        <div className="flex gap-2">
          {step > 0 && (
            <button type="button" className={`${btn("secondary", "md")} min-h-[44px]`} onClick={() => setStep(step - 1)}>
              Back
            </button>
          )}
          {name !== "Confirm" ? (
            <button
              type="button"
              disabled={!canNext}
              className={`${btn("primary", "md", "flex-1 justify-center")} min-h-[44px]`}
              onClick={() => setStep(step + 1)}
            >
              Continue
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              className={`${btn("primary", "md", "flex-1 justify-center")} min-h-[44px]`}
              onClick={() => void submit()}
            >
              {busy ? "Scheduling…" : "Confirm pickup"}
            </button>
          )}
        </div>
      </div>
    </BottomSheet>
  );
}

/* ───────────────────────── a single return ───────────────────────── */

function ReturnCard({ returnId, onChanged }: { returnId: string; onChanged: () => void }) {
  const [d, setD] = useState<ReturnDetailV2 | null>(null);
  const [code, setCode] = useState<PickupCode | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void fetchReturnDetailV2Api(returnId).then((r) => setD(r.ok ? r.data : null));
  }, [returnId]);

  useEffect(() => {
    load();
    const poll = window.setInterval(load, 30_000);
    const off = connectCustomerSse((name) => {
      if (name === "return" || name === "reconnect") load();
    });
    return () => {
      window.clearInterval(poll);
      off();
    };
  }, [load]);

  useEffect(() => {
    if (d?.status === "pickup_scheduled") {
      void fetchPickupCodeApi(returnId).then((r) => r.ok && setCode(r.data));
    }
  }, [d?.status, returnId]);

  if (!d) return <div className="h-24 animate-pulse rounded-2xl bg-stone-100" aria-hidden="true" />;

  const act = async (fn: () => Promise<{ ok: boolean }>, okText: string) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    toast(r.ok ? okText : "Something went wrong. Please try again.");
    load();
    onChanged();
  };

  const h = d.handover;
  return (
    <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4" aria-label={`Return ${d.returnId}`}>
      <header className="flex items-center justify-between">
        <h3 className="text-sm font-extrabold text-ink">
          {d.resolution === "size_exchange" ? "Size exchange" : "Return"} · {d.items.map((i) => i.name).join(", ")}
        </h3>
      </header>

      <ol className="space-y-1.5">
        {d.timeline.map((t) => (
          <li key={t.key} className={`flex items-center gap-2 text-xs ${t.done ? "text-ink" : "text-muted"}`}>
            <span aria-hidden="true">{t.done ? "●" : "○"}</span>
            <span className="font-semibold">{t.label}</span>
            {t.at && <span className="text-muted">{fmtDate(t.at)}</span>}
          </li>
        ))}
      </ol>

      {d.status === "pickup_scheduled" && code && !h.checking && !h.awaitingCustomer && (
        <div className="rounded-2xl bg-bg p-3 text-center">
          <p className="text-xs font-bold text-ink">Show this to the pickup partner</p>
          {code.qrSvg && (
            <div
              className="mx-auto my-2 h-40 w-40"
              role="img"
              aria-label="Return QR code"
              dangerouslySetInnerHTML={{ __html: code.qrSvg }}
            />
          )}
          <p className="text-2xl font-black tracking-[0.3em] text-ink">{code.shortCode}</p>
          <button
            type="button"
            className="mt-1 min-h-[44px] text-xs font-bold text-[#085A2E] underline"
            onClick={() => void fetchPickupCodeApi(returnId, true).then((r) => r.ok && setCode(r.data))}
          >
            Get a new code
          </button>
        </div>
      )}

      {h.checking && (
        <p className="rounded-2xl bg-sky-50 p-3 text-sm font-semibold text-sky-950" aria-live="polite">
          {h.riderFirstName ?? "Your pickup partner"} is checking your item…
        </p>
      )}

      {h.awaitingCustomer && (
        <button
          type="button"
          disabled={busy}
          className={`${btn("primary", "md", "w-full justify-center")} min-h-[48px]`}
          onClick={() => void act(() => confirmHandoverApi(returnId, "handover"), "Handover confirmed ✓")}
        >
          Tap to confirm handover
        </button>
      )}

      {h.exchangeAwaitingConfirm && (
        <button
          type="button"
          disabled={busy}
          className={`${btn("primary", "md", "w-full justify-center")} min-h-[48px]`}
          onClick={() => void act(() => confirmHandoverApi(returnId, "exchange"), "Exchange confirmed ✓")}
        >
          Confirm you received your new size
        </button>
      )}

      {d.exchange && (
        <p className="text-xs text-muted">
          {d.exchange.state === "released"
            ? "We couldn't hold your new size, so we'll refund instead."
            : `Your new size (${d.exchange.label ?? ""}) is reserved for you.`}
        </p>
      )}

      {d.hasReceipt && (
        <a className="inline-flex min-h-[44px] items-center text-xs font-bold text-[#085A2E] underline" href={receiptUrl(returnId)}>
          Download receipt
        </a>
      )}

      {d.canChooseAfterQc && (
        <div className="space-y-2 rounded-2xl bg-amber-50 p-3">
          <p className="text-sm font-semibold text-amber-950">
            {d.qcFailedReason ?? "We couldn't accept this return."}
            {d.partialRefundPaise ? ` We can offer a partial refund of ₹${Math.round(d.partialRefundPaise / 100)}.` : ""}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              className={`${btn("secondary", "md")} min-h-[44px]`}
              onClick={() => void act(() => chooseAfterQcApi(returnId, "send_back"), "We'll send it back to you")}
            >
              Send it back
            </button>
            {d.partialRefundPaise ? (
              <button
                type="button"
                disabled={busy}
                className={`${btn("primary", "md")} min-h-[44px]`}
                onClick={() => void act(() => chooseAfterQcApi(returnId, "accept_partial"), "Partial refund accepted ✓")}
              >
                Accept partial refund
              </button>
            ) : null}
          </div>
        </div>
      )}

      {d.canCancel && (
        <button
          type="button"
          disabled={busy}
          className="min-h-[44px] text-xs font-bold text-red-700 underline"
          onClick={() => void act(() => cancelReturnV2Api(returnId), "Pickup cancelled")}
        >
          Cancel pickup
        </button>
      )}
    </section>
  );
}

/* ───────────────────────── order-page card ───────────────────────── */

export function ReturnsV2Card({ orderCode, delivered }: { orderCode: string; delivered: boolean }) {
  const { data, reload } = useReturnEligibility(orderCode, delivered);
  const [mine, setMine] = useState<Array<{ returnId: string; orderCode: string; status: string }>>([]);
  const [open, setOpen] = useState(false);

  const loadMine = useCallback(() => {
    void fetchMyReturnsV2Api().then((r) => r.ok && setMine(r.data.filter((x) => x.orderCode === orderCode)));
  }, [orderCode]);
  useEffect(loadMine, [loadMine]);

  const anyEligible = data?.lines.some((l) => l.eligible) ?? false;
  if (!delivered && mine.length === 0) return null;

  return (
    <div className="space-y-3">
      {delivered && data && (
        <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4" aria-label="Returns and exchanges">
          <h3 className="text-sm font-extrabold text-ink">Returns &amp; exchanges</h3>
          <RulesList lines={data.lines} />
          {anyEligible && (
            <button type="button" className={`${btn("secondary", "md")} min-h-[44px]`} onClick={() => setOpen(true)}>
              Return / exchange
            </button>
          )}
        </section>
      )}
      {mine.map((m) => (
        <ReturnCard key={m.returnId} returnId={m.returnId} onChanged={() => { loadMine(); reload(); }} />
      ))}
      {open && data && (
        <ReturnFlowSheet
          elig={data}
          onClose={() => setOpen(false)}
          onDone={() => {
            loadMine();
            reload();
          }}
        />
      )}
    </div>
  );
}
