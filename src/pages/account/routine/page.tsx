import { useEffect, useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, Moon, Plus, Save, Sparkles, Sun, Trash2 } from "lucide-react";
import {
  getMyRoutineApi,
  saveMyRoutineApi,
  type RoutineClashWarning,
  type RoutineStepItem,
} from "@/lib/api/batch4";
import {
  getRoutinePreviewApi,
  patchRoutineItemCoachApi,
  submitSkinCheckinApi,
  type RoutinePreviewData,
} from "@/lib/api/routineCoach";
import { useCatalog } from "@/lib/catalog";
import { useAuth } from "@/store";
import { toast } from "@/components/ui/primitives";

const SLOTS = ["Cleanser", "Toner", "Serum", "Moisturiser", "Sunscreen / Treatment"];

export default function BeautyRoutinePage() {
  const customer = useAuth((s) => s.customer);
  const { products } = useCatalog();
  const beautyProducts = products.filter((p) => p.department === "beauty");

  const [amSteps, setAmSteps] = useState<RoutineStepItem[]>([]);
  const [pmSteps, setPmSteps] = useState<RoutineStepItem[]>([]);
  const [autoOrder, setAutoOrder] = useState(false);
  const [clashes, setClashes] = useState<RoutineClashWarning[]>([]);
  const [coachPreview, setCoachPreview] = useState<RoutinePreviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [period, setPeriod] = useState<"AM" | "PM">("AM");
  const [slot, setSlot] = useState(SLOTS[2]);
  const [selectedSlug, setSelectedSlug] = useState("");

  useEffect(() => {
    if (!customer) {
      setLoading(false);
      return;
    }
    void getMyRoutineApi().then((res) => {
      setLoading(false);
      if (res.ok) {
        setAmSteps(res.data.amSteps);
        setPmSteps(res.data.pmSteps);
        setAutoOrder(res.data.autoOrder);
        setClashes(res.data.clashes);
      }
    });
    void getRoutinePreviewApi().then((r) => {
      if (r.ok) setCoachPreview(r.data);
    });
  }, [customer]);

  const addStep = () => {
    const prod = beautyProducts.find((p) => p.slug === selectedSlug) ?? beautyProducts[0];
    if (!prod) return;
    const ings =
      prod.beauty?.actives ??
      (prod.attrs.department === "beauty" ? prod.attrs.keyIngredients ?? [] : []);
    const estDays = prod.beauty?.estimatedDaysPerPack ?? 45;
    const step: RoutineStepItem = {
      slot,
      productSlug: prod.slug,
      productName: prod.name,
      activeIngredients: ings,
      openedAt: new Date().toISOString().slice(0, 10),
      estDays,
      remind: true,
      autoAddToCart: false,
    };
    if (period === "AM") setAmSteps((prev) => [...prev, step]);
    else setPmSteps((prev) => [...prev, step]);
  };

  const handleSave = async () => {
    setSaving(true);
    const res = await saveMyRoutineApi({ amSteps, pmSteps, autoOrder });
    setSaving(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    setAmSteps(res.data.amSteps);
    setPmSteps(res.data.pmSteps);
    setClashes(res.data.clashes);
    toast("Beauty routine saved.");
  };

  if (!customer) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-12 text-center space-y-4">
        <h1 className="text-2xl font-extrabold text-ink">Beauty Routine Builder</h1>
        <p className="text-sm text-muted">Sign in to build your AM/PM routine and spot ingredient clashes.</p>
        <Link to="/account" className="inline-block rounded-2xl bg-primary px-6 py-2.5 text-sm font-bold text-white">
          Sign in
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-[#9C2F55]" /> My Beauty Routine
          </h1>
          <p className="text-sm text-muted">
            Organize AM &amp; PM steps, catch active ingredient clashes, and get 5-day run-out alerts.
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1.5 rounded-2xl bg-[#9C2F55] px-5 py-2.5 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50"
        >
          <Save className="h-4 w-4" /> {saving ? "Saving..." : "Save routine"}
        </button>
      </div>

      {clashes.length > 0 && (
        <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 space-y-1.5">
          <p className="flex items-center gap-1.5 text-xs font-extrabold text-amber-900">
            <AlertTriangle className="h-4 w-4 text-amber-700" /> Common ingredient conflicts (general guidance)
          </p>
          {clashes.map((c, idx) => (
            <p key={idx} className="text-xs text-amber-900">
              <strong>{c.period}:</strong> {c.message}
            </p>
          ))}
        </div>
      )}

      <div className="rounded-3xl border border-[#ECB5C7] bg-[#FFF7FA] p-5 space-y-3">
        <p className="text-xs font-extrabold uppercase tracking-wider text-[#9C2F55]">Add step</p>
        <div className="grid gap-2 sm:grid-cols-4">
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as "AM" | "PM")}
            className="h-10 rounded-xl border border-[#ECB5C7] bg-white px-3 text-xs font-bold"
          >
            <option value="AM">Morning (AM)</option>
            <option value="PM">Night (PM)</option>
          </select>
          <select
            value={slot}
            onChange={(e) => setSlot(e.target.value)}
            className="h-10 rounded-xl border border-[#ECB5C7] bg-white px-3 text-xs font-bold"
          >
            {SLOTS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={selectedSlug || beautyProducts[0]?.slug || ""}
            onChange={(e) => setSelectedSlug(e.target.value)}
            className="h-10 rounded-xl border border-[#ECB5C7] bg-white px-3 text-xs font-semibold sm:col-span-2"
          >
            {beautyProducts.map((p) => (
              <option key={p.id} value={p.slug}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink">
            <input
              type="checkbox"
              checked={autoOrder}
              onChange={(e) => setAutoOrder(e.target.checked)}
              className="rounded border-[#ECB5C7] text-[#9C2F55]"
            />
            Remind me to auto-reorder when 5 days remain
          </label>
          <button
            type="button"
            onClick={addStep}
            className="inline-flex items-center gap-1 rounded-xl bg-white border border-[#ECB5C7] px-3.5 py-2 text-xs font-bold text-[#9C2F55] hover:bg-[#FDE8EC]"
          >
            <Plus className="h-3.5 w-3.5" /> Add to {period}
          </button>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-muted">Loading routine...</p>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {(
            [
              { title: "Morning (AM)", icon: Sun, items: amSteps, setter: setAmSteps },
              { title: "Night (PM)", icon: Moon, items: pmSteps, setter: setPmSteps },
            ] as const
          ).map(({ title, icon: Icon, items, setter }) => (
            <section
              key={title}
              className="rounded-3xl border border-line/80 bg-white p-5 shadow-xs space-y-3"
            >
              <h2 className="flex items-center gap-2 text-base font-extrabold text-ink">
                <Icon className="h-4 w-4 text-[#9C2F55]" /> {title}
              </h2>
              {items.length === 0 ? (
                <p className="text-xs text-muted">No steps added yet.</p>
              ) : (
                <ul className="space-y-2">
                  {items.map((st, idx) => (
                    <li
                      key={`${st.productSlug}-${idx}`}
                      className="flex items-start justify-between gap-2 rounded-2xl border border-line/70 p-3 text-xs"
                    >
                      <div>
                        <span className="text-[10px] font-bold uppercase text-[#9C2F55]">
                          {st.slot}
                        </span>
                        <p className="font-bold text-ink">{st.productName}</p>
                        {st.activeIngredients.length > 0 && (
                          <p className="text-[11px] text-muted">
                            Actives: {st.activeIngredients.join(", ")}
                          </p>
                        )}
                        {st.daysRemaining != null && (
                          <p className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                            ~{st.daysRemaining} days remaining
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-muted">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={st.remind !== false}
                              onChange={(e) =>
                                setter((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, remind: e.target.checked } : row
                                  )
                                )
                              }
                            />
                            Running-low reminder
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(st.autoAddToCart)}
                              onChange={(e) =>
                                setter((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, autoAddToCart: e.target.checked }
                                      : row
                                  )
                                )
                              }
                            />
                            Auto-add to cart
                          </label>
                          <button
                            type="button"
                            onClick={async () => {
                              const r = await patchRoutineItemCoachApi(st.productSlug, {
                                nightReminder: true,
                                planActive: true,
                              });
                              if (r.ok) toast(`Coach reminders & start-slow check-in enabled for ${st.productName}`);
                            }}
                            className="font-bold text-[#9C2F55] hover:underline"
                          >
                            Enable Coach Plan
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const r = await submitSkinCheckinApi(st.productSlug, { feeling: "great" });
                              if (r.ok) toast(r.data.advice);
                            }}
                            className="font-bold text-emerald-700 hover:underline"
                          >
                            Skin Check-in: Great
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const r = await submitSkinCheckinApi(st.productSlug, { feeling: "irritated" });
                              if (r.ok) toast(r.data.advice);
                            }}
                            className="font-bold text-amber-700 hover:underline"
                          >
                            Skin Irritated?
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setter((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded-lg p-1 text-rose-600 hover:bg-rose-50"
                        aria-label={`Remove ${st.productName}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
      {coachPreview && coachPreview.missingTips.length > 0 && (
        <section className="rounded-3xl border border-line/80 bg-white p-5 space-y-2 text-xs">
          <h2 className="text-sm font-extrabold text-ink">Routine Coach Missing-Step Tips</h2>
          {coachPreview.missingTips.map((tip) => (
            <p key={`${tip.timeOfDay}-${tip.stepKey}`} className="text-muted">
              <strong className="text-ink">{tip.timeOfDay} · {tip.label}:</strong> {tip.tip}
              {tip.suggestedProduct && (
                <Link to={`/product/${tip.suggestedProduct.slug}`} className="ml-1.5 font-bold text-primary hover:underline">
                  View {tip.suggestedProduct.name}
                </Link>
              )}
            </p>
          ))}
        </section>
      )}
    </main>
  );
}
