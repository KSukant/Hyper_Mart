import { useCallback, useEffect, useState } from "react";
import { toast } from "@/components/ui/primitives";
import { uploadImageApi } from "@/lib/api/http";
import {
  completePickupApi,
  exchangeHandoverApi,
  fetchRiderReturnsApi,
  handoverOtpApi,
  scanReturnApi,
  submitCheckApi,
  type RiderReturn,
  type ScanResult,
} from "@/lib/api/returnsV2";

type Phase = "list" | "check" | "handover" | "exchange" | "complete";

export default function ReturnPickupsPage() {
  const [list, setList] = useState<RiderReturn[] | null>(null);
  const [code, setCode] = useState("");
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [phase, setPhase] = useState<Phase>("list");
  const [pass, setPass] = useState<Record<string, boolean>>({});
  const [serial, setSerial] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [otp, setOtp] = useState("");
  const [result, setResult] = useState<{ mismatch: boolean; exchangeBlocked: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    void fetchRiderReturnsApi().then((r) => setList(r.ok ? r.data : []));
  }, []);
  useEffect(load, [load]);

  const doScan = async (input: { token?: string; shortCode?: string }) => {
    setBusy(true);
    setMsg(null);
    const r = await scanReturnApi(input);
    setBusy(false);
    if (!r.ok) {
      setMsg("That code isn't valid for you. Check it and try again.");
      return;
    }
    setScan(r.data);
    setPass(Object.fromEntries(r.data.checklist.map((c) => [c.key, true])));
    setPhase("check");
  };

  const upload = async (file: File) => {
    const r = await uploadImageApi("pod", file);
    if (!r.ok) {
      setMsg("Photo upload failed. Try again.");
      return;
    }
    setPhotos((p) => [...p, r.data.objectKey].slice(0, 5));
  };

  const submit = async (mismatch: boolean) => {
    if (!scan) return;
    if (mismatch && note.trim().length < 3) {
      setMsg("Add a short note about what is different.");
      return;
    }
    setBusy(true);
    const r = await submitCheckApi(scan.returnId, {
      checklist: scan.checklist.map((c) => ({ key: c.key, pass: Boolean(pass[c.key]) })),
      photos,
      serialSeen: serial.trim() || undefined,
      mismatch,
      note: note.trim() || undefined,
    });
    setBusy(false);
    if (!r.ok) {
      setMsg("We couldn't save the check. Try again.");
      return;
    }
    setResult({ mismatch: r.data.mismatch, exchangeBlocked: r.data.exchangeBlocked });
    setPhase("handover");
  };

  const finish = async () => {
    if (!scan) return;
    setBusy(true);
    const r = await completePickupApi(scan.returnId);
    setBusy(false);
    if (!r.ok) {
      setMsg("The customer hasn't confirmed the handover yet.");
      return;
    }
    toast("Pickup complete ✓");
    setScan(null);
    setPhase("list");
    setPhotos([]);
    setNote("");
    setSerial("");
    setResult(null);
    load();
  };

  return (
    <div className="space-y-5" data-testid="return-pickups-page">
      <header>
        <h1 className="text-2xl font-black text-gray-900">Return pickups</h1>
        <p className="text-xs text-gray-500">Scan the customer's QR or type the 6-digit code, then check the item.</p>
      </header>

      {msg && (
        <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900">
          {msg}
        </p>
      )}

      {phase === "list" && (
        <>
          <section className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4">
            <label className="text-sm font-bold text-gray-900" htmlFor="rp-code">
              Customer's code
            </label>
            <div className="flex gap-2">
              <input
                id="rp-code"
                inputMode="numeric"
                maxLength={64}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="6-digit code or scanned text"
                className="h-12 flex-1 rounded-xl border border-gray-300 px-3 text-base"
              />
              <button
                type="button"
                disabled={busy || code.trim().length < 6}
                className="min-h-[48px] rounded-xl bg-[#085A2E] px-5 text-sm font-bold text-white disabled:opacity-50"
                onClick={() =>
                  void doScan(code.trim().startsWith("hm-return:") ? { token: code.trim() } : { shortCode: code.trim() })
                }
              >
                Start
              </button>
            </div>
          </section>
          <ul className="space-y-2" aria-label="Assigned return pickups">
            {list === null && <li className="h-16 animate-pulse rounded-2xl bg-gray-100" />}
            {list?.length === 0 && <li className="text-sm text-gray-500">No return pickups assigned to you right now.</li>}
            {list?.map((r) => (
              <li key={r.returnId} className="rounded-2xl border border-gray-200 bg-white p-3 text-sm">
                <p className="font-bold text-gray-900">
                  {r.orderCode} · {r.slot ?? "Slot to be confirmed"}
                </p>
                <p className="text-xs text-gray-600">{r.items.map((i) => `${i.qty} × ${i.name}`).join(", ")}</p>
                {r.exchangeLabel && <p className="text-xs font-semibold text-sky-800">Bring new size: {r.exchangeLabel}</p>}
              </li>
            ))}
          </ul>
        </>
      )}

      {phase === "check" && scan && (
        <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4">
          <p className="text-sm font-bold text-gray-900">{scan.items.map((i) => `${i.qty} × ${i.name}`).join(", ")}</p>
          <ul className="space-y-2">
            {scan.checklist.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-3">
                <span className="text-sm text-gray-900">{c.label}</span>
                <div className="flex gap-1" role="group" aria-label={c.label}>
                  {[true, false].map((v) => (
                    <button
                      key={String(v)}
                      type="button"
                      aria-pressed={pass[c.key] === v}
                      onClick={() => setPass((p) => ({ ...p, [c.key]: v }))}
                      className={`min-h-[44px] min-w-[64px] rounded-xl border text-sm font-bold ${
                        pass[c.key] === v ? (v ? "border-emerald-700 bg-emerald-700 text-white" : "border-red-700 bg-red-700 text-white") : "border-gray-300"
                      }`}
                    >
                      {v ? "Pass" : "Fail"}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {scan.serialRequired && (
            <input
              aria-label="Serial number on the item"
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
              placeholder="Serial number on the item"
              className="h-12 w-full rounded-xl border border-gray-300 px-3"
            />
          )}
          <div className="flex flex-wrap gap-2">
            {photos.map((k) => (
              <span key={k} className="grid h-16 w-16 place-items-center rounded-xl bg-emerald-50" aria-label="Photo added">
                ✓
              </span>
            ))}
            {photos.length < 5 && (
              <label className="grid h-16 w-16 cursor-pointer place-items-center rounded-xl border border-dashed border-gray-300 text-2xl text-gray-500">
                +
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void upload(f);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
          </div>
          <textarea
            aria-label="Note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="Note (needed if the item is not as described)"
            className="w-full rounded-xl border border-gray-300 p-3 text-sm"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              className="min-h-[48px] flex-1 rounded-xl bg-[#085A2E] text-sm font-bold text-white"
              onClick={() => void submit(false)}
            >
              Save check
            </button>
            <button
              type="button"
              disabled={busy}
              className="min-h-[48px] flex-1 rounded-xl border border-red-700 text-sm font-bold text-red-700"
              onClick={() => void submit(true)}
            >
              Not as described
            </button>
          </div>
        </section>
      )}

      {phase === "handover" && scan && (
        <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4" aria-live="polite">
          {result?.mismatch && (
            <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900">
              Marked as not as described. The refund waits for the warehouse check.
            </p>
          )}
          <p className="text-sm font-bold text-gray-900">Waiting for the customer to confirm the handover…</p>
          <p className="text-xs text-gray-600">If their phone isn't working, ask for the OTP sent to them.</p>
          <div className="flex gap-2">
            <input
              aria-label="Handover OTP"
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              className="h-12 w-32 rounded-xl border border-gray-300 px-3 text-center text-lg tracking-widest"
            />
            <button
              type="button"
              disabled={busy || otp.length < 4}
              className="min-h-[48px] rounded-xl border border-gray-300 px-4 text-sm font-bold"
              onClick={async () => {
                setBusy(true);
                const r = await handoverOtpApi(scan.returnId, otp);
                setBusy(false);
                setMsg(r.ok ? null : "That OTP isn't right.");
              }}
            >
              Use OTP
            </button>
          </div>
          {scan.exchange && !result?.exchangeBlocked && (
            <button
              type="button"
              disabled={busy}
              className="min-h-[48px] w-full rounded-xl border border-sky-700 text-sm font-bold text-sky-800"
              onClick={async () => {
                setBusy(true);
                const r = await exchangeHandoverApi(scan.returnId);
                setBusy(false);
                if (r.ok) toast("New size handed over. Ask the customer to confirm.");
                else setMsg("Handover of the new size isn't possible right now.");
              }}
            >
              Hand over new size ({scan.exchange.label})
            </button>
          )}
          {result?.exchangeBlocked && (
            <p className="text-xs font-semibold text-amber-900">The exchange is cancelled because the check failed. Don't hand over the new item.</p>
          )}
          <button
            type="button"
            disabled={busy}
            className="min-h-[48px] w-full rounded-xl bg-[#085A2E] text-sm font-bold text-white"
            onClick={() => void finish()}
          >
            Complete pickup
          </button>
        </section>
      )}
    </div>
  );
}
