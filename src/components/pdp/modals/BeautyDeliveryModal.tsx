import { useEffect, useMemo, useState } from "react";
import {
  X,
  ArrowLeft,
  Check,
  MapPin,
  Thermometer,
  Calendar,
  Clock,
} from "lucide-react";
import type { DeliverySlot, Product } from "@/types";
import { fetchDeliverySlotsApi } from "@/lib/api/catalogue";
import { setCartPreferredSlotApi } from "@/lib/api/cart";
import { deliveryRules } from "@/mocks/rules";
import { useAuth, useCart } from "@/store";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import type { PdpSelection } from "../types";

interface BeautyDeliveryModalProps {
  open: boolean;
  onClose: () => void;
  product: Product;
  selection: PdpSelection;
  cityName: string;
  pincode: string;
  onOpenLocation?: () => void;
}

function getNextIstDates(count = 3): string[] {
  const out: string[] = [];
  const now = Date.now();
  for (let i = 0; i < count; i++) {
    const d = new Date(now + i * 86400_000);
    out.push(
      d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
    );
  }
  return out;
}

export function BeautyDeliveryModal({
  open,
  onClose,
  product: p,
  cityName,
  pincode,
  onOpenLocation,
}: BeautyDeliveryModalProps) {
  const customer = useAuth((s) => s.customer);
  const dates = useMemo(() => getNextIstDates(3), []);
  const [slots, setSlots] = useState<DeliverySlot[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>(dates[0] ?? "");
  const [selectedSlotId, setSelectedSlotId] = useState<string>("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !pincode) return;
    setLoading(true);
    void fetchDeliverySlotsApi(pincode)
      .then((res) => {
        if (res.ok) {
          setSlots(res.data);
          if (res.data.length > 0) {
            setSelectedSlotId(res.data[0].id);
          }
        }
      })
      .finally(() => setLoading(false));
  }, [open, pincode]);

  if (!open) return null;

  const isHeatSensitive = p.handling.includes("heat_sensitive");
  const feeRupees = deliveryRules.baseFeeByBand.A;
  const freeAt = deliveryRules.freeDeliveryThreshold;

  const handleConfirm = async () => {
    if (!selectedDate || !selectedSlotId) {
      toast("Please choose an available delivery slot");
      return;
    }
    if (customer) {
      setSaving(true);
      const res = await setCartPreferredSlotApi(selectedSlotId, selectedDate, pincode);
      setSaving(false);
      if (res.ok) {
        useCart.setState({ items: res.data });
      }
    }
    toast(`Preferred slot saved (${selectedDate})`);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 animate-in fade-in duration-200">
      <div className="relative flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-4 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-bold text-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" /> Back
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

        <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-6 space-y-5">
          <div>
            <h2 className="text-xl font-extrabold text-ink">
              Delivery slots & handling
            </h2>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
              <MapPin className="h-3.5 w-3.5 text-primary" />
              {cityName} · Pincode {pincode}
              {onOpenLocation && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLocation();
                  }}
                  className="ml-1 font-bold text-primary hover:underline"
                >
                  Change
                </button>
              )}
            </p>
          </div>

          {isHeatSensitive && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 flex items-start gap-2.5 text-xs text-amber-900">
              <Thermometer className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              <span>
                Heat-sensitive beauty item: packed with insulated cool protection in Coimbatore.
              </span>
            </div>
          )}

          <div className="rounded-2xl border border-line bg-bg/40 p-3.5 text-xs text-ink flex items-center justify-between">
            <span>Standard delivery fee</span>
            <span className="font-extrabold">
              ₹{feeRupees} (Free above ₹{freeAt})
            </span>
          </div>

          {loading ? (
            <div className="space-y-2">
              <div className="h-10 rounded-xl bg-bg animate-pulse" />
              <div className="h-24 rounded-xl bg-bg animate-pulse" />
            </div>
          ) : slots.length === 0 ? (
            <p className="text-xs text-muted">
              No delivery slots available for pincode {pincode} right now.
            </p>
          ) : (
            <div className="space-y-4">
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-muted">
                  <Calendar className="h-3.5 w-3.5" /> Select date
                </p>
                <div className="flex flex-wrap gap-2">
                  {dates.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedDate(d)}
                      className={cn(
                        "min-h-[40px] rounded-xl px-3.5 text-xs font-bold border transition",
                        selectedDate === d
                          ? "bg-[#17201B] text-white border-[#17201B]"
                          : "bg-white text-ink border-line hover:border-ink/40"
                      )}
                    >
                      {new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", {
                        weekday: "short",
                        month: "short",
                        day: "numeric",
                        timeZone: "Asia/Kolkata",
                      })}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-muted">
                  <Clock className="h-3.5 w-3.5" /> Select time window
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {slots.map((sl) => {
                    const selected = sl.id === selectedSlotId;
                    return (
                      <button
                        key={sl.id}
                        type="button"
                        onClick={() => setSelectedSlotId(sl.id)}
                        className={cn(
                          "min-h-[44px] rounded-xl border px-3.5 py-2 text-left text-xs transition flex items-center justify-between",
                          selected
                            ? "border-[#17201B] bg-[#17201B]/5 font-bold"
                            : "border-line bg-white hover:border-ink/40"
                        )}
                      >
                        <span>
                          <span className="block font-bold text-ink">{sl.label}</span>
                          <span className="text-[11px] text-muted">
                            {sl.from} – {sl.to}
                          </span>
                        </span>
                        {selected && <Check className="h-4 w-4 text-[#17201B]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-line px-4 text-xs font-bold text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !selectedSlotId}
              onClick={() => void handleConfirm()}
              className="min-h-[44px] rounded-xl bg-[#17201B] hover:bg-black disabled:opacity-50 px-5 text-xs font-bold text-white"
            >
              {saving ? "Saving…" : "Confirm delivery slot"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
