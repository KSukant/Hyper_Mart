import { useEffect, useState } from "react";
import { Link } from "react-router";
import {
  X,
  ArrowLeft,
  Check,
  AlertTriangle,
  Sun,
  Moon,
  Sparkles,
} from "lucide-react";
import type { Product } from "@/types";
import { addRoutineItemApi, getMyRoutineApi, type RoutineClashWarning } from "@/lib/api/batch4";
import { useAuth } from "@/store";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import type { PdpSelection } from "../types";

interface BeautyRoutineModalProps {
  open: boolean;
  onClose: () => void;
  product: Product;
  selection: PdpSelection;
}

export function BeautyRoutineModal({
  open,
  onClose,
  product: p,
}: BeautyRoutineModalProps) {
  const customer = useAuth((s) => s.customer);
  const [period, setPeriod] = useState<"AM" | "PM" | "BOTH">(() => {
    const rt = p.beauty?.routineTime;
    return rt === "am" ? "AM" : rt === "pm" ? "PM" : "BOTH";
  });
  const [remind, setRemind] = useState(true);
  const [autoAddToCart, setAutoAddToCart] = useState(false);
  const [clashes, setClashes] = useState<RoutineClashWarning[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !customer) return;
    void getMyRoutineApi().then((res) => {
      if (res.ok) setClashes(res.data.clashes);
    });
  }, [open, customer]);

  if (!open) return null;

  const b = p.beauty;
  const routineStep = b?.routineStep;
  const actives = b?.actives ?? [];
  const estDays = b?.estimatedDaysPerPack ?? null;
  const imageSrc = p.images[0]?.src ?? "/images/placeholder.jpg";

  const handleSave = async () => {
    if (!customer) {
      toast("Sign in to save this product to your routine");
      return;
    }
    setSaving(true);
    const res = await addRoutineItemApi({
      productSlug: p.slug,
      period,
      remind,
      autoAddToCart,
    });
    setSaving(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    setClashes(res.data.clashes);
    toast(`Added ${p.name} to your ${period} routine`);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 animate-in fade-in duration-200">
      <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-4 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-bold text-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" /> Back to product
          </button>

          <button
            type="button"
            onClick={onClose}
            className="grid h-10 w-10 place-items-center rounded-full hover:bg-bg text-muted hover:text-ink"
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-6 space-y-5">
          <div className="flex items-center gap-4">
            <img
              src={imageSrc}
              alt={p.name}
              className="h-16 w-16 rounded-2xl border border-line bg-bg object-contain p-1.5 shrink-0"
            />
            <div>
              <h2 className="text-xl font-extrabold text-ink">Add to beauty routine</h2>
              <p className="text-xs text-muted">{p.name}</p>
            </div>
          </div>

          {!routineStep ? (
            <div className="rounded-2xl border border-line bg-bg/40 p-6 text-center space-y-2">
              <p className="text-sm font-bold text-ink">
                Routine step details have not been provided for this product yet.
              </p>
              <Link
                to="/account/routine"
                onClick={onClose}
                className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
              >
                Open my routine builder →
              </Link>
            </div>
          ) : (
            <>
              <div className="rounded-2xl border border-line bg-bg/30 p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-muted">Routine step</span>
                  <span className="font-extrabold text-ink capitalize">{routineStep}</span>
                </div>
                {estDays && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-muted">Estimated pack duration</span>
                    <span className="font-bold text-ink">~{estDays} days</span>
                  </div>
                )}
                {actives.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-muted">Active ingredients</span>
                    <span className="font-bold text-ink">{actives.join(", ")}</span>
                  </div>
                )}
              </div>

              <div>
                <p className="mb-2 text-xs font-bold text-muted">When do you use this?</p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["AM", "Morning (AM)", Sun],
                      ["PM", "Night (PM)", Moon],
                      ["BOTH", "AM & PM", Sparkles],
                    ] as const
                  ).map(([val, label, Icon]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setPeriod(val)}
                      className={cn(
                        "min-h-[44px] rounded-xl border px-3 py-2 text-xs font-bold flex items-center justify-center gap-1.5 transition",
                        period === val
                          ? "border-[#17201B] bg-[#17201B] text-white"
                          : "border-line bg-white text-ink hover:border-ink/40"
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" /> {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 rounded-2xl border border-line bg-white p-4 text-xs">
                <label className="flex items-center gap-2.5 font-semibold text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={remind}
                    onChange={(e) => setRemind(e.target.checked)}
                    className="rounded border-line"
                  />
                  Remind me when running low
                </label>
                <label className="flex items-center gap-2.5 font-semibold text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoAddToCart}
                    onChange={(e) => setAutoAddToCart(e.target.checked)}
                    className="rounded border-line"
                  />
                  Auto-add to cart when running low (no auto-payment)
                </label>
              </div>

              {clashes.length > 0 && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 space-y-1.5 text-xs text-amber-900">
                  <p className="flex items-center gap-1.5 font-extrabold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Common ingredient conflicts (general guidance)
                  </p>
                  {clashes.map((c, idx) => (
                    <p key={idx}>
                      <strong>{c.period}:</strong> {c.ingredients} — {c.message}
                    </p>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
                <Link
                  to="/account/routine"
                  onClick={onClose}
                  className="text-xs font-bold text-primary hover:underline"
                >
                  Open full routine →
                </Link>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-2xl bg-[#17201B] hover:bg-black disabled:opacity-50 px-6 text-xs font-bold text-white"
                >
                  <Check className="h-4 w-4" />
                  {saving ? "Saving…" : "Confirm & Add"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
