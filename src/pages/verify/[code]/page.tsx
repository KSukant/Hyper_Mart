import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ShieldAlert, ShieldCheck, ArrowRight } from "lucide-react";
import { verifySealApi, type SealVerifyResult } from "@/lib/api/genuineProof";
import { ProvenanceTimeline } from "@/components/beauty/ProvenanceTimeline";

export default function VerifySealPage() {
  const { code = "" } = useParams<{ code: string }>();
  const [data, setData] = useState<SealVerifyResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    verifySealApi(code)
      .then((res) => {
        if (!active) return;
        if (res.ok) setData(res.data);
        else setError(res.error.message || "Could not verify this seal.");
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Could not verify this seal.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [code]);

  return (
    <div className="mx-auto max-w-xl px-4 py-8 sm:py-12">
      {loading && (
        <div className="animate-pulse space-y-4 rounded-3xl border border-line bg-white p-6">
          <div className="h-7 w-48 rounded-lg bg-bg" />
          <div className="h-4 w-72 rounded bg-bg" />
          <div className="h-32 rounded-2xl bg-bg" />
        </div>
      )}

      {!loading && error && (
        <div className="rounded-3xl border border-rose-200 bg-white p-6 text-center">
          <ShieldAlert className="mx-auto h-10 w-10 text-rose-600" />
          <h1 className="mt-3 text-lg font-extrabold text-ink">Verification error</h1>
          <p className="mt-1 text-sm text-muted">{error}</p>
        </div>
      )}

      {!loading && !error && data && !data.valid && (
        <div className="rounded-3xl border border-rose-200 bg-white p-6 text-center shadow-card">
          <ShieldAlert className="mx-auto h-12 w-12 text-rose-600" />
          <h1 className="mt-3 text-xl font-extrabold text-ink">
            This code isn&apos;t a valid HyperMart seal
          </h1>
          <p className="mt-2 text-sm text-muted">
            {data.message || "Please check the 10-character code on your beauty seal or contact support."}
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link
              to="/help/complaint"
              className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-white hover:bg-primary-dark"
            >
              Contact support
            </Link>
          </div>
        </div>
      )}

      {!loading && !error && data && data.valid && (
        <div className="space-y-4">
          <div className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-card">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  Genuine HyperMart Seal · {data.code}
                </span>
                <h1 className="mt-1.5 text-xl font-extrabold text-ink">
                  {data.productName || "HyperMart Beauty Product"}
                </h1>
                {data.shadeName && (
                  <p className="text-xs font-semibold text-muted">Shade: {data.shadeName}</p>
                )}
              </div>
            </div>

            {data.isOwner ? (
              <div className="mt-5 grid grid-cols-2 gap-3 rounded-2xl bg-bg p-4 text-xs">
                <div>
                  <span className="text-muted">Order</span>
                  <p className="font-bold text-ink">{data.orderCode || "—"}</p>
                </div>
                <div>
                  <span className="text-muted">Batch &amp; Expiry</span>
                  <p className="font-bold text-ink">
                    {data.batchNo || "—"}
                    {data.expiryDate ? ` · ${data.expiryDate.slice(0, 7)}` : ""}
                  </p>
                </div>
                <div>
                  <span className="text-muted">Packed by</span>
                  <p className="font-bold text-ink">
                    {data.packedByFirstName ? `${data.packedByFirstName} (wh-cbe-01)` : "wh-cbe-01"}
                  </p>
                </div>
                <div>
                  <span className="text-muted">Verified checks</span>
                  <p className="font-bold text-ink">
                    {data.verifyCount ?? 1} check{(data.verifyCount ?? 1) === 1 ? "" : "s"}
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-5 space-y-2 rounded-2xl bg-bg p-4 text-xs">
                <p className="font-semibold text-ink">
                  Sealed genuine item · Batch expiry {data.batchExpiryMonth || "on pack"}
                </p>
                {data.alreadyVerifiedByBuyer && (
                  <p className="font-semibold text-amber-700">
                    Note: This seal was already verified by the original buyer.
                  </p>
                )}
                <p className="text-muted">
                  Sign in with the buyer account to view the full order &amp; distributor trail.
                </p>
              </div>
            )}
          </div>

          {data.isOwner && data.provenance && <ProvenanceTimeline data={data.provenance} />}

          {data.isOwner && data.orderCode && (
            <div className="flex justify-end">
              <Link
                to={`/orders/${data.orderCode}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-bold text-ink hover:bg-bg"
              >
                View order {data.orderCode}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
