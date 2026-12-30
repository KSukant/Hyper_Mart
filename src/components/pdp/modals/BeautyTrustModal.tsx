import {
  X,
  ArrowLeft,
  ShieldCheck,
  BadgeCheck,
  FileText,
  Star,
} from "lucide-react";
import type { Product } from "@/types";
import type { PdpSelection } from "../types";

interface BeautyTrustModalProps {
  open: boolean;
  onClose: () => void;
  product: Product;
  selection: PdpSelection;
}

export function BeautyTrustModal({
  open,
  onClose,
  product: p,
  selection,
}: BeautyTrustModalProps) {
  if (!open) return null;

  const trust = p.beautyTrust;
  const claims = p.beauty?.claims ?? [];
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
                <h3 className="font-extrabold text-base text-ink">{p.name}</h3>
                <p className="text-xs text-muted mt-0.5">
                  {p.unit}
                  {selection.shade ? ` · Shade: ${selection.shade}` : ""}
                </p>
              </div>
            </div>

            <div className="space-y-6 lg:col-span-8">
              <div>
                <h2 className="text-2xl font-extrabold text-ink sm:text-3xl">
                  Sourcing & authenticity
                </h2>
                <p className="mt-1 text-xs text-muted sm:text-sm">
                  Verified brand documents, warehouse checks, and customer suitability feedback.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-line bg-bg/40 p-3.5 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                    <BadgeCheck className="h-4 w-4 text-primary" /> Authorised sourcing
                  </div>
                  <p className="text-xs text-muted">
                    {trust?.authorisedSeller
                      ? "Document on file"
                      : "Not provided by the brand yet"}
                  </p>
                </div>

                <div className="rounded-2xl border border-line bg-bg/40 p-3.5 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                    <FileText className="h-4 w-4 text-primary" /> Import / safety docs
                  </div>
                  <p className="text-xs text-muted">
                    {trust?.importLicenceOnFile
                      ? "Document on file"
                      : "Not provided by the brand yet"}
                  </p>
                </div>

                <div className="rounded-2xl border border-line bg-bg/40 p-3.5 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                    <ShieldCheck className="h-4 w-4 text-emerald-700" /> Batch QC check
                  </div>
                  <p className="text-xs text-muted">
                    {trust?.batchChecked
                      ? "HyperMart check passed"
                      : "Pending warehouse QC check"}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-line bg-white p-4 space-y-3">
                <h4 className="text-xs font-extrabold text-ink">
                  Verified brand documents ({trust?.documentCount ?? 0})
                </h4>
                {trust && trust.documents.length > 0 ? (
                  <div className="space-y-2">
                    {trust.documents.map((doc) => (
                      <div
                        key={doc.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg/30 px-3 py-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-ink">{doc.title}</p>
                          <p className="text-[11px] text-muted uppercase">{doc.docType}</p>
                        </div>
                        <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                          Document on file
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted">
                    No verified brand documents on file yet.
                  </p>
                )}
              </div>

              {claims.length > 0 && (
                <div className="rounded-2xl border border-line bg-white p-4 space-y-2">
                  <h4 className="text-xs font-extrabold text-ink">Product claims</h4>
                  <div className="flex flex-wrap gap-2">
                    {claims.map((c) => (
                      <span
                        key={c.key}
                        className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg/40 px-3 py-1 text-xs font-semibold text-ink"
                      >
                        {c.label}
                        <span className="text-[10px] font-bold text-muted">
                          · {c.source === "document" ? "Document on file" : "Brand claim"}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-2xl border border-line bg-white p-4 space-y-2">
                <h4 className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                  <Star className="h-4 w-4 text-amber-500" /> Verified feedback ({trust?.reviewCount ?? 0})
                </h4>
                {trust && trust.recentReviews.length > 0 ? (
                  <div className="space-y-2">
                    {trust.recentReviews.map((rev, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-line bg-bg/30 p-3 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-ink capitalize">
                            {rev.suitedResult.replace(/_/g, " ")}
                          </span>
                          <span className="text-[11px] text-muted">
                            {new Date(rev.createdAt).toLocaleDateString("en-IN", {
                              timeZone: "Asia/Kolkata",
                            })}
                          </span>
                        </div>
                        {rev.note && <p className="text-muted">{rev.note}</p>}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted">
                    No customer reviews recorded for this product yet.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
