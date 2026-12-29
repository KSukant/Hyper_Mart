import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  Clock,
  Layers,
  PackageCheck,
  RefreshCw,
  Settings,
  Truck,
} from "lucide-react";
import {
  getFulfilmentBoard,
  getLatePacksReport,
  listDispatchBays,
  type BoardTaskItem,
  type DispatchBayInfo,
  type LatePacksReport,
} from "@/lib/api/readiness";

const COLOR_STYLES: Record<BoardTaskItem["statusColor"], string> = {
  on_time: "border-[#A6F4C5] bg-[#ECFDF3] text-[#065F46]",
  due_soon: "border-[#FEDF89] bg-[#FFFAEB] text-[#B54708]",
  late: "border-[#FECDCA] bg-[#FEF3F2] text-[#B42318] motion-safe:animate-pulse",
};

function fmtIstTime(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function WarehouseReadinessPage() {
  const [view, setView] = useState<"pick" | "pack">("pack");
  const [vehicle, setVehicle] = useState("");
  const [area, setArea] = useState("");
  const [slotCode, setSlotCode] = useState("");
  const [items, setItems] = useState<BoardTaskItem[]>([]);
  const [bays, setBays] = useState<DispatchBayInfo[]>([]);
  const [report, setReport] = useState<LatePacksReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [bRes, bayRes, repRes] = await Promise.all([
      getFulfilmentBoard(view, {
        vehicle: vehicle || undefined,
        area: area || undefined,
        slotCode: slotCode || undefined,
      }),
      listDispatchBays(),
      getLatePacksReport(),
    ]);
    if (!bRes.ok) {
      setError(bRes.error.message);
    } else {
      setItems(bRes.data.items);
    }
    if (bayRes.ok) setBays(bayRes.data.bays);
    if (repRes.ok) setReport(repRes.data);
    setLoading(false);
  }, [view, vehicle, area, slotCode]);

  useEffect(() => {
    void load();
  }, [load]);

  const timeLanes = useMemo(() => {
    const now = Date.now();
    const lanes: Array<{ label: string; startMs: number; endMs: number; cards: BoardTaskItem[] }> = [];
    for (let i = 0; i < 6; i++) {
      const startMs = now + i * 30 * 60_000;
      const endMs = startMs + 30 * 60_000;
      const label = `${new Date(startMs).toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "numeric",
        minute: "2-digit",
      })}`;
      lanes.push({ label, startMs, endMs, cards: [] });
    }
    const lateOrEarlier: BoardTaskItem[] = [];
    for (const it of items) {
      const ms = it.readyByAt ? new Date(it.readyByAt).getTime() : now;
      if (ms < now) {
        lateOrEarlier.push(it);
      } else {
        const lane = lanes.find((l) => ms >= l.startMs && ms < l.endMs) ?? lanes[lanes.length - 1];
        lane.cards.push(it);
      }
    }
    return [
      { label: "Overdue / Now", startMs: 0, endMs: now, cards: lateOrEarlier },
      ...lanes,
    ];
  }, [items]);

  const lateAlerts = useMemo(
    () => items.filter((i) => i.statusColor === "late" || i.urgent),
    [items]
  );

  return (
    <div className="min-h-screen bg-[#F7FAF8] p-4 sm:p-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E1E8E3] bg-white p-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#087A4A]">
              Warehouse Manager · Mission Control
            </p>
            <h1 className="text-2xl font-extrabold text-[#073922]">
              Readiness &amp; Dispatch Board
            </h1>
            <p className="text-sm text-[#475467]">
              Sorted by ready-by time (slot start minus zone travel minus 15m buffer).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[#D0D5DD] bg-[#F9FAFB] p-1">
              {(["pick", "pack"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  className={`min-h-[44px] rounded-lg px-4 text-sm font-bold capitalize ${
                    view === v ? "bg-[#073922] text-white" : "text-[#344054]"
                  }`}
                >
                  {v} queue
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#D0D5DD] bg-white px-4 text-sm font-semibold text-[#344054] hover:bg-[#F9FAFB]"
            >
              <RefreshCw className="h-4 w-4" /> Refresh
            </button>
            <Link
              to="/admin/warehouse-config"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#073922] px-4 text-sm font-semibold text-white hover:bg-[#0B5132]"
            >
              <Settings className="h-4 w-4" /> Checklists &amp; Bays
            </Link>
          </div>
        </header>

        <div className="flex flex-wrap gap-3 rounded-2xl border border-[#E1E8E3] bg-white p-4">
          <select
            aria-label="Filter by vehicle"
            value={vehicle}
            onChange={(e) => setVehicle(e.target.value)}
            className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
          >
            <option value="">All vehicles</option>
            <option value="bike">Bike</option>
            <option value="van">Van</option>
          </select>
          <input
            aria-label="Filter by pincode or area"
            value={area}
            onChange={(e) => setArea(e.target.value)}
            placeholder="Area or pincode (e.g. 641004)"
            className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
          />
          <input
            aria-label="Filter by slot code"
            value={slotCode}
            onChange={(e) => setSlotCode(e.target.value)}
            placeholder="Slot code (e.g. S1)"
            className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
          />
        </div>

        {error && (
          <div className="rounded-2xl border border-[#FECDCA] bg-[#FEF3F2] p-4 text-sm font-semibold text-[#B42318]">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-4">
          <section className="lg:col-span-3 space-y-4">
            <h2 className="flex items-center gap-2 text-base font-bold text-[#073922]">
              <Clock className="h-5 w-5 text-[#087A4A]" /> Horizontal 30-Minute Time Lanes (Next 3 Hours)
            </h2>
            {loading ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-40 animate-pulse rounded-2xl bg-[#E1E8E3]" />
                ))}
              </div>
            ) : (
              <div className="flex gap-4 overflow-x-auto pb-2">
                {timeLanes.map((lane) => (
                  <div
                    key={lane.label}
                    className="min-w-[230px] flex-1 rounded-2xl border border-[#E1E8E3] bg-white p-3"
                  >
                    <div className="mb-2 flex items-center justify-between border-b border-[#F2F4F7] pb-2">
                      <span className="text-xs font-extrabold uppercase text-[#073922]">
                        {lane.label}
                      </span>
                      <span className="rounded-full bg-[#F2F4F7] px-2 py-0.5 text-xs font-bold text-[#344054]">
                        {lane.cards.length}
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {lane.cards.length === 0 ? (
                        <p className="py-6 text-center text-xs text-[#667085]">No tasks in lane</p>
                      ) : (
                        lane.cards.map((card) => (
                          <div
                            key={card.taskCode}
                            className={`rounded-xl border p-3 ${COLOR_STYLES[card.statusColor]}`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-extrabold">{card.orderCode}</span>
                              <span className="text-[11px] font-bold">
                                {card.progressPct}%
                              </span>
                            </div>
                            <p className="mt-1 text-xs font-semibold">
                              Ready by {fmtIstTime(card.readyByAt)}
                            </p>
                            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="rounded bg-white/80 px-1.5 py-0.5 font-semibold">
                                {card.vehicle}
                              </span>
                              <span className="rounded bg-white/80 px-1.5 py-0.5 font-semibold">
                                {card.slotCode}
                              </span>
                              {card.bayCode && (
                                <span className="rounded bg-[#073922] px-1.5 py-0.5 font-bold text-white">
                                  Bay {card.bayCode}
                                </span>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {report && (
              <div className="rounded-2xl border border-[#E1E8E3] bg-white p-5">
                <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-[#073922]">
                  <PackageCheck className="h-5 w-5 text-[#087A4A]" /> Daily Late Packs by Shift ({report.date})
                </h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {report.shifts.map((s) => (
                    <div
                      key={s.name}
                      className="rounded-xl border border-[#E1E8E3] bg-[#F9FAFB] p-4"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#073922]">
                          {s.name} ({s.from}–{s.to})
                        </span>
                        <span className="text-xs font-bold text-[#475467]">
                          {s.total} shipments
                        </span>
                      </div>
                      <p className="mt-2 text-sm text-[#344054]">
                        Late: <strong>{s.lateCount}</strong> ({s.latePct}%) · Avg late:{" "}
                        <strong>{s.avgMinutesLate} min</strong>
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          <aside className="space-y-4">
            <div className="rounded-2xl border border-[#E1E8E3] bg-white p-4">
              <h3 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-[#B42318]">
                <AlertTriangle className="h-4 w-4" /> Late &amp; Urgent Alerts ({lateAlerts.length})
              </h3>
              {lateAlerts.length === 0 ? (
                <p className="text-xs text-[#667085]">All shipments on track.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {lateAlerts.slice(0, 6).map((a) => (
                    <li
                      key={a.taskCode}
                      className="rounded-lg border border-[#FECDCA] bg-[#FEF3F2] p-2.5 text-[#B42318]"
                    >
                      <strong>{a.orderCode}</strong> due {fmtIstTime(a.readyByAt)} ({a.progressPct}%)
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-2xl border border-[#E1E8E3] bg-white p-4">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-[#073922]">
                <Layers className="h-4 w-4 text-[#087A4A]" /> Dispatch Bay Map
              </h3>
              <div className="grid grid-cols-2 gap-2">
                {bays.map((b) => (
                  <div
                    key={b.code}
                    className={`rounded-xl border p-2.5 text-xs ${
                      b.shipments.length > 0
                        ? "border-[#087A4A] bg-[#ECFDF3]"
                        : "border-[#E1E8E3] bg-[#F9FAFB]"
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold text-[#073922]">
                      <span>{b.code}</span>
                      <Truck className="h-3.5 w-3.5 text-[#087A4A]" />
                    </div>
                    <p className="mt-1 text-[11px] text-[#475467]">
                      {b.shipments.length > 0
                        ? b.shipments.map((s) => s.orderCode).join(", ")
                        : "Empty"}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
