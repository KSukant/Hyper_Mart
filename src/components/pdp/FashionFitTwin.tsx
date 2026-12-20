import { useEffect, useState } from "react";
import { Palette, Ruler, Sparkles } from "lucide-react";
import type { Product } from "@/types";
import {
  getFitTwinApi,
  getProductInsightsApi,
  type FitTwinData,
  type ProductInsightsData,
} from "@/lib/api/batch4";
import { ProfileInvite } from "./ProfileInvite";
import { useAuth } from "@/store";

export function FashionFitTwin({ product }: { product: Product }) {
  const customer = useAuth((s) => s.customer);
  const [insights, setInsights] = useState<ProductInsightsData | null>(null);
  const [fitTwin, setFitTwin] = useState<FitTwinData | null>(null);

  useEffect(() => {
    let alive = true;
    void getProductInsightsApi(product.slug).then((res) => {
      if (alive && res.ok) setInsights(res.data);
    });
    if (customer) {
      void getFitTwinApi(product.slug).then((res) => {
        if (alive && res.ok) setFitTwin(res.data);
      });
    }
    return () => {
      alive = false;
    };
  }, [product.slug, customer]);

  const trueToSizePct = insights?.summary?.trueToSizePct as number | null | undefined;
  const colourMatchPct = insights?.summary?.colourMatchPct as number | null | undefined;
  const colourN = Number(insights?.summary?.colourN ?? 0);

  return (
    <section
      aria-label="Fit Twin and Colour Truth"
      className="rounded-3xl border border-line/80 bg-white p-5 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Ruler className="h-4 w-4 text-primary" />
          <h3 className="text-base font-extrabold text-ink">Fit Twin &amp; Colour Truth</h3>
        </div>
        {insights && (
          <span className="text-[11px] font-semibold text-muted">
            {insights.enoughData ? `${insights.n} verified buyers` : "Collecting fit data"}
          </span>
        )}
      </div>

      {fitTwin?.hasProfile ? (
        <div className="rounded-2xl border border-primary/25 bg-primary-tint/50 p-3.5 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-ink">
              <Sparkles className="h-4 w-4 text-primary" />
              {fitTwin.recommendedSize
                ? `Recommended size: ${fitTwin.recommendedSize}`
                : "Fit Twin active"}
            </span>
            {fitTwin.peerCount > 0 && (
              <span className="text-[11px] font-semibold text-primary">
                {fitTwin.peerCount} similar height
              </span>
            )}
          </div>
          <p className="text-xs text-muted">{fitTwin.reason}</p>
        </div>
      ) : (
        <ProfileInvite domain="fit" />
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-line/70 bg-bg/50 p-3 space-y-1.5">
          <p className="text-xs font-bold text-ink">True to size</p>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white border border-line">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${trueToSizePct ?? 0}%` }}
            />
          </div>
          <p className="text-[11px] text-muted">
            {trueToSizePct != null
              ? `${trueToSizePct}% said it fits true to size`
              : "Need 5+ fit ratings"}
          </p>
        </div>

        <div className="rounded-2xl border border-line/70 bg-bg/50 p-3 space-y-1.5">
          <p className="inline-flex items-center gap-1 text-xs font-bold text-ink">
            <Palette className="h-3.5 w-3.5 text-primary" /> Colour truth
          </p>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white border border-line">
            <div
              className="h-full rounded-full bg-emerald-600 transition-all"
              style={{ width: `${colourMatchPct ?? 0}%` }}
            />
          </div>
          <p className="text-[11px] text-muted">
            {colourMatchPct != null
              ? `${colourMatchPct}% matched photos (${colourN} rated)`
              : "Collecting colour accuracy"}
          </p>
        </div>
      </div>
    </section>
  );
}
