import { ChevronRight, Sparkles } from "lucide-react";
import type { Product } from "@/types";
import type { StockInfo } from "@/lib/catalog";
import type { PdpSelection } from "./types";
import { useDomainTheme } from "./DomainThemeProvider";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/cn";
import {
  getProducePieceCount,
  calculateProducePrice,
  getRipenessDetails,
  getGradeDetails,
} from "@/lib/groceryDescriptions";
import { formatRipenessLabel, formatWeightGrams } from "@/lib/labels";

interface DomainPanelProps {
  product: Product;
  domain: "food" | "fashion" | "electronics" | "beauty";
  selection: PdpSelection;
  qty: number;
  stock: StockInfo;
  availableQty: number;
  policy: { label: string; conditions: string[] };
  // Modal openers
  onOpenFreshness?: () => void;
  onOpenWeighing?: () => void;
  onOpenShelfLife?: () => void;
  onOpenSubstitution?: () => void;
  onOpenSubscribe?: () => void;
  onOpenFit?: () => void;
  onOpenMatrix?: () => void;
  onOpenRental?: () => void;
  onOpenSuitability?: () => void;
  onOpenCompatibility?: () => void;
  onOpenHomeFit?: () => void;
  onOpenWarranty?: () => void;
  onOpenRepair?: () => void;
  onOpenOwnership?: () => void;
  onOpenBeautyTrust?: () => void;
  onOpenIngredients?: () => void;
  onOpenShade?: () => void;
  onOpenSample?: () => void;
  onOpenRoutine?: () => void;
  onOpenBatchExpiry?: () => void;
  onOpenBeautyDelivery?: () => void;
  isAccordion?: boolean;
}

