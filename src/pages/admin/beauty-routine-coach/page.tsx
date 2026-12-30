import { useCallback, useEffect, useState } from "react";
import { Sparkles, Save } from "lucide-react";
import {
  adminGetIntroPlansApi,
  adminGetRoutineRulesApi,
  adminPutIntroPlansApi,
  adminPutRoutineRulesApi,
  type IntroPlan,
  type RoutineStepRule,
} from "@/lib/api/routineCoach";
import { toast } from "@/components/ui/primitives";

export default function AdminBeautyRoutineCoachPage() {
  const [rules, setRules] = useState<RoutineStepRule[]>([]);
  const [plans, setPlans] = useState<(IntroPlan & { active: boolean })[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [rRes, pRes] = await Promise.all([adminGetRoutineRulesApi(), adminGetIntroPlansApi()]);
    if (rRes.ok) setRules(rRes.data.rules);
    if (pRes.ok) setPlans(pRes.data.plans);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="min-h-screen bg-[#F7FAF8] p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="rounded-2xl border border-[#E1E8E3] bg-white p-5">
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-[#073922]">
            <Sparkles className="h-6 w-6 text-[#087A4A]" /> Routine Coach Rules &amp; Intro Plans
          </h1>
          <p className="text-sm text-[#475467]">
            Configure step order, wait times, missing-step tips, and active start-slow schedules.
          </p>
        </header>

        {loading ? (
          <div className="h-40 animate-pulse rounded-2xl border border-[#E1E8E3] bg-white" />
        ) : (
          <>
            <section className="rounded-2xl border border-[#E1E8E3] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-[#073922]">Routine Step Rules</h2>
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    const r = await adminPutRoutineRulesApi(rules);
                    setSaving(false);
                    if (r.ok) toast("Routine step rules saved");
                    else toast(r.error.message || "Save failed");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#087A4A] px-3.5 py-2 text-xs font-bold text-white"
                >
                  <Save className="h-3.5 w-3.5" /> Save Rules
                </button>
              </div>
              <div className="space-y-2">
                {rules.map((r, idx) => (
                  <div key={r.stepKey} className="grid gap-2 rounded-xl border border-[#E1E8E3] p-3 text-xs sm:grid-cols-12">
                    <div className="sm:col-span-2 font-mono font-bold text-[#073922]">{r.stepKey}</div>
                    <input
                      value={r.label}
                      onChange={(e) => setRules((prev) => prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))}
                      className="sm:col-span-3 rounded-lg border border-[#E1E8E3] px-2 py-1"
                    />
                    <input
                      type="number"
                      value={r.waitMinutes}
                      onChange={(e) => setRules((prev) => prev.map((x, i) => (i === idx ? { ...x, waitMinutes: Number(e.target.value) } : x)))}
                      className="sm:col-span-2 rounded-lg border border-[#E1E8E3] px-2 py-1"
                      aria-label="Wait minutes"
                    />
                    <input
                      value={r.tipText}
                      onChange={(e) => setRules((prev) => prev.map((x, i) => (i === idx ? { ...x, tipText: e.target.value } : x)))}
                      className="sm:col-span-5 rounded-lg border border-[#E1E8E3] px-2 py-1"
                    />
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-[#E1E8E3] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-[#073922]">Start-Slow Intro Plans</h2>
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    const r = await adminPutIntroPlansApi(plans);
                    setSaving(false);
                    if (r.ok) toast("Intro plans saved");
                    else toast(r.error.message || "Save failed");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#087A4A] px-3.5 py-2 text-xs font-bold text-white"
                >
                  <Save className="h-3.5 w-3.5" /> Save Plans
                </button>
              </div>
              <div className="space-y-2">
                {plans.map((p, idx) => (
                  <div key={p.activeKey} className="grid gap-2 rounded-xl border border-[#E1E8E3] p-3 text-xs sm:grid-cols-12">
                    <div className="sm:col-span-2 font-mono font-bold text-[#073922]">{p.activeKey}</div>
                    <input
                      value={p.label}
                      onChange={(e) => setPlans((prev) => prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))}
                      className="sm:col-span-3 rounded-lg border border-[#E1E8E3] px-2 py-1"
                    />
                    <input
                      type="number"
                      value={p.checkinDays}
                      onChange={(e) => setPlans((prev) => prev.map((x, i) => (i === idx ? { ...x, checkinDays: Number(e.target.value) } : x)))}
                      className="sm:col-span-2 rounded-lg border border-[#E1E8E3] px-2 py-1"
                      aria-label="Checkin days"
                    />
                    <input
                      value={p.guidance}
                      onChange={(e) => setPlans((prev) => prev.map((x, i) => (i === idx ? { ...x, guidance: e.target.value } : x)))}
                      className="sm:col-span-5 rounded-lg border border-[#E1E8E3] px-2 py-1"
                    />
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
