import { useEffect, useState } from "react";
import {
  X,
  ArrowLeft,
  AlertTriangle,
  Info,
  Droplet,
  ShieldAlert,
  Building,
  ShieldCheck,
  ZoomIn,
} from "lucide-react";
import type { Product } from "@/types";
import {
  getAvoidIngredientsApi,
  updateAvoidIngredientsApi,
} from "@/lib/api/beautyReal";
import { useAuth } from "@/store";
import { toast } from "@/components/ui/primitives";
import type { PdpSelection } from "../types";

interface IngredientsAndSafetyModalProps {
  open: boolean;
  onClose: () => void;
  product: Product;
  selection: PdpSelection;
}

export function IngredientsAndSafetyModal({
  open,
  onClose,
  product: p,
}: IngredientsAndSafetyModalProps) {
  const customer = useAuth((s) => s.customer);
  const [zoomLabel, setZoomLabel] = useState(false);
  const [avoidList, setAvoidList] = useState<string[]>([]);
  const [savingAvoid, setSavingAvoid] = useState(false);

  useEffect(() => {
    if (!open || !customer) return;
    void getAvoidIngredientsApi().then((res) => {
      if (res.ok) setAvoidList(res.data.avoidIngredients);
    });
  }, [open, customer]);

  if (!open) return null;

  const b = p.beauty;
  const imageSrc = p.images[0]?.src ?? "/images/placeholder.jpg";
  const labelImageSrc = p.images[1]?.src ?? imageSrc;

  const ingredientsList = b?.ingredients ?? [];
  const allergensList = b?.allergens ?? [];
  const avoidSet = new Set(avoidList.map((x) => x.toLowerCase()));
  const matchedAvoid = ingredientsList.filter((ing) =>
    avoidSet.has(ing.toLowerCase())
  );

  const toggleAvoid = async (ingredient: string) => {
    if (!customer) {
      toast("Sign in to save ingredients to your avoid list");
      return;
    }
    const lower = ingredient.trim().toLowerCase();
    const next = avoidSet.has(lower)
      ? avoidList.filter((x) => x.toLowerCase() !== lower)
      : [...avoidList, lower];
    setSavingAvoid(true);
    const res = await updateAvoidIngredientsApi(next);
    setSavingAvoid(false);
    if (res.ok) {
      setAvoidList(res.data.avoidIngredients);
      toast(
        avoidSet.has(lower)
          ? `Removed ${ingredient} from avoid list`
          : `Added ${ingredient} to your avoid list`
      );
    } else {
      toast("Could not update avoid list");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 animate-in fade-in duration-200">
      <div className="relative flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-4 sm:px-8">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-bold text-muted hover:text-ink sm:text-sm"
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

        <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8">
          <div className="grid gap-8 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-3">
              <div className="relative aspect-square w-full overflow-hidden rounded-2xl bg-bg border border-line/60">
                <img
                  src={imageSrc}
                  alt={p.name}
                  className="absolute inset-0 h-full w-full object-contain p-4"
                  loading="lazy"
                  decoding="async"
                />
              </div>

              <div>
                <h3 className="font-extrabold text-sm text-ink">{p.name}</h3>
                <p className="text-xs text-muted mt-0.5">{p.unit}</p>
              </div>

              <div className="rounded-2xl border border-line/80 bg-bg/40 p-3 space-y-2">
                <span className="block text-[11px] font-bold text-muted">
                  Product label
                </span>
                <div
                  className={`relative w-full overflow-hidden rounded-xl bg-white border border-line ${
                    zoomLabel ? "aspect-square" : "aspect-4/3"
                  }`}
                >
                  <img
                    src={labelImageSrc}
                    alt={`${p.name} label`}
                    className={`absolute inset-0 h-full w-full object-contain p-2 transition-transform ${
                      zoomLabel ? "scale-125" : ""
                    }`}
                    loading="lazy"
                    decoding="async"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setZoomLabel((v) => !v)}
                  className="flex min-h-[36px] items-center justify-center gap-1.5 w-full rounded-xl border border-line bg-white py-1.5 text-[11px] font-bold text-ink hover:bg-bg transition"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                  {zoomLabel ? "Reset zoom" : "Zoom label"}
                </button>
              </div>
            </div>

            <div className="space-y-6 lg:col-span-9">
              <div>
                <h2 className="text-2xl font-extrabold text-ink sm:text-3xl">
                  Ingredients and safety
                </h2>
                <p className="mt-1 text-xs text-muted sm:text-sm">
                  Brand-supplied ingredient, allergen, and usage details.
                </p>
              </div>

              {matchedAvoid.length > 0 && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
                  <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-900">
                    <strong className="block font-extrabold">
                      Contains ingredients on your avoid list
                    </strong>
                    <span>Matched: {matchedAvoid.join(", ")}</span>
                  </div>
                </div>
              )}

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-2xl border border-line bg-white p-4 space-y-2 md:col-span-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                    <Droplet className="h-4 w-4 text-primary" /> Full ingredients
                  </h4>
                  {ingredientsList.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-xs leading-relaxed text-ink">
                        {ingredientsList.join(", ")}
                      </p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {ingredientsList.slice(0, 12).map((ing) => {
                          const isAvoided = avoidSet.has(ing.toLowerCase());
                          return (
                            <button
                              key={ing}
                              type="button"
                              disabled={savingAvoid}
                              onClick={() => void toggleAvoid(ing)}
                              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border transition ${
                                isAvoided
                                  ? "bg-rose-50 border-rose-300 text-rose-800"
                                  : "bg-bg border-line text-muted hover:text-ink"
                              }`}
                            >
                              {isAvoided ? `Avoiding: ${ing}` : `+ Avoid ${ing}`}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-muted">Not provided by the brand yet.</p>
                  )}
                </div>

                <div className="rounded-2xl border border-line bg-white p-4 space-y-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                    <AlertTriangle className="h-4 w-4 text-amber-600" /> Allergens & fragrance
                  </h4>
                  <p className="text-xs text-ink">
                    <strong>Allergens:</strong>{" "}
                    {allergensList.length > 0
                      ? allergensList.join(", ")
                      : "None listed by the brand"}
                  </p>
                  <p className="text-xs text-muted">
                    {b?.fragranceFree === true
                      ? "Fragrance-free (Brand claim)"
                      : b?.fragranceFree === false
                        ? "Contains fragrance (Brand claim)"
                        : "Fragrance status not provided by the brand."}
                  </p>
                </div>

                <div className="rounded-2xl border border-line bg-white p-4 space-y-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                    <ShieldCheck className="h-4 w-4 text-primary" /> Patch test
                  </h4>
                  <p className="text-xs leading-relaxed text-muted">
                    {b?.patchTestAdvised === true
                      ? "Patch test advised before first use: apply a small amount to the inner forearm and wait 24–48 hours."
                      : b?.patchTestAdvised === false
                        ? "Brand does not flag a patch test requirement."
                        : "Patch test guidance not provided by the brand yet."}
                  </p>
                </div>

                <div className="rounded-2xl border border-line bg-white p-4 space-y-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                    <ShieldAlert className="h-4 w-4 text-rose-600" /> Who should avoid
                  </h4>
                  <p className="text-xs leading-relaxed text-muted">
                    {b?.whoShouldAvoid || "Not provided by the brand yet."}
                  </p>
                </div>

                <div className="rounded-2xl border border-line bg-white p-4 space-y-2">
                  <h4 className="text-xs font-extrabold text-ink">How to use</h4>
                  <p className="text-xs leading-relaxed text-muted">
                    {b?.howToUse || "Not provided by the brand yet."}
                  </p>
                </div>

                <div className="rounded-2xl border border-line bg-white p-4 space-y-2 md:col-span-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                    <Building className="h-4 w-4 text-muted" /> Manufacturer & care
                  </h4>
                  <dl className="grid gap-2 sm:grid-cols-2 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">Manufacturer</dt>
                      <dd className="font-bold text-ink text-right">
                        {b?.manufacturerName || "Not provided by the brand yet"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">Address</dt>
                      <dd className="text-ink text-right">
                        {b?.manufacturerAddress || "Not provided by the brand yet"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">Customer care email</dt>
                      <dd className="text-ink text-right">
                        {b?.customerCareEmail || "Not provided by the brand yet"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted">Customer care phone</dt>
                      <dd className="text-ink text-right">
                        {b?.customerCarePhone || "Not provided by the brand yet"}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="rounded-2xl border border-line bg-bg/40 p-4 space-y-1 md:col-span-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                    <Info className="h-4 w-4 text-muted" /> Use with care
                  </h4>
                  <p className="text-[11px] leading-relaxed text-muted">
                    Read the product label before use and stop if irritation occurs. Information shown here reflects brand-provided details.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