export function DomainPanel({
  product,
  domain,
  selection,
  qty,
  stock,
  availableQty,
  policy,
  onOpenFreshness,
  onOpenWeighing,
  onOpenShelfLife,
  onOpenSubstitution,
  onOpenSubscribe,
  onOpenFit,
  onOpenMatrix,
  onOpenRental,
  onOpenSuitability,
  onOpenCompatibility,
  onOpenHomeFit,
  onOpenWarranty,
  onOpenRepair,
  onOpenOwnership,
  onOpenBeautyTrust,
  onOpenIngredients,
  onOpenShade,
  onOpenSample,
  onOpenRoutine,
  onOpenBatchExpiry,
  onOpenBeautyDelivery,
  isAccordion = false,
}: DomainPanelProps) {
  const { theme } = useDomainTheme();
  const a = product.attrs;

  // Domain Panel Title
  const panelTitles: Record<typeof domain, string> = {
    food: "Freshness & Delivery",
    fashion: "Fit & Fabric",
    electronics: "Fit, Compatibility & Support",
    beauty: "Trust & Suitability",
  };

  // Build rows per domain
  interface RowDef {
    label: string;
    value: string;
    onClick?: () => void;
    isLink?: boolean;
  }

  const rows: RowDef[] = [];

  const isFood = domain === "food" && a.department === "food";
  const foodKg = selection.kg ?? 1;
  const foodGrams = Math.round(foodKg * 1000);
  const foodPricing = calculateProducePrice(product, selection.grade, foodKg, 1);
  const foodPieceCount = getProducePieceCount(product, foodKg, 1);

  if (isFood) {
    // 1. Grade (ONLY if product has grades)
    if (a.grades && a.grades.length > 0) {
      const activeGrade = selection.grade ?? a.grades[0].grade;
      const gObj = a.grades.find((g) => g.grade === activeGrade);
      rows.push({
        label: "Quality Grade",
        value: `Grade ${activeGrade} · ${gObj?.note ?? "Graded before packing"}`,
        onClick: onOpenFreshness,
      });
    }

    // 2. Ripeness (ONLY if product has ripeness options)
    if (a.ripenessOptions && a.ripenessOptions.length > 0) {
      const activeRipeness = (selection.ripeness ?? a.ripenessOptions[0]) as "raw" | "ready_to_eat" | "very_ripe";
      const rDetails = getRipenessDetails(product, activeRipeness);
      rows.push({
        label: "Ripeness",
        value: `${rDetails.title} · ${rDetails.badge}`,
        onClick: onOpenFreshness,
      });
    }

    // 3. Estimated total & Piece count
    if (a.soldByWeight) {
      rows.push({
        label: "Estimated total",
        value: `~ ${formatWeightGrams(foodGrams)} (${foodPieceCount}) · ${formatINR(foodPricing.estimatedTotal)}`,
        onClick: onOpenWeighing,
      });
    } else {
      rows.push({
        label: "Quantity",
        value: `${qty} × ${product.unit || "unit"} · ${formatINR(foodPricing.estimatedTotal)}`,
        onClick: onOpenWeighing,
      });
    }

    // 4. Remaining shelf life
    rows.push({
      label: "Remaining shelf life",
      value: a.minRemainingShelfLifeDays
        ? `At least ${a.minRemainingShelfLifeDays} days guaranteed on arrival`
        : a.shelfLifeDays
        ? `${a.shelfLifeDays} days total shelf life`
        : "Standard freshness guarantee",
      onClick: onOpenShelfLife,
    });

    // 5. Cold-chain delivery
    rows.push({
      label: "Cold-chain delivery",
      value:
        a.storage === "chilled"
          ? "0°C to 4°C active chilled transit"
          : a.storage === "frozen"
          ? "-18°C frozen insulated transit"
          : "Ambient temperature monitored dispatch",
      onClick: onOpenShelfLife,
    });

    // 6. Substitution preference
    if (a.substitutable) {
      rows.push({
        label: "Substitution preference",
        value:
          selection.substitution === "ask"
            ? "Call me before substituting"
            : selection.substitution === "similar"
            ? "Auto-substitute closest match"
            : "Do not substitute — refund item",
        onClick: onOpenSubstitution,
      });
    }

    // 7. Subscribe and repeat
    if (a.subscribable) {
      rows.push({
        label: "Subscribe & save",
        value: "Save 5% on recurring weekly deliveries · Pause anytime",
        onClick: onOpenSubscribe,
        isLink: true,
      });
    }
  } else if (domain === "fashion" && a.department === "fashion") {
    // 1. Fabric and feel
    rows.push({
      label: "Fabric and feel",
      value: a.fabric
        ? `${a.fabric} · ${a.feel?.softness ?? "Soft"}, ${a.feel?.stretch ?? "Low"} stretch`
        : "Not provided",
      onClick: onOpenFit,
    });

    // 2. Size and fit (shows measurements of selected size, NO Colour row)
    const currentSize = selection.size ?? a.sizes[0] ?? "L";
    const chartRow = a.sizeChart?.find((r) => r.size === currentSize);
    let sizeMeasurementStr = `Size ${currentSize}`;
    if (chartRow) {
      if (chartRow.chest && chartRow.length) {
        sizeMeasurementStr = `Size ${currentSize}: Chest ${chartRow.chest} cm · Length ${chartRow.length} cm`;
      } else if (chartRow.waist && chartRow.hip) {
        sizeMeasurementStr = `Size ${currentSize}: Waist ${chartRow.waist} cm · Hip ${chartRow.hip} cm`;
      } else if (chartRow.sareeLengthM) {
        sizeMeasurementStr = `Saree ${chartRow.sareeLengthM} m · Blouse ${chartRow.blousePieceM} m`;
      }
    }
    rows.push({
      label: "Size and fit",
      value: sizeMeasurementStr,
      onClick: onOpenFit,
    });

    // 3. Fit
    rows.push({
      label: "Fit",
      value: a.fit ? `${a.fit} fit` : "Not provided",
      onClick: onOpenFit,
    });

    // 4. Availability
    rows.push({
      label: "Availability",
      value:
        stock.status === "in_stock"
          ? "In stock in Coimbatore fulfilment center"
          : stock.status === "low"
          ? `Only ${availableQty} units left in stock`
          : "Currently out of stock",
      onClick: onOpenMatrix,
    });

    // 5. Rent this item (show only if rentable or not provided)
    rows.push({
      label: "Rent this item",
      value: a.rentable
        ? `₹ ${a.rentable.perDay}/day · ₹ ${a.rentable.deposit} deposit (min ${a.rentable.minDays} days)`
        : "Not available for rental",
      onClick: a.rentable ? onOpenRental : undefined,
    });

    // 6. Returns and exchanges
    rows.push({
      label: "Returns and exchanges",
      value: policy.label
        ? `${policy.label} · ${policy.conditions?.[0] ?? "Original tags required"}`
        : "Not provided",
      onClick: onOpenFit,
    });
  } else if (domain === "electronics" && a.department === "electronics") {
    // 1. Best for
    rows.push({
      label: "Best for",
      value:
        a.bestFor?.map((b) => b.useCase[0].toUpperCase() + b.useCase.slice(1)).join(", ") ||
        "Productivity, office & study",
      onClick: onOpenSuitability,
    });

    // 2. Compatibility
    rows.push({
      label: "Compatibility",
      value: a.compatibleModels?.length
        ? `${a.compatibleModels.length} verified compatible systems`
        : "Standard universal compatibility",
      onClick: onOpenCompatibility,
    });

    // 3. Home fit
    rows.push({
      label: "Home fit",
      value: a.productDimensionsCm
        ? `${a.productDimensionsCm.w} × ${a.productDimensionsCm.h} × ${a.productDimensionsCm.d} cm`
        : "Standard footprint",
      onClick: onOpenHomeFit,
    });

    // 4. Delivery and installation
    rows.push({
      label: "Delivery and installation",
      value: a.installation?.required
        ? `Installation available (₹ ${a.installation.fee})`
        : "Standard plug-and-play delivery",
      onClick: onOpenRepair,
    });

    // 5. Warranty
    rows.push({
      label: "Warranty",
      value: a.warranty
        ? `${a.warranty.months} months ${a.warranty.provider} warranty`
        : "Not provided",
      onClick: onOpenWarranty,
    });

    // 6. Support
    rows.push({
      label: "Support",
      value: "HyperMart direct support & authorized brand service",
      onClick: onOpenRepair,
    });

    // 7. Ownership
    rows.push({
      label: "Ownership",
      value: a.serialTracked
        ? "Serial-tracked unit · GST invoice provided"
        : "Brand warranty & invoice provided",
      onClick: onOpenOwnership,
    });
  } else if (domain === "beauty" && a.department === "beauty") {
    // 1. Trust and authenticity
    rows.push({
      label: "Trust and authenticity",
      value: "100% genuine · Direct brand procurement with verified batch",
      onClick: onOpenBeautyTrust,
    });

    // 2. Ingredients and safety
    rows.push({
      label: "Ingredients and safety",
      value: a.keyIngredients?.length
        ? a.keyIngredients.slice(0, 3).join(", ")
        : a.ingredients
        ? a.ingredients.slice(0, 50) + "..."
        : "Not provided",
      onClick: onOpenIngredients,
    });

    // 3. Shade and preview
    rows.push({
      label: "Shade and preview",
      value: a.shades?.length
        ? `${a.shades.length} shades available · Undertone guide`
        : "Single universal shade",
      onClick: onOpenShade,
    });

    // 4. Sample or full size
    rows.push({
      label: "Sample or full size",
      value: a.sampleProductId
        ? "Mini trial size available"
        : a.fullSizeProductId
        ? "Full retail size bottle available"
        : "Full retail size pack",
      onClick: onOpenSample,
    });

    // 5. My Beauty Routine
    rows.push({
      label: "My Beauty Routine",
      value: a.usage
        ? `${a.usage.frequency} · Step: ${a.usage.order ?? "Daily skincare"}`
        : "Not provided",
      onClick: onOpenRoutine,
    });

    // 6. Batch and expiry
    rows.push({
      label: "Batch and expiry",
      value: stock.batch
        ? `Batch ${stock.batch.batchNo} · Exp ${formatDate(stock.batch.expiryDate)}`
        : a.periodAfterOpeningMonths
        ? `Use within ${a.periodAfterOpeningMonths} months of opening`
        : "Not provided",
      onClick: onOpenBatchExpiry,
    });

    // 7. Delivery conditions
    rows.push({
      label: "Delivery conditions",
      value: a.heatSensitive
        ? "Temperature-controlled cold-chain transit"
        : "Ambient sealed retail dispatch",
      onClick: onOpenBeautyDelivery,
    });
  }

  const content = (
    <div className={cn(isAccordion ? "space-y-1.5" : "grid grid-cols-1 sm:grid-cols-2 gap-2.5")}>
      {rows.map((row, idx) => (
        <button
          key={idx}
          type="button"
          onClick={row.onClick}
          className="group w-full p-3.5 text-left transition-all rounded-2xl border bg-white hover:shadow-xs flex flex-col justify-between gap-2 cursor-pointer"
          style={{ borderColor: theme.cardBorder }}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span
              className="text-[10px] font-extrabold uppercase tracking-wider"
              style={{ color: theme.primaryColor }}
            >
              {row.label}
            </span>
            <span
              className="inline-flex items-center gap-0.5 text-[11px] font-bold group-hover:underline shrink-0"
              style={{ color: theme.primaryColor }}
            >
              <span>View details</span>
              <ChevronRight className="h-3 w-3" strokeWidth={2} />
            </span>
          </div>
          <span className="block text-xs font-semibold text-ink leading-snug">
            {row.value}
          </span>
        </button>
      ))}
    </div>
  );

  if (isAccordion) {
    return (
      <details className="group rounded-2xl border border-neutral-200 bg-white overflow-hidden shadow-xs">
        <summary className="flex cursor-pointer items-center justify-between p-4 font-bold text-ink hover:bg-neutral-50 list-none">
          <div className="flex items-center gap-2">
            <div className="h-3 w-1 rounded-full bg-brand-700" />
            <span className="text-sm font-extrabold">{panelTitles[domain]}</span>
          </div>
          <ChevronRight className="h-4 w-4 text-muted transition-transform duration-200 group-open:rotate-90" />
        </summary>
        {isFood && (
          <div className="px-4 py-2.5 bg-[#F6FAF3] border-t border-b border-[#DCEDD2] space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase font-extrabold text-[#1B4D20] tracking-wider">
                Selected
              </span>
              <span className="rounded-full bg-white border border-[#BFDFAB] px-2.5 py-0.5 text-[11px] font-black text-[#14532D]">
                {[
                  selection.grade ? `Grade ${selection.grade}` : (a.grades?.[0] ? `Grade ${a.grades[0].grade}` : null),
                  selection.ripeness ? formatRipenessLabel(selection.ripeness) : null,
                  a.soldByWeight ? formatWeightGrams(foodGrams) : `${qty} item${qty > 1 ? "s" : ""}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            <div className="flex items-center justify-between pt-1 border-t border-[#DFEED6] text-xs">
              <span className="font-extrabold text-neutral-800">Estimated Total:</span>
              <span className="font-black text-sm text-[#085A2E] tabular">{formatINR(foodPricing.estimatedTotal)}</span>
            </div>
          </div>
        )}
        <div className="p-4 pt-1 border-t border-neutral-100">{content}</div>
      </details>
    );
  }

  return (
    <aside
      aria-label={panelTitles[domain]}
      className="relative rounded-3xl border bg-white shadow-xs overflow-hidden flex flex-col"
      style={{ borderColor: theme.cardBorder }}
    >
      {/* Domain Panel Top Accent Line */}
      <div className="h-1.5 w-full shrink-0" style={{ backgroundColor: theme.primaryColor }} />

      {/* Header */}
      <div className="px-5 py-3.5 border-b shrink-0 flex items-center justify-between" style={{ borderColor: theme.cardBorder }}>
        <h2 className="text-sm font-extrabold text-ink tracking-tight">
          {panelTitles[domain]}
        </h2>
        <span
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold"
          style={{ backgroundColor: theme.tintBg, color: theme.primaryColor }}
        >
          <Sparkles className="h-3 w-3" />
          {isFood ? "Graded Fresh" : theme.label}
        </span>
      </div>

      {/* For Food: Compact Current Selection Summary & Estimated Total Breakdown */}
      {isFood && (
        <div className="px-3.5 py-3 bg-[#F6FAF3] border-b border-[#DCEDD2] space-y-1.5 shrink-0 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] uppercase font-extrabold text-[#1B4D20] tracking-wider">
              Selected
            </span>
            <span className="rounded-full bg-white border border-[#BFDFAB] px-2.5 py-0.5 text-[11px] font-black text-[#14532D] shadow-2xs">
              {[
                selection.grade ? `Grade ${selection.grade}` : (a.grades?.[0] ? `Grade ${a.grades[0].grade}` : null),
                selection.ripeness ? formatRipenessLabel(selection.ripeness) : null,
                a.soldByWeight ? formatWeightGrams(foodGrams) : `${qty} item${qty > 1 ? "s" : ""}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-[#DFEED6] text-xs">
            <span className="font-extrabold text-neutral-800">Estimated Total:</span>
            <span className="font-black text-sm text-[#085A2E] tabular">{formatINR(foodPricing.estimatedTotal)}</span>
          </div>
          <p className="text-[10px] text-neutral-500 leading-tight">
            {a.soldByWeight
              ? `* Scale weighing at warehouse. Approx. ${foodPieceCount}.`
              : `* Delivered from local city fulfilment centre.`}
          </p>
        </div>
      )}

      {/* Interactive Domain Details Cards */}
      <div className="p-4" style={{ backgroundColor: theme.soft }}>{content}</div>
    </aside>
  );
}
