import { useCallback, useEffect, useState } from "react";
import { ThermometerSun, RefreshCw, AlertTriangle, PackageCheck } from "lucide-react";
import {
  adminHeatOverrideApi,
  getHeatBoardApi,
  type HeatBoardData,
} from "@/lib/api/heatDelivery";
import { toast } from "@/components/ui/primitives";

export default function OpsHeatBoardPage() {
  const [data, setData] = useState<HeatBoardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await getHeatBoardApi();
    if (res.ok) setData(res.data);
    else toast(res.error.message || "Failed to load Heat Board");
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleOverride = async (hotDay: boolean | null) => {
    if (!reason.trim()) return;
    setBusy(true);
    const res = await adminHeatOverrideApi({ hotDay, reason: reason.trim() });
    setBusy(false);
    if (res.ok) {
      toast(`Heat mode updated (${res.data.isHotDay ? "HOT DAY ON" : "NORMAL"})`);
      setReason("");
      await load();
    } else {
      toast(res.error.message || "Override failed");
    }
  };

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-ink">
            <ThermometerSun className="h-6 w-6 text-amber-600" />
            Heat-Safe Delivery Board
          </h1>
          <p className="text-sm text-muted">
            Coimbatore weather mode, cool-pouch compliance, open-box timers, and door refusals.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-2 text-xs font-bold text-ink hover:bg-bg"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      {loading && <div className="h-32 animate-pulse rounded-2xl border border-line bg-white" />}

      {!loading && data && (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-line bg-white p-5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-muted">Coimbatore Today</span>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                    data.weather.isHotDay
                      ? "bg-amber-100 text-amber-900"
                      : "bg-emerald-100 text-emerald-900"
                  }`}
                >
                  {data.weather.isHotDay ? "HOT DAY MODE ON" : "NORMAL WEATHER"}
                </span>
              </div>
              <p className="text-3xl font-black text-ink">
                {data.weather.forecastMaxC}°C{" "}
                <span className="text-xs font-semibold text-muted">
                  (threshold {data.weather.hotTempC}°C · {data.weather.source})
                </span>
              </p>
              {data.weather.overrideReason && (
                <p className="text-xs text-amber-800">Override: {data.weather.overrideReason}</p>
              )}
            </div>

            <div className="rounded-2xl border border-line bg-white p-5 space-y-3">
              <h2 className="text-sm font-extrabold text-ink">Manual Weather Override</h2>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason (e.g. Heatwave advisory in Coimbatore)"
                className="h-9 w-full rounded-xl border border-line px-3 text-xs"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || reason.trim().length < 2}
                  onClick={() => void handleOverride(true)}
                  className="rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  Force Hot Day ON
                </button>
                <button
                  type="button"
                  disabled={busy || reason.trim().length < 2}
                  onClick={() => void handleOverride(false)}
                  className="rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-bold text-ink hover:bg-bg disabled:opacity-50"
                >
                  Force Normal
                </button>
                <button
                  type="button"
                  disabled={busy || reason.trim().length < 2}
                  onClick={() => void handleOverride(null)}
                  className="rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-bold text-muted hover:text-ink disabled:opacity-50"
                >
                  Clear Override
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-white p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-ink">
              <PackageCheck className="h-4 w-4 text-emerald-700" />
              Active Heat-Sensitive Orders ({data.activeOrders.length})
            </h2>
            {data.activeOrders.length === 0 ? (
              <p className="text-xs text-muted">No active heat-sensitive beauty orders right now.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line text-[10px] uppercase text-muted">
                    <tr>
                      <th className="py-2 pr-3">Order</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Drop Pref</th>
                      <th className="py-2 pr-3">Cool Pouch</th>
                      <th className="py-2 pr-3">Box Timer</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.activeOrders.map((o) => (
                      <tr key={o.orderCode}>
                        <td className="py-2.5 pr-3 font-mono font-bold text-ink">{o.orderCode}</td>
                        <td className="py-2.5 pr-3 capitalize">{o.status.replaceAll("_", " ")}</td>
                        <td className="py-2.5 pr-3">
                          {o.dropPreference.replaceAll("_", " ")}
                          {o.dropSpot ? ` (${o.dropSpot})` : ""}
                        </td>
                        <td className="py-2.5 pr-3">
                          {o.heatPouchApplied ? (
                            <span className="rounded bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">
                              Applied
                            </span>
                          ) : (
                            <span className="rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-800">
                              Pending
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3">
                          {o.boxMinutesOpen !== null ? (
                            <span className={o.boxOverdue ? "font-bold text-rose-600" : "text-ink"}>
                              {o.boxMinutesOpen} min {o.boxOverdue ? "(OVERDUE)" : ""}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-line bg-white p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-ink">
              <AlertTriangle className="h-4 w-4 text-rose-600" />
              Door Refusals ({data.doorRefusals.length})
            </h2>
            {data.doorRefusals.length === 0 ? (
              <p className="text-xs text-muted">No door refusals recorded.</p>
            ) : (
              <div className="space-y-2">
                {data.doorRefusals.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-xs">
                    <div>
                      <span className="font-mono font-bold text-ink">{r.refusalCode}</span>
                      <span className="ml-2 text-muted">Rider {r.riderId}</span>
                      <p className="mt-0.5 text-ink">{r.reason}</p>
                    </div>
                    <span className="rounded-full bg-bg px-2.5 py-1 font-bold capitalize text-ink">
                      {r.resolution.replaceAll("_", " ")}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
