import { useEffect, useState } from "react";
import { CheckCircle2, Sparkles } from "lucide-react";
import type { Product } from "@/types";
import { Link } from "react-router";
import {
  getMyRoutineApi,
  getProductInsightsApi,
  saveMyRoutineApi,
  useMeProfileStore,
  type ProductInsightsData,
} from "@/lib/api/batch4";
import { toast } from "@/components/ui/primitives";
import { ProfileInvite } from "./ProfileInvite";
import { useAuth } from "@/store";

const SKIN_LABELS: Record<string, string> = {
  oily: "Oily",
  dry: "Dry",
  combination: "Combination",
  normal: "Normal",
  sensitive: "Sensitive",
};

const REASON_LABELS: Record<string, string> = {
  gentle: "Gentle formula",
  broke_me_out: "Broke some out",
  absorbed_fast: "Absorbed fast",
  hydrating: "Hydrating",
  strong_scent: "Strong scent",
  shade_matched: "Shade matched",
  lasted_well: "Lasted well",
};

export function BeautyPeopleLikeYou({ product }: { product: Product }) {
  const customer = useAuth((s) => s.customer);
  const profile = useMeProfileStore((s) => s.profile);
  const fetchProfile = useMeProfileStore((s) => s.fetchProfile);
  const [insights, setInsights] = useState<ProductInsightsData | null>(null);

  useEffect(() => {
    if (customer && !profile) void fetchProfile();
  }, [customer, profile, fetchProfile]);

  useEffect(() => {
    let alive = true;
    void getProductInsightsApi(product.slug).then((res) => {
      if (alive && res.ok) setInsights(res.data);
    });
    return () => {
      alive = false;
    };
  }, [product.slug]);

  const skinType = profile?.beauty?.skin_type;
  const undertone = profile?.beauty?.my_shade?.undertone;
  const bySkin = (insights?.segments?.bySkinType ?? {}) as Record<
    string,
    { n: number; enoughData: boolean; suitedPct: number | null }
  >;
  const byUndertone = (insights?.segments?.byUndertone ?? {}) as Record<
    string,
    { n: number; enoughData: boolean; perfectPct: number | null }
  >;
  const topReasons = ((insights?.summary?.topReasons ?? []) as Array<{
    code?: string;
    label?: string;
    tag?: string;
    count: number;
  }>).slice(0, 4);

  const skinSegment = skinType ? bySkin[skinType] : undefined;
  const undertoneSegment = undertone ? byUndertone[undertone] : undefined;
  const beautyAttr = product.attrs.department === "beauty" ? product.attrs : null;
  const attrMatchesSkin =
    skinType && beautyAttr?.skinTypes?.some((s) => s.toLowerCase() === skinType.toLowerCase());

  return (
    <section
      aria-label="People like you"
      className="rounded-3xl border border-[#ECB5C7] bg-[#FFF7FA] p-5 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#9C2F55]" />
          <h3 className="text-base font-extrabold text-[#4F182C]">People like you</h3>
        </div>
        {insights && (
          <span className="text-[11px] font-semibold text-[#9C2F55]">
            {insights.enoughData
              ? `Based on ${insights.n} verified buyers`
              : "Still collecting feedback"}
          </span>
        )}
      </div>

      {skinType ? (
        <div className="rounded-2xl border border-[#ECB5C7] bg-white p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#4F182C]">
              <CheckCircle2 className="h-4 w-4 text-[#9C2F55]" />
              Your fit ({SKIN_LABELS[skinType] ?? skinType} skin)
            </span>
            {skinSegment?.enoughData && skinSegment.suitedPct !== null ? (
              <span className="rounded-full bg-[#FDE8EC] px-2.5 py-0.5 text-xs font-extrabold text-[#9C2F55]">
                {skinSegment.suitedPct}% suited
              </span>
            ) : attrMatchesSkin ? (
              <span className="rounded-full bg-[#FDE8EC] px-2.5 py-0.5 text-xs font-bold text-[#9C2F55]">
                Formulated for {SKIN_LABELS[skinType] ?? skinType}
              </span>
            ) : null}
          </div>
          {undertone && (
            <p className="text-xs text-[#6B4A57]">
              Undertone check ({undertone}):{" "}
              {undertoneSegment?.enoughData && undertoneSegment.perfectPct !== null
                ? `${undertoneSegment.perfectPct}% with ${undertone} undertone liked this`
                : "collecting more undertone feedback"}
            </p>
          )}
        </div>
      ) : (
        <ProfileInvite domain="beauty" />
      )}

      <div className="space-y-2">
        {Object.entries(SKIN_LABELS).map(([key, label]) => {
          const seg = bySkin[key];
          if (!seg?.enoughData || seg.suitedPct === null) return null;
          const pct = seg.suitedPct;
          return (
            <div key={key} className="flex items-center gap-3 text-xs">
              <span className="w-24 shrink-0 font-semibold text-[#4F182C]">{label}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-white border border-[#ECB5C7]/70">
                <div
                  className="h-full rounded-full bg-[#9C2F55] transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="w-24 text-right text-[11px] font-semibold text-[#6B4A57]">
                {pct}% ({seg.n})
              </span>
            </div>
          );
        })}
      </div>

      {topReasons.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {topReasons.map((r) => {
            const key = r.code ?? r.tag ?? "reason";
            const text = r.label ?? REASON_LABELS[key] ?? key.replace(/_/g, " ");
            return (
              <span
                key={key}
                className="rounded-full border border-[#ECB5C7] bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#4F182C]"
              >
                {text} ({r.count})
              </span>
            );
          })}
        </div>
      )}

      {customer && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#ECB5C7]/60 text-xs">
          <div className="flex items-center gap-2">
            {(["AM", "PM"] as const).map((period) => (
              <button
                key={period}
                type="button"
                onClick={async () => {
                  const cur = await getMyRoutineApi();
                  const base = cur.ok
                    ? cur.data
                    : { amSteps: [], pmSteps: [], autoOrder: false };
                  const ings = beautyAttr?.keyIngredients ?? [];
                  const newStep = {
                    slot: "Serum",
                    productSlug: product.slug,
                    productName: product.name,
                    activeIngredients: ings,
                    openedAt: new Date().toISOString().slice(0, 10),
                    estDays: 45,
                  };
                  const saved = await saveMyRoutineApi({
                    amSteps: period === "AM" ? [...base.amSteps, newStep] : base.amSteps,
                    pmSteps: period === "PM" ? [...base.pmSteps, newStep] : base.pmSteps,
                    autoOrder: base.autoOrder,
                  });
                  toast(saved.ok ? `Added to ${period} routine` : saved.error.message);
                }}
                className="rounded-xl border border-[#ECB5C7] bg-white px-2.5 py-1 text-[11px] font-bold text-[#9C2F55] hover:bg-[#FDE8EC]"
              >
                + {period} routine
              </button>
            ))}
          </div>
          <Link to="/account/routine" className="text-[11px] font-bold text-[#9C2F55] hover:underline">
            View routine
          </Link>
        </div>
      )}
    </section>
  );
}
