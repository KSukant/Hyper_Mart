import { useCallback, useEffect, useState } from "react";
import { toast } from "@/components/ui/primitives";
import {
  fetchSupportReturnApi,
  fetchSupportReturnsApi,
  partialRefundApi,
  type QcItem,
} from "@/lib/api/returnsV2";

interface DeskRow {
  returnId: string;
  orderCode: string;
  status: string;
  mismatch: boolean;
  swapSuspected: boolean;
  refundHold: boolean;
  createdAt: string;
}

function Detail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [d, setD] = useState<QcItem | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void fetchSupportReturnApi(id).then((r) => setD(r.ok ? r.data : null));
  }, [id]);
  if (!d) return <div className="h-24 animate-pulse rounded-2xl bg-gray-100" />;

  const offer = async () => {
    const paise = Math.round(Number(amount) * 100);
    if (!paise || paise <= 0 || note.trim().length < 3) {
      toast("Enter an amount and a short note");
      return;
    }
    setBusy(true);
    const r = await partialRefundApi(d.returnId, paise, note.trim());
    setBusy(false);
    toast(r.ok ? "Partial refund offered" : "We couldn't send that offer");
    if (r.ok) onChanged();
  };

  return (
    <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 text-sm">
      <p className="font-bold text-gray-900">
        {d.returnId} · {d.orderCode} · {d.status.replace(/_/g, " ")}
      </p>
      <p className="text-xs text-gray-700">{d.items.map((i) => `${i.qty} × ${i.name}`).join(", ")}</p>
      {d.snapshots.map((s) => (
        <p key={s.lineId} className="text-[11px] text-gray-600">
          Rule at purchase: {s.summary ?? "—"}
        </p>
      ))}
      {d.check && (
        <ul className="text-xs">
          {d.check.checklist.map((c) => (
            <li key={c.key} className={c.pass ? "text-emerald-800" : "font-bold text-red-700"}>
              {c.pass ? "✓" : "✗"} {c.label}
            </li>
          ))}
        </ul>
      )}
      {d.status === "qc_failed" && (
        <div className="space-y-2 border-t border-gray-200 pt-3">
          <p className="text-xs font-bold text-gray-900">Offer a partial refund</p>
          <div className="flex gap-2">
            <input
              aria-label="Amount in rupees"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="₹"
              className="h-11 w-28 rounded-xl border border-gray-300 px-3"
            />
            <input
              aria-label="Note for the audit log"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Why (audit log)"
              className="h-11 flex-1 rounded-xl border border-gray-300 px-3"
            />
            <button
              type="button"
              disabled={busy}
              className="min-h-[44px] rounded-xl bg-[#085A2E] px-4 text-sm font-bold text-white"
              onClick={() => void offer()}
            >
              Offer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ReturnsDeskPage() {
  const [list, setList] = useState<DeskRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => {
    void fetchSupportReturnsApi().then((r) => setList(r.ok ? r.data : []));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4" data-testid="returns-desk-page">
      <header>
        <h1 className="text-2xl font-black text-gray-900">Returns desk</h1>
        <p className="text-xs text-gray-500">Pickups, QC results and partial refunds.</p>
      </header>
      <ul className="space-y-2">
        {list === null && <li className="h-16 animate-pulse rounded-2xl bg-gray-100" />}
        {list?.length === 0 && <li className="text-sm text-gray-500">No returns yet.</li>}
        {list?.map((r) => (
          <li key={r.returnId} className="space-y-2">
            <button
              type="button"
              onClick={() => setOpen(open === r.returnId ? null : r.returnId)}
              className="flex min-h-[48px] w-full items-center justify-between rounded-2xl border border-gray-200 bg-white px-4 text-left text-sm font-bold text-gray-900"
            >
              <span>
                {r.returnId} · {r.orderCode}
              </span>
              <span className="text-xs font-semibold text-gray-600">
                {r.status.replace(/_/g, " ")}
                {r.refundHold ? " · refund on hold" : ""}
                {r.swapSuspected ? " · possible swap" : ""}
              </span>
            </button>
            {open === r.returnId && <Detail id={r.returnId} onChanged={load} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
