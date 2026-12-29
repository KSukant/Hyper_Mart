import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowLeft, Save } from "lucide-react";
import {
  adminListChecklists,
  adminListDispatchBays,
  adminListZoneTravelTimes,
  adminUpdateChecklist,
  adminUpdateDispatchBays,
  adminUpdateZoneTravelTimes,
} from "@/lib/api/readiness";
import { toast } from "@/components/ui/primitives";

export default function AdminWarehouseConfigPage() {
  const [tab, setTab] = useState<"checklists" | "bays" | "zones">("checklists");
  const [templates, setTemplates] = useState<
    Array<{
      id: string;
      profile: string;
      items: Array<{ key: string; label: string; icon?: string; help?: string }>;
      version: number;
      active: boolean;
    }>
  >([]);
  const [bays, setBays] = useState<
    Array<{ code: string; label: string; rules: Record<string, unknown>; active: boolean; sortOrder: number }>
  >([]);
  const [zones, setZones] = useState<
    Array<{ pincode: string; travelMinutes: number; vanTravelMinutes: number }>
  >([]);

  useEffect(() => {
    void adminListChecklists().then((r) => {
      if (r.ok) setTemplates(r.data.templates);
    });
    void adminListDispatchBays().then((r) => {
      if (r.ok) setBays(r.data.bays);
    });
    void adminListZoneTravelTimes().then((r) => {
      if (r.ok) setZones(r.data.zones);
    });
  }, []);

  return (
    <div className="min-h-screen bg-[#F7FAF8] p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <Link
              to="/portal/warehouse-readiness"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#087A4A] hover:underline"
            >
              <ArrowLeft className="h-4 w-4" /> Back to Mission Control
            </Link>
            <h1 className="mt-1 text-2xl font-extrabold text-[#073922]">
              Warehouse Readiness Configuration
            </h1>
          </div>
          <div className="inline-flex rounded-xl border border-[#D0D5DD] bg-white p-1">
            {(
              [
                ["checklists", "Packing Checklists"],
                ["bays", "Dispatch Bays"],
                ["zones", "Zone Travel Times"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`min-h-[44px] rounded-lg px-4 text-sm font-bold ${
                  tab === k ? "bg-[#073922] text-white" : "text-[#344054]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {tab === "checklists" && (
          <div className="space-y-4">
            {templates.map((t, idx) => (
              <div key={t.profile} className="rounded-2xl border border-[#E1E8E3] bg-white p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-extrabold capitalize text-[#073922]">
                      {t.profile.replace(/_/g, " ")} (v{t.version})
                    </h2>
                    <p className="text-xs text-[#667085]">{t.items.length} required checks</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await adminUpdateChecklist({
                        profile: t.profile,
                        items: t.items,
                        active: t.active,
                      });
                      if (res.ok) toast(`Saved ${t.profile}`);
                      else toast(res.error.message);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#073922] px-4 text-sm font-bold text-white"
                  >
                    <Save className="h-4 w-4" /> Save
                  </button>
                </div>
                <div className="mt-3 space-y-2">
                  {t.items.map((it, iIdx) => (
                    <input
                      key={it.key}
                      value={it.label}
                      onChange={(e) => {
                        const next = [...templates];
                        next[idx].items[iIdx] = { ...it, label: e.target.value };
                        setTemplates(next);
                      }}
                      className="w-full rounded-xl border border-[#D0D5DD] px-3 py-2 text-sm"
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "bays" && (
          <div className="rounded-2xl border border-[#E1E8E3] bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-[#073922]">Dispatch Bays</h2>
              <button
                type="button"
                onClick={async () => {
                  const res = await adminUpdateDispatchBays(bays);
                  if (res.ok) toast("Saved dispatch bays");
                  else toast(res.error.message);
                }}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#073922] px-4 text-sm font-bold text-white"
              >
                <Save className="h-4 w-4" /> Save Bays
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {bays.map((b, idx) => (
                <div key={b.code} className="flex items-center gap-3 rounded-xl border border-[#E1E8E3] p-3">
                  <span className="font-mono text-sm font-extrabold text-[#073922]">{b.code}</span>
                  <input
                    value={b.label}
                    onChange={(e) => {
                      const next = [...bays];
                      next[idx] = { ...b, label: e.target.value };
                      setBays(next);
                    }}
                    className="flex-1 rounded-lg border border-[#D0D5DD] px-2.5 py-1.5 text-sm"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "zones" && (
          <div className="rounded-2xl border border-[#E1E8E3] bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-[#073922]">Zone Travel Times (Minutes)</h2>
              <button
                type="button"
                onClick={async () => {
                  const res = await adminUpdateZoneTravelTimes(zones);
                  if (res.ok) toast("Saved zone travel times");
                  else toast(res.error.message);
                }}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#073922] px-4 text-sm font-bold text-white"
              >
                <Save className="h-4 w-4" /> Save Zones
              </button>
            </div>
            <div className="space-y-2">
              {zones.map((z, idx) => (
                <div key={z.pincode} className="flex flex-wrap items-center gap-3 rounded-xl border border-[#E1E8E3] p-3 text-sm">
                  <span className="w-24 font-mono font-bold text-[#073922]">{z.pincode}</span>
                  <label className="flex items-center gap-2">
                    Bike (min):
                    <input
                      type="number"
                      value={z.travelMinutes}
                      onChange={(e) => {
                        const next = [...zones];
                        next[idx] = { ...z, travelMinutes: Number(e.target.value) || 20 };
                        setZones(next);
                      }}
                      className="w-20 rounded-lg border border-[#D0D5DD] px-2 py-1"
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    Van (min):
                    <input
                      type="number"
                      value={z.vanTravelMinutes}
                      onChange={(e) => {
                        const next = [...zones];
                        next[idx] = { ...z, vanTravelMinutes: Number(e.target.value) || 30 };
                        setZones(next);
                      }}
                      className="w-20 rounded-lg border border-[#D0D5DD] px-2 py-1"
                    />
                  </label>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
