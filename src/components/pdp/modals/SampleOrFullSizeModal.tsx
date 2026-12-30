import { useEffect, useMemo, useState } from "react";
import { X, ArrowLeft, Check, Sparkles } from "lucide-react";
import type { Product } from "@/types";
import type { BeautyProductSkuItem } from "@/lib/api/beautyReal";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import type { PdpSelection } from "../types";

interface SampleOrFullSizeModalProps {
  open: boolean;
  onClose: () => void;
  product: Product;
  selection: PdpSelection;
  onSelectFormat: (
    format: "sample" | "mini" | "full",
    qty: number,
    skuCode?: string,
    variantKey?: string
  ) => void;
}

export function SampleOrFullSizeModal({
  open,
  onClose,
  product: p,
  selection,
  onSelectFormat,
}: SampleOrFullSizeModalProps) {
  const [qtyBySku, setQtyBySku] = useState<Record<string, number>>({});

  const matchingSkus = useMemo<BeautyProductSkuItem[]>(() => {
    const all = p.beautySkus ?? [];
    if (!selection.shade) return all;
    const sameShade = all.filter(
      (sk) =>
        sk.beauty?.shadeName === selection.shade ||
        sk.variantKey === selection.shade
    );
    return sameShade.length > 0 ? sameShade : all;
  }, [p.beautySkus, selection.shade]);

  const [selectedSkuCode, setSelectedSkuCode] = useState<string>(
    matchingSkus[0]?.skuCode ?? ""
  );

  useEffect(() => {
    if (open) {
      setSelectedSkuCode(matchingSkus[0]?.skuCode ?? "");
    }
  }, [open, matchingSkus]);

  if (!open) return null;

  const imageSrc = p.images[0]?.src ?? "/images/placeholder.jpg";
  const hasSampleOrMini = matchingSkus.some(
    (sk) => sk.beauty?.format === "sample" || sk.beauty?.format === "mini"
  );

  const handleChoose = (sk: BeautyProductSkuItem) => {
    const fmt = sk.beauty?.format ?? "full";
    const qty = qtyBySku[sk.skuCode] ?? 1;
    onSelectFormat(fmt, qty, sk.skuCode, sk.variantKey);
    toast(`Added ${qty} × ${sk.skuName || sk.variantKey} to bag`);
    onClose();
  };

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
              Choose sample or full size
            </h2>
            <p className="mt-1 text-xs text-muted sm:text-sm">
              Compare available pack sizes for {p.name}.
            </p>
          </div>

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
              <div>
                <h3 className="font-extrabold text-sm text-ink">{p.name}</h3>
                {selection.shade && (
                  <p className="text-xs text-muted mt-0.5">Shade: {selection.shade}</p>
                )}
              </div>
            </div>

            <div className="lg:col-span-8 space-y-4">
              {matchingSkus.length === 0 ? (
                <div className="rounded-2xl border border-line bg-bg/40 p-6 text-center space-y-2">
                  <p className="text-sm font-bold text-ink">
                    Only the standard pack ({p.unit}) is listed right now.
                  </p>
                  <p className="text-xs text-muted">
                    Sample or mini sizes are not available for this product yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectFormat("full", 1);
                      onClose();
                    }}
                    className="mt-2 min-h-[44px] rounded-2xl bg-[#17201B] text-white px-6 text-xs font-bold"
                  >
                    Add {p.unit} — ₹{p.price.toLocaleString("en-IN")}
                  </button>
                </div>
              ) : (
                <>
                  {!hasSampleOrMini && (
                    <div className="rounded-2xl border border-line bg-bg/40 px-4 py-3 text-xs text-muted">
                      Sample or mini sizes are not available for this product yet.
                    </div>
                  )}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {matchingSkus.map((sk) => {
                      const fmt = sk.beauty?.format ?? "full";
                      const packLabel =
                        sk.beauty?.packSize && sk.beauty?.packUnit
                          ? `${sk.beauty.packSize} ${sk.beauty.packUnit}`
                          : sk.skuName || sk.variantKey;
                      const qty = qtyBySku[sk.skuCode] ?? 1;
                      const isSelected = sk.skuCode === selectedSkuCode;
                      return (
                        <div
                          key={sk.skuCode}
                          onClick={() => setSelectedSkuCode(sk.skuCode)}
                          className={cn(
                            "rounded-2xl border p-4 space-y-3 cursor-pointer transition",
                            isSelected
                              ? "border-[#17201B] bg-[#17201B]/5"
                              : "border-line bg-white hover:border-ink/40"
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="inline-block rounded-full bg-bg border border-line px-2.5 py-0.5 text-[10px] font-bold uppercase text-ink">
                                {fmt === "sample"
                                  ? "Sample"
                                  : fmt === "mini"
                                    ? "Mini"
                                    : "Full size"}
                              </span>
                              <h4 className="mt-1.5 text-sm font-extrabold text-ink">
                                {packLabel}
                              </h4>
                              {sk.beauty?.shadeName && (
                                <p className="text-[11px] text-muted">
                                  Shade: {sk.beauty.shadeName}
                                </p>
                              )}
                            </div>
                            {isSelected && (
                              <span className="grid h-6 w-6 place-items-center rounded-full bg-[#17201B] text-white">
                                <Check className="h-3.5 w-3.5" />
                              </span>
                            )}
                          </div>

                          <div className="flex items-baseline gap-2">
                            <span className="text-lg font-extrabold text-ink">
                              ₹{sk.priceRupees.toLocaleString("en-IN")}
                            </span>
                            {sk.mrpRupees > sk.priceRupees && (
                              <span className="text-xs text-muted line-through">
                                ₹{sk.mrpRupees.toLocaleString("en-IN")}
                              </span>
                            )}
                          </div>

                          {fmt === "sample" && (
                            <p className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 rounded-xl px-2.5 py-1.5">
                              <Sparkles className="h-3.5 w-3.5 shrink-0" />
                              Delivered sample earns a credit towards the full size.
                            </p>
                          )}

                          <div className="flex items-center justify-between gap-2 pt-1">
                            <div className="flex items-center rounded-xl border border-line bg-white">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setQtyBySku((prev) => ({
                                    ...prev,
                                    [sk.skuCode]: Math.max(1, qty - 1),
                                  }));
                                }}
                                className="h-9 w-9 text-sm font-bold text-ink"
                                aria-label="Decrease quantity"
                              >
                                −
                              </button>
                              <span className="w-7 text-center text-xs font-bold">{qty}</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setQtyBySku((prev) => ({
                                    ...prev,
                                    [sk.skuCode]: Math.min(p.maxQtyPerOrder || 5, qty + 1),
                                  }));
                                }}
                                className="h-9 w-9 text-sm font-bold text-ink"
                                aria-label="Increase quantity"
                              >
                                +
                              </button>
                            </div>

                            <button
                              type="button"
                              disabled={!sk.inStock || sk.available <= 0}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleChoose(sk);
                              }}
                              className="min-h-[44px] flex-1 rounded-xl bg-[#17201B] hover:bg-black disabled:opacity-50 text-white px-4 text-xs font-bold transition"
                            >
                              {!sk.inStock || sk.available <= 0 ? "Out of stock" : "Add to bag"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
