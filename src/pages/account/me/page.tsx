import { useEffect, useState } from "react";
import { Link } from "react-router";
import { CheckCircle2, Laptop, Ruler, Sparkles } from "lucide-react";
import {
  useMeProfileStore,
  type BeautyConcern,
  type BudgetBand,
  type DeviceUse,
  type FitPreference,
  type HairType,
  type ScalpType,
  type SkinType,
  type Undertone,
} from "@/lib/api/batch4";
import {
  getAvoidIngredientsApi,
  listSampleCreditsApi,
  updateAvoidIngredientsApi,
  type SampleCreditItem,
} from "@/lib/api/beautyReal";
import { useAuth } from "@/store";
import { cn } from "@/lib/cn";
import { toast } from "@/components/ui/primitives";

export default function MeProfilePage() {
  const customer = useAuth((s) => s.customer);
  const { profile, loading, fetchProfile, saveProfile } = useMeProfileStore();

  const [heightCm, setHeightCm] = useState(168);
  const [topSize, setTopSize] = useState("M");
  const [bottomSize, setBottomSize] = useState("32");
  const [footwearSize, setFootwearSize] = useState("8");
  const [fitPref, setFitPref] = useState<FitPreference>("regular");

  const [skinType, setSkinType] = useState<SkinType | undefined>();
  const [concerns, setConcerns] = useState<BeautyConcern[]>([]);
  const [hairType, setHairType] = useState<HairType | undefined>();
  const [scalp, setScalp] = useState<ScalpType | undefined>();
  const [undertone, setUndertone] = useState<Undertone | undefined>();

  const [uses, setUses] = useState<DeviceUse[]>([]);
  const [hoursPerDay, setHoursPerDay] = useState(6);
  const [budgetBand, setBudgetBand] = useState<BudgetBand | undefined>();

  const [saving, setSaving] = useState(false);
  const [sampleCredits, setSampleCredits] = useState<SampleCreditItem[]>([]);
  const [avoidIngredients, setAvoidIngredients] = useState<string[]>([]);
  const [newAvoidInput, setNewAvoidInput] = useState("");

  useEffect(() => {
    if (!customer) return;
    void listSampleCreditsApi().then((r) => {
      if (r.ok) setSampleCredits(r.data.credits);
    });
    void getAvoidIngredientsApi().then((r) => {
      if (r.ok) setAvoidIngredients(r.data.avoidIngredients);
    });
    fetchProfile().then((p) => {
      if (!p) return;
      if (p.fit.height_cm) setHeightCm(p.fit.height_cm);
      if (p.fit.usual_sizes?.tops) setTopSize(p.fit.usual_sizes.tops);
      if (p.fit.usual_sizes?.bottoms) setBottomSize(p.fit.usual_sizes.bottoms);
      if (p.fit.usual_sizes?.footwear) setFootwearSize(p.fit.usual_sizes.footwear);
      if (p.fit.fit_preference) setFitPref(p.fit.fit_preference);

      if (p.beauty.skin_type) setSkinType(p.beauty.skin_type);
      if (p.beauty.concerns) setConcerns(p.beauty.concerns);
      if (p.beauty.hair_type) setHairType(p.beauty.hair_type);
      if (p.beauty.scalp) setScalp(p.beauty.scalp);
      if (p.beauty.my_shade?.undertone) setUndertone(p.beauty.my_shade.undertone);

      if (p.device_use.uses) setUses(p.device_use.uses);
      if (p.device_use.hours_per_day) setHoursPerDay(p.device_use.hours_per_day);
      if (p.device_use.budget_band) setBudgetBand(p.device_use.budget_band);
    });
  }, [customer, fetchProfile]);

  if (!customer) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12 text-center">
        <h1 className="text-2xl font-extrabold text-ink">My Profile</h1>
        <p className="mt-2 text-sm text-muted">
          Sign in once to save your fit, beauty, and device preferences across every product page.
        </p>
        <Link
          to="/account"
          className="mt-5 inline-flex min-h-[44px] items-center rounded-xl bg-primary px-6 text-sm font-bold text-white"
        >
          Sign in to continue
        </Link>
      </div>
    );
  }

  const strength = profile?.strengthPct ?? 0;

  const handleSaveAll = async () => {
    setSaving(true);
    const res = await saveProfile({
      fit: {
        height_cm: heightCm,
        usual_sizes: { tops: topSize, bottoms: bottomSize, footwear: footwearSize },
        fit_preference: fitPref,
      },
      beauty: {
        skin_type: skinType,
        concerns,
        hair_type: hairType,
        scalp,
        my_shade: undertone ? { undertone } : undefined,
      },
      device_use: {
        uses,
        hours_per_day: hoursPerDay,
        budget_band: budgetBand,
      },
    });
    setSaving(false);
    if (res.ok) {
      toast("Profile saved — product pages are now personalised for you.");
    } else {
      toast(res.error.message || "Could not save profile.");
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-line bg-white p-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-primary">Me Engine</p>
          <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">My Profile</h1>
          <p className="mt-1 text-sm text-muted">
            Fill this once. Every product page adapts automatically — no repeated quizzes.
          </p>
        </div>
        <div className="flex items-center gap-3 rounded-2xl bg-bg px-4 py-3">
          <div className="relative grid h-12 w-12 place-items-center rounded-full border-4 border-primary text-xs font-extrabold text-primary">
            {strength}%
          </div>
          <div>
            <p className="text-xs font-bold text-ink">Profile strength</p>
            <p className="text-[11px] text-muted">{loading ? "Syncing..." : "Ready across all 4 departments"}</p>
          </div>
        </div>
      </div>

      {/* Fit Card */}
      <section className="rounded-3xl border border-line bg-white p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Ruler className="h-5 w-5 text-fashion" />
          <h2 className="text-lg font-extrabold text-ink">Fit &amp; Sizing</h2>
        </div>
        <div>
          <div className="mb-1 flex justify-between text-xs font-bold text-muted">
            <span>Height</span>
            <span className="text-ink">{heightCm} cm</span>
          </div>
          <input
            type="range"
            min={140}
            max={205}
            value={heightCm}
            onChange={(e) => setHeightCm(Number(e.target.value))}
            aria-label="Height in centimetres"
            className="w-full accent-primary"
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="mb-2 text-xs font-bold text-muted">Tops</p>
            <div className="flex flex-wrap gap-1.5">
              {["XS", "S", "M", "L", "XL", "XXL"].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setTopSize(s)}
                  className={cn(
                    "min-h-[44px] min-w-[44px] rounded-xl px-2.5 text-xs font-bold ring-1",
                    topSize === s ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-xs font-bold text-muted">Bottoms</p>
            <div className="flex flex-wrap gap-1.5">
              {["28", "30", "32", "34", "36", "38"].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setBottomSize(s)}
                  className={cn(
                    "min-h-[44px] min-w-[44px] rounded-xl px-2.5 text-xs font-bold ring-1",
                    bottomSize === s ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-xs font-bold text-muted">Footwear (UK/IN)</p>
            <div className="flex flex-wrap gap-1.5">
              {["6", "7", "8", "9", "10", "11"].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setFootwearSize(s)}
                  className={cn(
                    "min-h-[44px] min-w-[44px] rounded-xl px-2.5 text-xs font-bold ring-1",
                    footwearSize === s ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div>
          <p className="mb-2 text-xs font-bold text-muted">Fit preference</p>
          <div className="flex flex-wrap gap-2">
            {(["snug", "regular", "relaxed"] as const).map((fp) => (
              <button
                key={fp}
                type="button"
                onClick={() => setFitPref(fp)}
                className={cn(
                  "min-h-[44px] rounded-xl px-4 text-sm font-semibold capitalize ring-1",
                  fitPref === fp ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                )}
              >
                {fp}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Beauty Card */}
      <section className="rounded-3xl border border-line bg-white p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-beauty" />
          <h2 className="text-lg font-extrabold text-ink">Beauty &amp; Hair</h2>
        </div>
        <div>
          <p className="mb-2 text-xs font-bold text-muted">Skin type</p>
          <div className="flex flex-wrap gap-2">
            {(["oily", "dry", "combination", "normal", "sensitive"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSkinType(s)}
                className={cn(
                  "min-h-[44px] rounded-xl px-4 text-sm font-semibold capitalize ring-1",
                  skinType === s ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                )}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-xs font-bold text-muted">Concerns</p>
          <div className="flex flex-wrap gap-2">
            {(["acne", "pigmentation", "dullness", "ageing", "dryness"] as const).map((c) => {
              const on = concerns.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() =>
                    setConcerns((prev) => (on ? prev.filter((x) => x !== c) : [...prev, c]))
                  }
                  className={cn(
                    "min-h-[44px] rounded-xl px-4 text-sm font-semibold capitalize ring-1",
                    on ? "bg-beauty text-white ring-beauty" : "bg-white text-ink ring-line"
                  )}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="mb-2 text-xs font-bold text-muted">Hair type</p>
            <div className="flex flex-wrap gap-1.5">
              {(["straight", "wavy", "curly", "coily"] as const).map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHairType(h)}
                  className={cn(
                    "min-h-[44px] rounded-xl px-3 text-xs font-bold capitalize ring-1",
                    hairType === h ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                  )}
                >
                  {h}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-xs font-bold text-muted">Scalp</p>
            <div className="flex flex-wrap gap-1.5">
              {(["oily", "dry", "normal"] as const).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setScalp(sc)}
                  className={cn(
                    "min-h-[44px] rounded-xl px-3 text-xs font-bold capitalize ring-1",
                    scalp === sc ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                  )}
                >
                  {sc}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-xs font-bold text-muted">Shade undertone</p>
            <div className="flex flex-wrap gap-1.5">
              {(["warm", "cool", "neutral"] as const).map((ut) => (
                <button
                  key={ut}
                  type="button"
                  onClick={() => setUndertone(ut)}
                  className={cn(
                    "min-h-[44px] rounded-xl px-3 text-xs font-bold capitalize ring-1",
                    undertone === ut ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                  )}
                >
                  {ut}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Devices Card */}
      <section className="rounded-3xl border border-line bg-white p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Laptop className="h-5 w-5 text-electronics" />
          <h2 className="text-lg font-extrabold text-ink">Made for Your Day (Devices)</h2>
        </div>
        <div>
          <p className="mb-2 text-xs font-bold text-muted">Primary uses</p>
          <div className="flex flex-wrap gap-2">
            {(["study", "office", "gaming", "editing", "streaming", "calls"] as const).map((u) => {
              const on = uses.includes(u);
              return (
                <button
                  key={u}
                  type="button"
                  onClick={() => setUses((prev) => (on ? prev.filter((x) => x !== u) : [...prev, u]))}
                  className={cn(
                    "min-h-[44px] rounded-xl px-4 text-sm font-semibold capitalize ring-1",
                    on ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                  )}
                >
                  {u}
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1 flex justify-between text-xs font-bold text-muted">
              <span>Daily screen / usage hours</span>
              <span className="text-ink">{hoursPerDay} h/day</span>
            </div>
            <input
              type="range"
              min={1}
              max={16}
              value={hoursPerDay}
              onChange={(e) => setHoursPerDay(Number(e.target.value))}
              aria-label="Daily device usage hours"
              className="w-full accent-primary"
            />
          </div>
          <div>
            <p className="mb-2 text-xs font-bold text-muted">Budget band</p>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["under_30k", "Under ₹30k"],
                  ["30k_60k", "₹30k–60k"],
                  ["60k_1l", "₹60k–1L"],
                  ["above_1l", "₹1L+"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setBudgetBand(id)}
                  className={cn(
                    "min-h-[44px] rounded-xl px-3 text-xs font-bold ring-1",
                    budgetBand === id ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <div className="rounded-2xl border border-line bg-bg/40 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-ink">Ingredients I avoid</h3>
            <p className="text-xs text-muted">
              We highlight these ingredients on beauty product pages.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {avoidIngredients.length === 0 ? (
            <span className="text-xs text-muted">No ingredients added yet.</span>
          ) : (
            avoidIngredients.map((ing) => (
              <button
                key={ing}
                type="button"
                onClick={() => {
                  const next = avoidIngredients.filter((x) => x !== ing);
                  void updateAvoidIngredientsApi(next).then((r) => {
                    if (r.ok) setAvoidIngredients(r.data.avoidIngredients);
                  });
                }}
                className="rounded-full border border-rose-300 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100"
              >
                {ing} ×
              </button>
            ))
          )}
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={newAvoidInput}
            onChange={(e) => setNewAvoidInput(e.target.value)}
            placeholder="e.g., fragrance, parabens, denatured alcohol"
            className="flex-1 min-h-[40px] rounded-xl border border-line bg-white px-3 text-xs text-ink"
          />
          <button
            type="button"
            onClick={() => {
              const val = newAvoidInput.trim().toLowerCase();
              if (!val) return;
              const next = Array.from(new Set([...avoidIngredients, val]));
              void updateAvoidIngredientsApi(next).then((r) => {
                if (r.ok) {
                  setAvoidIngredients(r.data.avoidIngredients);
                  setNewAvoidInput("");
                  toast("Avoid list updated");
                }
              });
            }}
            className="min-h-[40px] rounded-xl bg-ink px-4 text-xs font-bold text-white"
          >
            Add
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-line bg-bg/40 p-4 space-y-2">
        <h3 className="text-sm font-extrabold text-ink">Beauty sample credits</h3>
        {sampleCredits.length === 0 ? (
          <p className="text-xs text-muted">
            No sample credits yet. Delivered beauty samples earn a credit towards the full size.
          </p>
        ) : (
          <div className="space-y-2">
            {sampleCredits.map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-extrabold text-ink">
                    ₹{Math.round(c.creditPaise / 100)} credit
                  </span>
                  <span className="ml-2 text-muted">
                    Expires {new Date(c.expiresAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                  </span>
                </div>
                <span
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase",
                    c.status === "active"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-bg text-muted"
                  )}
                >
                  {c.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="sticky bottom-4 flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={handleSaveAll}
          className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-primary px-7 text-sm font-extrabold text-white shadow-lg transition hover:bg-primary/90 disabled:opacity-50"
        >
          <CheckCircle2 className="h-4 w-4" />
          {saving ? "Saving..." : "Save my profile"}
        </button>
      </div>
    </div>
  );
}
