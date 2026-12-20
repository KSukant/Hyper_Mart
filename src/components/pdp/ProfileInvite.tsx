import { useState } from "react";
import { Sparkles, Ruler, Laptop } from "lucide-react";
import { Dialog } from "@/components/ui/primitives";
import {
  useMeProfileStore,
  type BeautyConcern,
  type DeviceUse,
  type FitPreference,
  type SkinType,
  type Undertone,
} from "@/lib/api/batch4";
import { cn } from "@/lib/cn";

type Domain = "beauty" | "fit" | "device";

const SKIN_TYPES: Array<{ id: SkinType; label: string }> = [
  { id: "oily", label: "Oily" },
  { id: "dry", label: "Dry" },
  { id: "combination", label: "Combination" },
  { id: "normal", label: "Normal" },
  { id: "sensitive", label: "Sensitive" },
];

const CONCERNS: Array<{ id: BeautyConcern; label: string }> = [
  { id: "acne", label: "Acne" },
  { id: "pigmentation", label: "Pigmentation" },
  { id: "dullness", label: "Dullness" },
  { id: "ageing", label: "Ageing" },
  { id: "dryness", label: "Dryness" },
];

const UNDERTONES: Array<{ id: Undertone; label: string }> = [
  { id: "warm", label: "Warm" },
  { id: "cool", label: "Cool" },
  { id: "neutral", label: "Neutral" },
];

const DEVICE_USES: Array<{ id: DeviceUse; label: string }> = [
  { id: "study", label: "Study" },
  { id: "office", label: "Office" },
  { id: "gaming", label: "Gaming" },
  { id: "editing", label: "Editing" },
  { id: "streaming", label: "Streaming" },
  { id: "calls", label: "Video calls" },
];

