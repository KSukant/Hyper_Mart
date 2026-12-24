import { CheckCircle2, HelpCircle, XCircle } from "lucide-react";
import { selectedDevice, useFit } from "@/lib/api/fit";

/** Top-left card badge. Never says "100%" or "guaranteed". Non-accessories show nothing. */
export function FitBadge({ productId }: { productId: string }) {
  const status = useFit((s) => s.fitMap[productId]);
  const device = useFit(selectedDevice);
  if (!status || !device) return null;
  const base = "absolute left-2 top-2 z-10 inline-flex max-w-[85%] items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold shadow-sm";
  if (status === "compatible")
    return (
      <span className={`${base} bg-emerald-600 text-white`}>
        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span className="truncate">Fits your {device.device.label}</span>
      </span>
    );
  if (status === "not_compatible")
    return (
      <span className={`${base} bg-red-100 text-red-800`}>
        <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
        Doesn't fit
      </span>
    );
  return (
    <span className={`${base} bg-stone-200 text-stone-700`}>
      <HelpCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
      Not confirmed
    </span>
  );
}
