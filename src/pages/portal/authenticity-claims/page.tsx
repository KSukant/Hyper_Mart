import { useCallback, useEffect, useState } from "react";
import { ShieldAlert, CheckCircle2, XCircle, RefreshCw } from "lucide-react";
import {
  staffListAuthenticityClaimsApi,
  staffUpdateClaimStatusApi,
  staffDecideClaimApi,
  type AuthenticityClaimItem,
} from "@/lib/api/genuineProof";
import { toast } from "@/components/ui/primitives";

const STATUS_FILTERS = ["all", "open", "checking_with_brand", "genuine", "fake", "withdrawn"] as const;

export default function AuthenticityClaimsDeskPage() {
  const [claims, setClaims] = useState<AuthenticityClaimItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("open");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<AuthenticityClaimItem | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await staffListAuthenticityClaimsApi(
        statusFilter === "all" ? undefined : statusFilter
      );
      if (!res.ok) {
        toast(res.error.message || "Failed to load claims");
        return;
      }
      setClaims(res.data.claims);
      if (selected) {
        const refreshed = res.data.claims.find((c) => c.id === selected.id) ?? null;
        setSelected(refreshed);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to load claims");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load();
  }, [load]);

  const handleMarkChecking = async () => {
    if (!selected || !note.trim()) return;
    setBusy(true);
    try {
      const res = await staffUpdateClaimStatusApi(selected.id, {
        status: "checking_with_brand",
        note: note.trim(),
      });
      if (!res.ok) {
        toast(res.error.message || "Update failed");
        return;
      }
      toast(`Claim ${res.data.claimCode} marked checking with brand`);
      setNote("");
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusy(false);
    }
  };

  const handleDecide = async (outcome: "genuine" | "fake") => {
    if (!selected || !note.trim()) return;
    setBusy(true);
    try {
      const res = await staffDecideClaimApi(selected.id, {
        outcome,
        note: note.trim(),
      });
      if (!res.ok) {
        toast(res.error.message || "Decision failed");
        return;
      }
      toast(
        outcome === "fake"
          ? `Claim ${res.data.claimCode} upheld: priority refund + free pickup created`
          : `Claim ${res.data.claimCode} verified genuine`
      );
      setNote("");
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Decision failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">Authenticity Claims Desk</h1>
          <p className="text-sm text-muted">
            Review customer counterfeit/seal reports, check with brand, and issue priority refunds.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-2 text-xs font-bold text-ink hover:bg-bg"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {STATUS_FILTERS.map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-bold capitalize transition ${
              statusFilter === st
                ? "bg-ink text-white"
                : "border border-line bg-white text-muted hover:text-ink"
            }`}
          >
            {st.replaceAll("_", " ")}
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-5">
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-2xl border border-line bg-white" />
              ))}
            </div>
          ) : claims.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-white p-8 text-center text-sm text-muted">
              No authenticity claims in this status.
            </div>
          ) : (
            claims.map((claim) => (
              <button
                key={claim.id}
                type="button"
                onClick={() => {
                  setSelected(claim);
                  setNote(claim.decisionNote || "");
                }}
                className={`w-full rounded-2xl border p-4 text-left transition ${
                  selected?.id === claim.id
                    ? "border-primary bg-primary/5"
                    : "border-line bg-white hover:border-ink/30"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-ink">{claim.claimCode}</span>
                  <span className="rounded-full bg-bg px-2.5 py-0.5 text-[11px] font-bold capitalize text-ink">
                    {claim.status.replaceAll("_", " ")}
                  </span>
                </div>
                <p className="mt-1.5 line-clamp-2 text-xs text-muted">{claim.description}</p>
                <div className="mt-2 flex items-center justify-between text-[11px] text-muted">
                  <span>Seal: {claim.sealCode || "Not provided"}</span>
                  <span>
                    {claim.createdAt
                      ? new Date(claim.createdAt).toLocaleDateString("en-IN")
                      : ""}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>

        <div className="lg:col-span-7">
          {!selected ? (
            <div className="flex h-64 items-center justify-center rounded-2xl border border-dashed border-line bg-white text-sm text-muted">
              Select a claim to inspect photos and decide
            </div>
          ) : (
            <div className="space-y-4 rounded-2xl border border-line bg-white p-6">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-mono text-xs font-bold text-muted">
                    {selected.claimCode}
                  </span>
                  <h2 className="text-lg font-extrabold text-ink">Claim Review</h2>
                </div>
                <span className="rounded-full bg-bg px-3 py-1 text-xs font-bold capitalize text-ink">
                  {selected.status.replaceAll("_", " ")}
                </span>
              </div>

              <div className="rounded-xl bg-bg p-3 text-xs text-ink">
                <p className="font-semibold">Customer description</p>
                <p className="mt-1 text-muted">{selected.description}</p>
                {selected.sealCode && (
                  <p className="mt-2 font-mono text-[11px] text-ink">
                    Reported seal: {selected.sealCode}
                  </p>
                )}
              </div>

              <div>
                <p className="text-xs font-bold text-ink">Submitted photos ({selected.photos.length})</p>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {selected.photos.map((src, i) => (
                    <a
                      key={i}
                      href={src}
                      target="_blank"
                      rel="noreferrer"
                      className="block overflow-hidden rounded-xl border border-line bg-bg"
                    >
                      <img src={src} alt={`Evidence ${i + 1}`} className="h-28 w-full object-cover" />
                    </a>
                  ))}
                </div>
              </div>

              {(selected.status === "open" || selected.status === "checking_with_brand") && (
                <div className="space-y-3 border-t border-line pt-4">
                  <label className="block text-xs font-bold text-ink">
                    Investigation / decision note
                    <textarea
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      rows={3}
                      placeholder="Record brand batch check or visual inspection result..."
                      className="mt-1.5 w-full rounded-xl border border-line px-3 py-2 text-xs text-ink focus:border-primary focus:outline-none"
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {selected.status === "open" && (
                      <button
                        type="button"
                        disabled={busy || note.trim().length < 2}
                        onClick={handleMarkChecking}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-4 py-2 text-xs font-bold text-ink hover:bg-bg disabled:opacity-50"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Checking with brand
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy || note.trim().length < 2}
                      onClick={() => handleDecide("genuine")}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verify Genuine
                    </button>
                    <button
                      type="button"
                      disabled={busy || note.trim().length < 2}
                      onClick={() => handleDecide("fake")}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Confirm Fake (Refund + Pickup)
                    </button>
                  </div>
                </div>
              )}

              {selected.decisionNote && (
                <div className="rounded-xl border border-line bg-bg/60 p-3 text-xs">
                  <p className="font-bold text-ink">Decision note</p>
                  <p className="mt-1 text-muted">{selected.decisionNote}</p>
                  {selected.refundId && (
                    <p className="mt-1 font-semibold text-emerald-700">
                      Priority refund &amp; free pickup created.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
