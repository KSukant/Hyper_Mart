import { useEffect, useState } from "react";
import { Clock, Info, Truck } from "lucide-react";
import { getDeliveryPromiseApi, type DeliveryPromise } from "@/lib/api/offersReorder";
import { formatINR } from "@/lib/format";
import { cn } from "@/lib/cn";

export function DealMeter({
  pricePaise,
  cap,
  claimed,
  perCustomerLimit = 2,
  endsAt,
  exhausted = false,
}: {
  pricePaise: number;
  cap: number | null | undefined;
  claimed: number;
  perCustomerLimit?: number | null;
  endsAt?: string | null;
  exhausted?: boolean;
}) {
  if (exhausted || (cap != null && claimed >= cap)) {
    return (
      <div className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-muted">
        Deal ended – sold out at {formatINR(pricePaise / 100)}
      </div>
    );
  }
  if (!cap || cap <= 0) return null;

  const left = Math.max(0, cap - claimed);
  const pct = Math.min(100, Math.round((claimed / cap) * 100));
  const almostGone = left > 0 && left / cap < 0.1;

  return (
    <div className="rounded-2xl border border-[#0B5132]/20 bg-[#FAF8F2] p-3 space-y-1.5">
      <div className="flex items-center justify-between text-xs font-bold">
        <span className={almostGone ? "text-amber-800" : "text-[#073922]"}>
          {almostGone ? "Almost gone · " : ""}
          {pct}% claimed · {left} left at {formatINR(pricePaise / 100)}
        </span>
        {endsAt && (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted">
            <Clock className="w-3 h-3" />
            Ends {new Date(endsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
        )}
      </div>
      <div className="h-2 w-full rounded-full bg-stone-200 overflow-hidden">
        <div
          className={cn(
            "h-full rounded-full transition-all",
            almostGone ? "bg-amber-500" : "bg-[#0B5132]"
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      {perCustomerLimit && (
        <div className="text-[11px] text-muted">Max {perCustomerLimit} per customer</div>
      )}
    </div>
  );
}

let cachedPromise: Record<string, DeliveryPromise> = {};

export function DeliveryPromiseBadge({ pincode = "641004" }: { pincode?: string }) {
  const [promise, setPromise] = useState<DeliveryPromise | null>(cachedPromise[pincode] ?? null);
  const [showTip, setShowTip] = useState(false);

  useEffect(() => {
    if (cachedPromise[pincode]) {
      setPromise(cachedPromise[pincode]);
      return;
    }
    let active = true;
    void getDeliveryPromiseApi(pincode).then((res) => {
      if (active && res.ok) {
        cachedPromise[pincode] = res.data;
        setPromise(res.data);
      }
    });
    return () => {
      active = false;
    };
  }, [pincode]);

  if (!promise) return null;

  const isTomorrow = promise.label.toLowerCase().includes("tomorrow");

  return (
    <div className="relative inline-flex items-center gap-1.5">
      <span
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold",
          isTomorrow
            ? "bg-[#EAF7EF] text-[#073922]"
            : "bg-stone-100 text-stone-700"
        )}
      >
        <Truck className="w-3 h-3 shrink-0" />
        <span>{promise.label}</span>
      </span>
      {promise.reason && (
        <button
          type="button"
          onClick={() => setShowTip((v) => !v)}
          aria-label="Delivery promise details"
          className="text-muted hover:text-[#073922] cursor-pointer"
        >
          <Info className="w-3.5 h-3.5" />
        </button>
      )}
      {showTip && promise.reason && (
        <div className="absolute left-0 top-full mt-1 z-20 w-52 rounded-xl border border-stone-200 bg-white p-2.5 text-[11px] text-stone-700 shadow-lg">
          {promise.reason}
        </div>
      )}
    </div>
  );
}
