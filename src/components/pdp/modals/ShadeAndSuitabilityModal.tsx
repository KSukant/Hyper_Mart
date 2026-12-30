import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { X, ArrowLeft, Check, Bell, Sparkles } from "lucide-react";
import type { Product } from "@/types";
import type { BeautyProductSkuItem } from "@/lib/api/beautyReal";
import { useMeProfileStore } from "@/lib/api/batch4";
import { joinWaitlistApi } from "@/lib/api/demand";
import { useAuth } from "@/store";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import type { PdpSelection } from "../types";

interface ShadeAndSuitabilityModalProps {
  open: boolean;
  onClose: () => void;
  product: Product;
  selection: PdpSelection;
  onSelectShade: (shadeCode: string, skuCode?: string) => void;
}

export function ShadeAndSuitabilityModal({
  open,
  onClose,
  product: p,
  selection,
  onSelectShade,
}: ShadeAndSuitabilityModalProps) {
  const customer = useAuth((s) => s.customer);
  const { profile, fetchProfile } = useMeProfileStore();
  const [selectedFamily, setSelectedFamily] = useState("All shades");
  const [notifyingSku, setNotifyingSku] = useState<string | null>(null);

  const shadeSkus = useMemo<BeautyProductSkuItem[]>(() => {
    return (p.beautySkus ?? []).filter(
      (sk) => Boolean(sk.beauty?.shadeName || sk.beauty?.shadeHex)
    );
  }, [p.beautySkus]);

  const [activeSkuCode, setActiveSkuCode] = useState<string>(() => {
    const matched = shadeSkus.find(
      (sk) =>
        sk.beauty?.shadeName === selection.shade ||
        sk.variantKey === selection.shade ||
        sk.skuCode === selection.skuCode
    );
    return matched?.skuCode ?? shadeSkus[0]?.skuCode ?? "";
  });

  useEffect(() => {
    if (!open) return;
    if (customer && !profile) {
      void fetchProfile();
    }
    const matched = shadeSkus.find(
      (sk) =>
        sk.beauty?.shadeName === selection.shade ||
        sk.variantKey === selection.shade ||
        sk.skuCode === selection.skuCode
    );
    setActiveSkuCode(matched?.skuCode ?? shadeSkus[0]?.skuCode ?? "");
  }, [open, customer, profile, fetchProfile, shadeSkus, selection.shade, selection.skuCode]);

  if (!open) return null;

  const families = Array.from(
    new Set(
      shadeSkus
        .map((sk) => sk.beauty?.shadeFamily)
        .filter((f): f is string => Boolean(f))
    )
  );
  const tabs = ["All shades", ...families];

  const filteredShades =
    selectedFamily === "All shades"
      ? shadeSkus
      : shadeSkus.filter((sk) => sk.beauty?.shadeFamily === selectedFamily);

  const currentSku =
    shadeSkus.find((sk) => sk.skuCode === activeSkuCode) ?? shadeSkus[0] ?? null;

  const profileUndertone = profile?.beauty?.my_shade?.undertone ?? null;
  const currentUndertone = currentSku?.beauty?.undertone ?? null;
  const undertoneMatches =
    Boolean(profileUndertone && currentUndertone && profileUndertone === currentUndertone);

  const handleSave = () => {
    if (!currentSku) return;
    const shadeLabel = currentSku.beauty?.shadeName ?? currentSku.variantKey;
    onSelectShade(shadeLabel, currentSku.skuCode);
    toast(`Shade selected: ${shadeLabel}`);
    onClose();
  };

  const handleNotify = async (sku: BeautyProductSkuItem) => {
    setNotifyingSku(sku.skuCode);
    const res = await joinWaitlistApi({
      product: p.id,
      colour: sku.beauty?.shadeName ?? sku.variantKey,
    });
    setNotifyingSku(null);
    if (res.ok) {
      toast("We'll notify you when this shade is back in stock.");
    } else {
      toast(res.error?.message ?? "Please sign in to join the waitlist.");
    }
  };

  const imageSrc = p.images[0]?.src ?? "/images/placeholder.jpg";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 animate-in fade-in duration-200">
      <div className="relative flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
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

        <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 space-y-6">
          <div>
            <h2 className="text-2xl font-extrabold text-ink sm:text-3xl">
              Shade and suitability
            </h2>
            <p className="mt-1 text-xs text-muted sm:text-sm">
              Choose from available shades for {p.name}.
            </p>
          </div>

          {shadeSkus.length === 0 ? (
            <div className="rounded-2xl border border-line bg-bg/40 p-8 text-center space-y-2">
              <p className="text-sm font-bold text-ink">
                No shade variants available for this product.
              </p>
              <p className="text-xs text-muted">
                Shade details have not been provided by the brand yet.
              </p>
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="lg:col-span-4 space-y-3">
                <div className="relative aspect-square w-full overflow-hidden rounded-2xl bg-bg border border-line/60">
                  <img
                    src={imageSrc}
                    alt={p.name}
                    className="absolute inset-0 h-full w-full object-contain p-4"
                    loading="lazy"
                    decoding="async"
                  />
                </div>
                {currentSku && (
                  <div className="rounded-2xl border border-line bg-bg/30 p-4 space-y-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="h-6 w-6 rounded-full border border-black/15 shrink-0"
                        style={{ backgroundColor: currentSku.beauty?.shadeHex ?? "#D4A57E" }}
                      />
                      <div>
                        <p className="text-sm font-extrabold text-ink">
                          {currentSku.beauty?.shadeName ?? currentSku.variantKey}
                        </p>
                        <p className="text-[11px] text-muted">
                          {[
                            currentSku.beauty?.undertone
                              ? `${currentSku.beauty.undertone} undertone`
                              : null,
                            currentSku.beauty?.finish
                              ? `${currentSku.beauty.finish} finish`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ") || "Brand shade details"}
                        </p>
                      </div>
                    </div>

                    {profileUndertone ? (
                      <div
                        className={cn(
                          "rounded-xl px-3 py-2 text-xs font-semibold flex items-center gap-1.5",
                          undertoneMatches
                            ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                            : "bg-bg text-muted border border-line"
                        )}
                      >
                        <Sparkles className="h-3.5 w-3.5 shrink-0" />
                        {undertoneMatches
                          ? `Matches your undertone (${profileUndertone})`
                          : currentUndertone
                            ? `Listed as ${currentUndertone} undertone (your profile: ${profileUndertone})`
                            : `Your saved undertone: ${profileUndertone}`}
                      </div>
                    ) : (
                      <Link
                        to="/account/me"
                        onClick={onClose}
                        className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
                      >
                        Set your undertone in Beauty Profile →
                      </Link>
                    )}
                  </div>
                )}
              </div>

              <div className="lg:col-span-8 space-y-4">
                {tabs.length > 1 && (
                  <div className="flex flex-wrap gap-2">
                    {tabs.map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setSelectedFamily(tab)}
                        className={cn(
                          "min-h-[36px] rounded-full px-3.5 text-xs font-bold transition",
                          selectedFamily === tab
                            ? "bg-[#17201B] text-white"
                            : "bg-bg text-muted hover:text-ink border border-line"
                        )}
                      >
                        {tab}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  {filteredShades.map((sk) => {
                    const selected = sk.skuCode === currentSku?.skuCode;
                    const oos = !sk.inStock || sk.available <= 0;
                    const label = sk.beauty?.shadeName ?? sk.variantKey;
                    return (
                      <div
                        key={sk.skuCode}
                        className={cn(
                          "rounded-2xl border p-3.5 transition flex items-center justify-between gap-3",
                          selected
                            ? "border-[#17201B] bg-[#17201B]/5"
                            : "border-line bg-white hover:border-ink/40"
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveSkuCode(sk.skuCode)}
                          className="flex flex-1 items-center gap-3 text-left min-h-[44px]"
                        >
                          <span
                            className="h-8 w-8 rounded-full border border-black/15 shrink-0"
                            style={{ backgroundColor: sk.beauty?.shadeHex ?? "#D4A57E" }}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-ink truncate">{label}</p>
                            <p className="text-[11px] text-muted truncate">
                              {sk.beauty?.undertone ? `${sk.beauty.undertone} undertone` : ""}
                              {sk.beauty?.undertone && sk.beauty?.finish ? " · " : ""}
                              {sk.beauty?.finish ?? ""}
                            </p>
                            <p className="text-xs font-bold text-ink mt-0.5">
                              ₹{sk.priceRupees.toLocaleString("en-IN")}
                            </p>
                          </div>
                        </button>

                        {oos ? (
                          <button
                            type="button"
                            disabled={notifyingSku === sk.skuCode}
                            onClick={() => void handleNotify(sk)}
                            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl border border-line bg-bg px-2.5 text-[11px] font-bold text-ink hover:bg-white"
                          >
                            <Bell className="h-3 w-3" />
                            {notifyingSku === sk.skuCode ? "Saving…" : "Notify me"}
                          </button>
                        ) : selected ? (
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#17201B] text-white">
                            <Check className="h-4 w-4" />
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] rounded-2xl border border-line px-5 text-xs font-bold text-ink hover:bg-bg"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!currentSku || !currentSku.inStock}
                    onClick={handleSave}
                    className="min-h-[44px] rounded-2xl bg-[#17201B] hover:bg-black disabled:opacity-50 text-white px-6 text-xs font-bold transition"
                  >
                    {currentSku && !currentSku.inStock ? "Out of stock" : "Save shade"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
