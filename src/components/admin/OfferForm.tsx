import { useState } from "react";
import {
  createOfferAdminApi,
  isoToIstInput,
  istInputToIso,
  updateOfferAdminApi,
  type OfferConflict,
  type OfferInput,
} from "@/lib/api/adminCatalogue";
import { describeApiError, type AdminOfferRow, type AdminProductRow } from "@/lib/api/adminSync";

const FIELD = "h-10 w-full rounded-xl border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none";
const LABEL = "block text-xs font-bold text-neutral-700 mb-1";

/** Create or edit an offer on the backend. Times are typed and shown in IST. The backend names the winner on a clash. */
export function OfferForm({
  products,
  editing,
  onDone,
  onCancel,
}: {
  products: AdminProductRow[];
  editing: AdminOfferRow | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [offerCode, setOfferCode] = useState(editing?.offerCode ?? "");
  const [productCode, setProductCode] = useState(editing?.productCode ?? products[0]?.productCode ?? "");
  const [offerType, setOfferType] = useState<OfferInput["offerType"]>((editing?.offerType as OfferInput["offerType"]) ?? "deal");
  const [label, setLabel] = useState(editing?.label ?? "");
  const [discountPct, setDiscountPct] = useState(editing?.discountPct ?? 10);
  const [memberExtraPct, setMemberExtraPct] = useState(editing?.memberExtraPct ?? 0);
  const [startsAt, setStartsAt] = useState(editing ? isoToIstInput(editing.startsAt) : isoToIstInput(new Date().toISOString()));
  const [endsAt, setEndsAt] = useState(editing ? isoToIstInput(editing.endsAt) : isoToIstInput(new Date(Date.now() + 7 * 86_400_000).toISOString()));
  const [stackable, setStackable] = useState(editing?.stackable ?? false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<OfferConflict[] | null>(null);

  const submit = async () => {
    setError(null);
    if (reason.trim().length < 3) return setError("Enter a reason (at least 3 characters).");
    setBusy(true);
    const common = { label: label.trim(), discountPct, memberExtraPct, startsAt: istInputToIso(startsAt), endsAt: istInputToIso(endsAt), stackable };
    if (editing) {
      const res = await updateOfferAdminApi(editing.offerCode, common, reason.trim());
      setBusy(false);
      if (!res.ok) return setError(describeApiError(res.error));
      return onDone();
    }
    const res = await createOfferAdminApi({ offerCode: offerCode.trim(), productCode, offerType, ...common }, reason.trim());
    setBusy(false);
    if (!res.ok) return setError(describeApiError(res.error));
    if (res.data.conflicts.length > 0) return setConflicts(res.data.conflicts);
    onDone();
  };

  return (
    <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-2xs space-y-4" data-testid="offer-form">
      <h2 className="font-display text-sm font-bold text-neutral-900">{editing ? `Edit ${editing.offerCode}` : "Create offer"}</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className={LABEL}>Offer code</label>
          <input aria-label="Offer code" value={offerCode} readOnly={Boolean(editing)} onChange={(e) => setOfferCode(e.target.value)} className={`${FIELD} font-mono`} />
        </div>
        <div>
          <label className={LABEL}>Product</label>
          <select aria-label="Offer product" value={productCode} disabled={Boolean(editing)} onChange={(e) => setProductCode(e.target.value)} className={FIELD}>
            {products.map((p) => (
              <option key={p.productCode} value={p.productCode}>{p.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL}>Type</label>
          <select aria-label="Offer type" value={offerType} disabled={Boolean(editing)} onChange={(e) => setOfferType(e.target.value as OfferInput["offerType"])} className={FIELD}>
            {["deal", "bundle", "flash", "near_expiry", "clearance", "member"].map((t) => (
              <option key={t} value={t}>{t.replace("_", " ")}</option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-3">
          <label className={LABEL}>Label shown to customers</label>
          <input aria-label="Offer label" value={label} onChange={(e) => setLabel(e.target.value)} className={FIELD} />
        </div>
        <div>
          <label className={LABEL}>Discount %</label>
          <input aria-label="Discount percent" type="number" min={0} max={90} value={discountPct} onChange={(e) => setDiscountPct(Number(e.target.value))} className={FIELD} />
        </div>
        <div>
          <label className={LABEL}>Member extra %</label>
          <input aria-label="Member extra percent" type="number" min={0} max={90} value={memberExtraPct} onChange={(e) => setMemberExtraPct(Number(e.target.value))} className={FIELD} />
        </div>
        <label className="flex items-end gap-2 pb-2 text-xs font-bold text-neutral-700">
          <input type="checkbox" checked={stackable} onChange={(e) => setStackable(e.target.checked)} />
          Stackable
        </label>
        <div>
          <label className={LABEL}>Starts (IST)</label>
          <input aria-label="Starts at" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className={FIELD} />
        </div>
        <div>
          <label className={LABEL}>Ends (IST)</label>
          <input aria-label="Ends at" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className={FIELD} />
        </div>
        <div>
          <label className={LABEL}>Reason (audited)</label>
          <input aria-label="Offer reason" value={reason} onChange={(e) => setReason(e.target.value)} className={FIELD} />
        </div>
      </div>
      {error && <p role="alert" data-testid="offer-error" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{error}</p>}
      {conflicts && (
        <div role="status" data-testid="offer-conflict" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
          Offer saved, but it overlaps another offer on this product.
          {conflicts.map((c) => (
            <p key={c.existingOfferCode}>
              {c.existingOfferCode} ({c.existingDiscountPct}% off) vs this offer ({c.newDiscountPct}% off) — winner is {c.winnerOfferCode}.
            </p>
          ))}
          <button type="button" onClick={onDone} className="mt-2 rounded-lg bg-amber-700 px-3 py-1 text-[11px] font-bold text-white">Got it</button>
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" disabled={busy || Boolean(conflicts)} onClick={() => void submit()} className="rounded-xl bg-[#0E5E3A] px-4 py-2 text-xs font-bold text-white disabled:opacity-60">
          {editing ? "Save changes" : "Create offer"}
        </button>
        <button type="button" onClick={onCancel} className="rounded-xl border border-neutral-200 px-4 py-2 text-xs font-bold text-neutral-700">Cancel</button>
      </div>
    </div>
  );
}
