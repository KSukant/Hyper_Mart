import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { CheckCircle2, ShieldAlert, ShieldCheck } from "lucide-react";
import { getPublicGuardPassApi, type PublicGuardPassData } from "@/lib/api/batch4";

export default function GuardPassPage() {
  const { token = "" } = useParams<{ token: string }>();
  const [data, setData] = useState<PublicGuardPassData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    void getPublicGuardPassApi(token).then((res) => {
      if (res.ok) setData(res.data);
      else setError(res.error.message);
    });
  }, [token]);

  return (
    <main className="mx-auto max-w-md px-4 py-12">
      <div className="rounded-3xl border border-line bg-white p-6 shadow-card text-center space-y-4">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-primary-tint text-primary">
          {data?.valid ? (
            <ShieldCheck className="h-7 w-7 text-emerald-700" />
          ) : error ? (
            <ShieldAlert className="h-7 w-7 text-rose-700" />
          ) : (
            <CheckCircle2 className="h-7 w-7" />
          )}
        </div>
        <h1 className="text-xl font-extrabold text-ink">HyperMart Society Guard Pass</h1>
        {error ? (
          <p className="text-sm text-rose-700 font-semibold">{error}</p>
        ) : !data ? (
          <p className="text-sm text-muted">Verifying pass...</p>
        ) : (
          <div className="space-y-2 text-sm">
            <p
              className={`inline-block rounded-full px-3 py-1 text-xs font-extrabold ${
                data.valid
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-rose-100 text-rose-800"
              }`}
            >
              {data.valid ? "VALID ENTRY PASS" : "EXPIRED / INVALID"}
            </p>
            <div className="rounded-2xl bg-bg/60 p-4 text-left space-y-1.5 text-xs">
              <p>
                <span className="text-muted">Order:</span>{" "}
                <strong className="font-mono text-ink">{data.orderCode}</strong>
              </p>
              <p>
                <span className="text-muted">Rider:</span>{" "}
                <strong className="text-ink">{data.riderName}</strong> ({data.riderId})
              </p>
              {data.expiresAt && (
                <p>
                  <span className="text-muted">Valid until:</span>{" "}
                  <strong className="text-ink">
                    {new Date(data.expiresAt).toLocaleTimeString()}
                  </strong>
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
