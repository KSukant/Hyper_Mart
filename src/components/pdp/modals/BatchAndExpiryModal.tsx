import {
  X,
  ArrowLeft,
  Calendar,
  Clock,
  ShieldCheck,
  Thermometer,
} from "lucide-react";
import type { Product } from "@/types";
import type { PdpSelection } from "../types";

interface BatchAndExpiryModalProps {
  open: boolean;
  onClose: () => void;
  product: Product;
  selection: PdpSelection;
}

export function BatchAndExpiryModal({
  open,
  onClose,
  product: p,
  selection,
}: BatchAndExpiryModalProps) {
  if (!open) return null;

  const bi = p.beautyBatchInfo;
  const paoMonths = bi?.paoMonths ?? p.beauty?.paoMonths ?? null;
  const imageSrc = p.images[0]?.src ?? "/images/placeholder.jpg";

  const formatDate = (iso: string | null | undefined) => {
    if (!iso) return "Not provided by the brand yet";
    return new Date(iso).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    });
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

        <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8">
          <div className="grid gap-8 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-4">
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
                <p className="text-xs text-muted mt-0.5">
                  {p.unit}
                  {selection.shade ? ` · Shade: ${selection.shade}` : ""}
                </p>
              </div>
            </div>

            <div className="space-y-6 lg:col-span-8">
              <div>
                <h2 className="text-2xl font-extrabold text-ink sm:text-3xl">
                  Batch and expiry
                </h2>
                <p className="mt-1 text-xs text-muted sm:text-sm">
                  Live warehouse batch & shelf-life records for this product.
                </p>
              </div>

              {!bi || bi.sellableBatchCount === 0 || !bi.earliestBatchNo ? (
                <div className="rounded-2xl border border-line bg-bg/40 p-6 space-y-2">
                  <p className="text-sm font-bold text-ink">
                    Batch details will be assigned when packed from our warehouse.
                  </p>
                  <p className="text-xs text-muted">
                    {bi?.minShelfLifeDays
                      ? `We only ship beauty batches with at least ${bi.minShelfLifeDays} days of shelf life remaining.`
                      : "Every batch is checked for shelf life before dispatch."}
                  </p>
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border border-line bg-white p-4 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-muted">
                      <Calendar className="h-4 w-4 text-primary" /> Earliest sellable batch
                    </div>
                    <p className="text-lg font-extrabold text-ink">{bi.earliestBatchNo}</p>
                    <p className="text-xs text-muted">
                      {bi.sellableBatchCount} sellable batch{bi.sellableBatchCount === 1 ? "" : "es"} in warehouse
                    </p>
                  </div>

                  <div className="rounded-2xl border border-line bg-white p-4 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-muted">
                      <Clock className="h-4 w-4 text-primary" /> Best before / expiry
                    </div>
                    <p className="text-lg font-extrabold text-ink">
                      {formatDate(bi.earliestExpiry)}
                    </p>
                    <p className="text-xs text-muted">
                      Minimum {bi.minShelfLifeDays}-day shelf life enforced at pack
                    </p>
                  </div>

                  <div className="rounded-2xl border border-line bg-white p-4 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-muted">
                      <ShieldCheck className="h-4 w-4 text-emerald-700" /> Seal & QC check
                    </div>
                    {bi.lastQcCheck ? (
                      <>
                        <p className="text-sm font-extrabold text-emerald-800">
                          {bi.sealChecked ? "Seal checked · Passed" : "QC check recorded"}
                        </p>
                        <p className="text-xs text-muted">
                          Checked on {formatDate(bi.lastQcCheck.checkedAt)} · HyperMart check
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-muted">
                        Warehouse QC check has not been recorded yet for this batch.
                      </p>
                    )}
                  </div>

                  <div className="rounded-2xl border border-line bg-white p-4 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-muted">
                      <Thermometer className="h-4 w-4 text-primary" /> Period after opening (PAO)
                    </div>
                    <p className="text-sm font-extrabold text-ink">
                      {paoMonths ? `${paoMonths} months after opening` : "Not provided by the brand yet"}
                    </p>
                    {p.handling.includes("heat_sensitive") && (
                      <p className="text-xs text-amber-800 font-semibold">
                        Heat-sensitive: stored & shipped in insulated cool transport.
                      </p>
                    )}
                  </div>
                </div>
              )}

              <div className="flex justify-end border-t border-line pt-4">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] rounded-2xl bg-[#17201B] hover:bg-black text-white px-6 text-xs font-bold transition"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
