import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { Check, Clock, Package, ShieldCheck, Truck } from "lucide-react";
import { fetchPublicTrackApi, type PublicTrackData } from "@/lib/api/orderActions";

export default function PublicTrackPage() {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<PublicTrackData | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    const load = async () => {
      const res = await fetchPublicTrackApi(token);
      if (!alive) return;
      if (res.ok) {
        setData(res.data);
        setErrorMsg(null);
      } else {
        setErrorMsg(res.error.message || "This tracking link is no longer active.");
      }
      setLoading(false);
    };
    void load();
    const id = window.setInterval(() => {
      void load();
    }, 30_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [token]);

  return (
    <main className="min-h-screen bg-[#F8FAF6] px-4 py-8">
      <div className="mx-auto max-w-lg space-y-5">
        <div className="flex items-center justify-between">
          <span className="text-lg font-extrabold tracking-tight text-[#085A2E]">HyperMart</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
            <ShieldCheck className="h-3.5 w-3.5" /> Live Tracking
          </span>
        </div>

        {loading && (
          <div className="rounded-3xl border border-stone-200 bg-white p-6 text-center text-sm text-muted">
            Loading live tracking…
          </div>
        )}

        {!loading && errorMsg && (
          <div className="rounded-3xl border border-rose-200 bg-white p-6 text-center space-y-2">
            <h1 className="text-lg font-extrabold text-ink">Tracking link unavailable</h1>
            <p className="text-sm text-muted">{errorMsg}</p>
          </div>
        )}

        {!loading && data && (
          <>
            <section className="rounded-3xl border border-emerald-200 bg-white p-5 space-y-3 shadow-xs">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-muted">Order</div>
                  <h1 className="text-xl font-extrabold text-ink font-mono">{data.orderCode}</h1>
                </div>
                <span className="rounded-full bg-[#085A2E] px-3 py-1 text-xs font-bold uppercase text-white">
                  {data.status.replace(/_/g, " ")}
                </span>
              </div>

              <div className="grid gap-2 rounded-2xl bg-[#F8FAF6] p-3 text-xs">
                <div className="flex items-center gap-2 text-ink">
                  <Clock className="h-4 w-4 text-[#085A2E]" />
                  <span>
                    Slot: <strong>{data.slot.date}</strong> · {data.slot.label}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-ink">
                  <Package className="h-4 w-4 text-[#085A2E]" />
                  <span>{data.itemsCount} item(s)</span>
                </div>
                {data.riderFirstName && (
                  <div className="flex items-center gap-2 text-ink">
                    <Truck className="h-4 w-4 text-[#085A2E]" />
                    <span>Delivery partner: <strong>{data.riderFirstName}</strong></span>
                  </div>
                )}
              </div>
            </section>

            {data.shipments.length > 0 && (
              <section className="rounded-3xl border border-stone-200 bg-white p-5 space-y-2">
                <h2 className="text-sm font-bold text-ink">Shipments</h2>
                {data.shipments.map((sh) => (
                  <div
                    key={sh.shipmentCode}
                    className="flex items-center justify-between rounded-xl border border-stone-100 bg-stone-50 px-3 py-2 text-xs"
                  >
                    <span className="font-bold uppercase text-ink">
                      {sh.shipmentType} · {sh.shipmentCode}
                    </span>
                    <span className="font-semibold text-[#085A2E]">
                      {sh.status.replace(/_/g, " ")}
                    </span>
                  </div>
                ))}
              </section>
            )}

            <section className="rounded-3xl border border-stone-200 bg-white p-5 space-y-3">
              <h2 className="text-sm font-bold text-ink">Timeline</h2>
              <ol className="space-y-2.5 text-xs">
                {data.timeline.map((ev, idx) => (
                  <li key={`${ev.status}-${idx}`} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-semibold text-ink">
                      <span className="grid h-5 w-5 place-items-center rounded-full bg-emerald-100 text-[#085A2E]">
                        <Check className="h-3 w-3" />
                      </span>
                      <span className="capitalize">{ev.status.replace(/_/g, " ")}</span>
                    </span>
                    <span className="text-muted">{ev.atIst ?? ev.at.slice(0, 16)}</span>
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
