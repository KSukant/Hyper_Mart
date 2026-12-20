import { useEffect, useState } from "react";
import { Calculator, Zap } from "lucide-react";
import type { Product } from "@/types";
import { getProductOwnershipApi, type ProductOwnershipData } from "@/lib/api/batch4";
import { formatINR } from "@/lib/format";

export function TrueCostMeter({ product }: { product: Product }) {
  const [years, setYears] = useState(3);
  const [hours, setHours] = useState(4);
  const [data, setData] = useState<ProductOwnershipData | null>(null);

  useEffect(() => {
    let alive = true;
    void getProductOwnershipApi(product.slug, years, hours).then((res) => {
      if (alive && res.ok) setData(res.data);
    });
    return () => {
      alive = false;
    };
  }, [product.slug, years, hours]);

  const toRupees = (paise: number) => Math.round(paise / 100);

  return (
    <section
      aria-label="True cost meter"
      className="rounded-3xl border border-line/80 bg-white p-5 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Calculator className="h-4 w-4 text-primary" />
          <h3 className="text-base font-extrabold text-ink">True Cost Meter</h3>
        </div>
        {data && (
          <span className="rounded-full bg-primary-tint px-3 py-0.5 text-xs font-extrabold text-primary">
            {formatINR(toRupees(data.perDayPaise))}/day
          </span>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 text-xs">
        <label className="space-y-1">
          <span className="flex justify-between font-semibold text-ink">
            <span>Ownership period</span>
            <span>{years} yrs</span>
          </span>
          <input
            type="range"
            min={1}
            max={7}
            value={years}
            onChange={(e) => setYears(Number(e.target.value))}
            className="w-full accent-primary"
          />
        </label>
        <label className="space-y-1">
          <span className="flex justify-between font-semibold text-ink">
            <span>Daily use</span>
            <span>{hours} hrs/day</span>
          </span>
          <input
            type="range"
            min={1}
            max={16}
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
            className="w-full accent-primary"
          />
        </label>
      </div>

      {data && (
        <div className="grid grid-cols-3 gap-2 rounded-2xl bg-bg/60 p-3 text-xs">
          <div>
            <span className="block text-muted">Device</span>
            <strong className="text-ink">{formatINR(toRupees(data.purchasePaise))}</strong>
          </div>
          <div>
            <span className="flex items-center gap-1 text-muted">
              <Zap className="h-3 w-3 text-amber-500" /> Power ({years}y)
            </span>
            <strong className="text-ink">
              {formatINR(toRupees(data.electricityPerYearPaise * years))}
            </strong>
          </div>
          <div>
            <span className="block text-muted">True total</span>
            <strong className="text-primary">
              {formatINR(toRupees(data.totalOwnershipPaise))}
            </strong>
          </div>
        </div>
      )}
    </section>
  );
}