export function ProfileInvite({
  domain,
  className,
}: {
  domain: Domain;
  className?: string;
}) {
  const { profile, saveProfile } = useMeProfileStore();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [heightCm, setHeightCm] = useState<number>(profile?.fit?.height_cm ?? 168);
  const [topSize, setTopSize] = useState<string>(profile?.fit?.usual_sizes?.tops ?? "M");
  const [fitPref, setFitPref] = useState<FitPreference>(profile?.fit?.fit_preference ?? "regular");

  const [skinType, setSkinType] = useState<SkinType>(profile?.beauty?.skin_type ?? "combination");
  const [concerns, setConcerns] = useState<BeautyConcern[]>(profile?.beauty?.concerns ?? []);
  const [undertone, setUndertone] = useState<Undertone>(profile?.beauty?.my_shade?.undertone ?? "warm");

  const [uses, setUses] = useState<DeviceUse[]>(profile?.device_use?.uses ?? ["office", "streaming"]);

  const icon =
    domain === "beauty" ? (
      <Sparkles className="h-4 w-4 text-beauty shrink-0" />
    ) : domain === "fit" ? (
      <Ruler className="h-4 w-4 text-fashion shrink-0" />
    ) : (
      <Laptop className="h-4 w-4 text-electronics shrink-0" />
    );

  const handleSave = async () => {
    setSaving(true);
    setErr(null);
    const patch =
      domain === "beauty"
        ? { beauty: { ...profile?.beauty, skin_type: skinType, concerns, my_shade: { ...profile?.beauty?.my_shade, undertone } } }
        : domain === "fit"
          ? { fit: { ...profile?.fit, height_cm: heightCm, usual_sizes: { ...profile?.fit?.usual_sizes, tops: topSize }, fit_preference: fitPref } }
          : { device_use: { ...profile?.device_use, uses } };

    const res = await saveProfile(patch);
    setSaving(false);
    if (!res.ok) {
      setErr(res.error.message || "Could not save your profile right now.");
      return;
    }
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "flex w-full min-h-[44px] items-center justify-between gap-3 rounded-2xl border border-dashed border-primary/35 bg-primary-tint/50 px-4 py-2.5 text-left text-sm transition hover:bg-primary-tint",
          className
        )}
      >
        <span className="flex items-center gap-2 font-medium text-ink">
          {icon}
          <span>Tell us once, we&apos;ll personalise every product (20 sec)</span>
        </span>
        <span className="shrink-0 text-xs font-bold text-primary">Set up &rsaquo;</span>
      </button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={
          domain === "beauty"
            ? "Your beauty profile (20 sec)"
            : domain === "fit"
              ? "Your fit profile (20 sec)"
              : "What's your day like? (15 sec)"
        }
      >
        <div className="space-y-4">
          {domain === "beauty" && (
            <>
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">Skin type</p>
                <div className="flex flex-wrap gap-2">
                  {SKIN_TYPES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSkinType(s.id)}
                      className={cn(
                        "min-h-[44px] rounded-xl px-3.5 text-sm font-semibold ring-1 transition",
                        skinType === s.id
                          ? "bg-primary text-white ring-primary"
                          : "bg-white text-ink ring-line hover:bg-bg"
                      )}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">Top concerns</p>
                <div className="flex flex-wrap gap-2">
                  {CONCERNS.map((c) => {
                    const active = concerns.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setConcerns((prev) =>
                            active ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                          )
                        }
                        className={cn(
                          "min-h-[44px] rounded-xl px-3.5 text-sm font-semibold ring-1 transition",
                          active
                            ? "bg-beauty text-white ring-beauty"
                            : "bg-white text-ink ring-line hover:bg-bg"
                        )}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">Undertone</p>
                <div className="flex flex-wrap gap-2">
                  {UNDERTONES.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => setUndertone(u.id)}
                      className={cn(
                        "min-h-[44px] rounded-xl px-3.5 text-sm font-semibold ring-1 transition",
                        undertone === u.id
                          ? "bg-primary text-white ring-primary"
                          : "bg-white text-ink ring-line hover:bg-bg"
                      )}
                    >
                      {u.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {domain === "fit" && (
            <>
              <div>
                <div className="mb-1 flex justify-between text-xs font-bold uppercase tracking-wider text-muted">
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
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">Usual top size</p>
                <div className="flex flex-wrap gap-2">
                  {["XS", "S", "M", "L", "XL", "XXL"].map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setTopSize(sz)}
                      className={cn(
                        "min-h-[44px] min-w-[44px] rounded-xl px-3 text-sm font-semibold ring-1 transition",
                        topSize === sz
                          ? "bg-primary text-white ring-primary"
                          : "bg-white text-ink ring-line hover:bg-bg"
                      )}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">Fit preference</p>
                <div className="flex flex-wrap gap-2">
                  {(["snug", "regular", "relaxed"] as const).map((fp) => (
                    <button
                      key={fp}
                      type="button"
                      onClick={() => setFitPref(fp)}
                      className={cn(
                        "min-h-[44px] rounded-xl px-3.5 text-sm font-semibold capitalize ring-1 transition",
                        fitPref === fp
                          ? "bg-primary text-white ring-primary"
                          : "bg-white text-ink ring-line hover:bg-bg"
                      )}
                    >
                      {fp}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {domain === "device" && (
            <div>
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">Daily uses</p>
              <div className="flex flex-wrap gap-2">
                {DEVICE_USES.map((u) => {
                  const active = uses.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() =>
                        setUses((prev) =>
                          active ? prev.filter((x) => x !== u.id) : [...prev, u.id]
                        )
                      }
                      className={cn(
                        "min-h-[44px] rounded-xl px-3.5 text-sm font-semibold ring-1 transition",
                        active
                          ? "bg-primary text-white ring-primary"
                          : "bg-white text-ink ring-line hover:bg-bg"
                      )}
                    >
                      {u.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {err && <p className="text-xs font-semibold text-danger">{err}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="min-h-[44px] rounded-xl px-4 text-sm font-semibold text-muted hover:bg-bg"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="min-h-[44px] rounded-xl bg-primary px-5 text-sm font-bold text-white transition hover:bg-primary/90 disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save & personalise"}
            </button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
