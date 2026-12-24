import { useCallback, useEffect, useState } from "react";
import { toast } from "@/components/ui/primitives";
import { uploadImageApi } from "@/lib/api/http";
import { fetchQcQueueApi, qcDecideApi, type QcItem } from "@/lib/api/returnsV2";

function QcRow({ item, onDone }: { item: QcItem; onDone: () => void }) {
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const decide = async (result: "passed" | "failed") => {
    if (result === "failed" && (notes.trim().length < 3 || photos.length === 0)) {
      setErr("A failed check needs a reason and at least one photo.");
      return;
    }
    setBusy(true);
    setErr(null);
    const r = await qcDecideApi(item.returnId, { result, notes: notes.trim() || undefined, photos });
    setBusy(false);
    if (!r.ok) {
      setErr("We couldn't save that decision. It may already be decided.");
      return;
    }
    toast(result === "passed" ? "Passed — refund started" : "Marked as failed");
    onDone();
  };

  return (
    <li className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-extrabold text-gray-900">
          {item.returnId} · {item.orderCode}
        </h2>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${item.overdue ? "bg-red-100 text-red-800" : "bg-gray-100 text-gray-700"}`}
        >
          {Math.round(item.ageHours)}h waiting{item.overdue ? " · overdue" : ""}
        </span>
        {item.mismatch && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">Not as described</span>}
        {item.swapSuspected && <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800">Possible swap</span>}
      </header>
      <p className="text-xs text-gray-700">{item.items.map((i) => `${i.qty} × ${i.name}`).join(", ")}</p>
      <ul className="space-y-0.5 text-[11px] text-gray-600">
        {item.snapshots.map((s) => (
          <li key={s.lineId}>Rule at purchase: {s.summary ?? "—"}</li>
        ))}
      </ul>
      {item.check && (
        <ul className="space-y-0.5 text-xs">
          {item.check.checklist.map((c) => (
            <li key={c.key} className={c.pass ? "text-emerald-800" : "font-bold text-red-700"}>
              {c.pass ? "✓" : "✗"} {c.label}
            </li>
          ))}
          {item.check.mismatchNote && <li className="text-amber-900">Rider note: {item.check.mismatchNote}</li>}
          <li className="text-gray-500">{item.check.photos.length} photo(s) from pickup</li>
        </ul>
      )}
      {item.serials.map((s) => (
        <p key={s.lineId} className="text-xs text-gray-700">
          Serial expected {s.expected.join(", ") || "—"} · seen {s.seen ?? "—"}{" "}
          {s.match === false && <strong className="text-red-700">(does not match)</strong>}
        </p>
      ))}
      <textarea
        aria-label="QC notes"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={2}
        placeholder="Notes (needed to fail)"
        className="w-full rounded-xl border border-gray-300 p-3 text-sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        {photos.map((k) => (
          <span key={k} className="grid h-12 w-12 place-items-center rounded-lg bg-emerald-50" aria-label="Photo added">
            ✓
          </span>
        ))}
        <label className="grid h-12 w-12 cursor-pointer place-items-center rounded-lg border border-dashed border-gray-300 text-xl text-gray-500">
          +
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              const r = await uploadImageApi("grade-photo", f);
              if (r.ok) setPhotos((p) => [...p, r.data.objectKey].slice(0, 5));
              else setErr("Photo upload failed.");
            }}
          />
        </label>
      </div>
      {err && (
        <p role="alert" className="text-sm font-semibold text-amber-900">
          {err}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          className="min-h-[48px] flex-1 rounded-xl bg-emerald-700 text-sm font-bold text-white"
          onClick={() => void decide("passed")}
        >
          Pass
        </button>
        <button
          type="button"
          disabled={busy}
          className="min-h-[48px] flex-1 rounded-xl border border-red-700 text-sm font-bold text-red-700"
          onClick={() => void decide("failed")}
        >
          Fail
        </button>
      </div>
    </li>
  );
}

export default function ReturnsQcPage() {
  const [items, setItems] = useState<QcItem[] | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(() => {
    void fetchQcQueueApi().then((r) => {
      setError(!r.ok);
      setItems(r.ok ? r.data : []);
    });
  }, []);
  useEffect(() => {
    load();
    const id = window.setInterval(load, 30_000);
    return () => window.clearInterval(id);
  }, [load]);

  return (
    <div className="space-y-4" data-testid="returns-qc-page">
      <header>
        <h1 className="text-2xl font-black text-gray-900">Return QC queue</h1>
        <p className="text-xs text-gray-500">Check each returned item against the rules the customer bought under.</p>
      </header>
      {error && <p className="text-sm text-amber-900">We couldn't load the queue. It will retry shortly.</p>}
      <ul className="space-y-3">
        {items === null && <li className="h-32 animate-pulse rounded-2xl bg-gray-100" />}
        {items?.length === 0 && !error && <li className="text-sm text-gray-500">Nothing waiting for QC. 🎉</li>}
        {items?.map((i) => <QcRow key={i.returnId} item={i} onDone={load} />)}
      </ul>
    </div>
  );
}
