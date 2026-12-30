import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, X, Clock, Calendar, Thermometer, Truck, Check } from "lucide-react";
import type { DeliverySlot, Product } from "@/types";
import { fetchDeliverySlotsApi } from "@/lib/api/catalogue";
import { setCartPreferredSlotApi } from "@/lib/api/cart";
import { useAuth, useLocation } from "@/store";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import type { PdpSelection } from "../types";

interface ShelfLifeAndDeliveryModalProps {
  open: boolean;
  onClose: () => void;
  product: Product;
  selection: PdpSelection;
  onSave: (updated: Partial<PdpSelection>) => void;
}

function getNextIstDates(count = 3): { iso: string; label: string; sub: string }[] {
  const out: { iso: string; label: string; sub: string }[] = [];
  const now = Date.now();
  const fmtIso = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
  const fmtLabel = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  for (let i = 0; i < count; i++) {
    const d = new Date(now + i * 86400_000);
    const iso = fmtIso.format(d);
    const label = fmtLabel.format(d);
    out.push({
      iso,
      label,
      sub: i === 0 ? "Today" : i === 1 ? "Tomorrow" : label.split(",")[0] ?? "",
    });
  }
  return out;
}

function formatIstDate(iso: string | null | undefined): string {
  if (!iso) return "Checked at packing";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00+05:30` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

export function ShelfLifeAndDeliveryModal({
  open,
  onClose,
  product: p,
  selection,
  onSave,
}: ShelfLifeAndDeliveryModalProps) {
  const customer = useAuth((s) => s.customer);
  const pincode = useLocation((s) => s.pincode) || "641001";
  const dates = useMemo(() => getNextIstDates(3), []);
  const [slots, setSlots] = useState<DeliverySlot[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>(
    selection.deliveryDate && selection.deliveryDate.length === 10
      ? selection.deliveryDate
      : (dates[1]?.iso ?? dates[0]?.iso ?? "")
  );
  const [selectedSlotId, setSelectedSlotId] = useState<string>("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !pincode) return;
    setLoading(true);
    void fetchDeliverySlotsApi(pincode)
      .then((res) => {
        if (res.ok) {
          setSlots(res.data);
          if (res.data.length > 0 && !selectedSlotId) {
            setSelectedSlotId(res.data[0].id);
          }
        }
      })
      .finally(() => setLoading(false));
  }, [open, pincode]);

  if (!open) return null;

  const fi = p.freshnessInfo;
  const imageSrc = p.images[0]?.src ?? "/products/food/fresh-tomatoes-1.jpg";
  const chosenSlot = slots.find((s) => s.id === selectedSlotId);

  const handleConfirm = async () => {
    setSaving(true);
    try {
      if (customer && selectedSlotId && selectedDate) {
        const res = await setCartPreferredSlotApi(selectedSlotId, selectedDate, pincode);
        if (!res.ok) {
          toast(res.error.message || "Could not save preferred slot", "error");
        }
      }
      onSave({
        deliveryDate: selectedDate,
        timeSlot: chosenSlot?.label ?? selection.timeSlot,
        coldChainFee: 0,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 animate-in fade-in duration-200">
      <div className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line px-5 py-4 sm:px-8">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-muted hover:text-ink sm:text-sm"
          >
            <ArrowLeft className="h-4 w-4" /> Back to product
          </button>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-full hover:bg-bg text-muted hover:text-ink"
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8">
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left Column: Product Showcase */}
            <div className="space-y-4 lg:col-span-4">
              <div className="relative aspect-square overflow-hidden rounded-2xl bg-bg p-4 border border-line/60 flex items-center justify-center">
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
                <p className="text-xs text-muted font-medium mt-0.5">{p.unit || "500 g"}</p>
                <div className="flex flex-wrap gap-1.5 mt-2.5">
                  <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-700 border border-blue-200/60 capitalize">
                    {fi?.storage ?? "Ambient"}
                  </span>
                  {fi?.requiresExpiry && (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 border border-emerald-200/60">
                      Batch & expiry tracked
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Right Column: Real Freshness, Storage & Delivery Slots */}
            <div className="space-y-5 lg:col-span-8">
              <div>
                <h2 className="text-xl font-extrabold text-ink sm:text-2xl">
                  Shelf life and delivery conditions
                </h2>
                <p className="mt-1 text-xs text-muted sm:text-sm">
                  Live warehouse batch freshness, storage guidance, and available delivery slots for {pincode}.
                </p>
              </div>

              {/* 3 Metric Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-2xl border border-line p-3.5 bg-bg/40">
                  <div className="flex items-center gap-1.5 text-muted text-xs font-semibold">
                    <Clock className="h-4 w-4 text-emerald-700" />
                    <span>Guaranteed minimum</span>
                  </div>
                  <p className="mt-2 font-extrabold text-sm text-ink">
                    {fi && fi.guaranteedMinDays > 0
                      ? `${fi.guaranteedMinDays} day${fi.guaranteedMinDays === 1 ? "" : "s"}`
                      : "Not specified"}
                  </p>
                  <p className="text-[11px] text-muted">
                    {fi?.daysLeftAtDelivery != null
                      ? `${fi.daysLeftAtDelivery} days left on current batch`
                      : "on arrival"}
                  </p>
                </div>

                <div className="rounded-2xl border border-line p-3.5 bg-bg/40">
                  <div className="flex items-center gap-1.5 text-muted text-xs font-semibold">
                    <Calendar className="h-4 w-4 text-emerald-700" />
                    <span>Earliest best-before</span>
                  </div>
                  <p className="mt-2 font-extrabold text-sm text-ink">
                    {fi?.earliestExpiry ? formatIstDate(fi.earliestExpiry) : "Not provided yet"}
                  </p>
                  <p className="text-[11px] text-muted">FEFO batch allocation</p>
                </div>

                <div className="rounded-2xl border border-line p-3.5 bg-bg/40">
                  <div className="flex items-center gap-1.5 text-muted text-xs font-semibold">
                    <Thermometer className="h-4 w-4 text-sky-700" />
                    <span>Storage</span>
                  </div>
                  <p className="mt-2 font-extrabold text-sm text-ink capitalize">
                    {fi?.storage ?? "Ambient"}
                  </p>
                  <p className="text-[11px] text-muted">
                    {fi?.storageText ?? "Store in a cool, dry place"}
                  </p>
                </div>
              </div>

              {fi?.shelfLifeAfterOpening && (
                <div className="rounded-2xl border border-line p-3.5 bg-white text-xs">
                  <strong className="block font-bold text-ink">After opening</strong>
                  <p className="text-muted mt-0.5">{fi.shelfLifeAfterOpening}</p>
                </div>
              )}

              {/* Date & Time Slot Selection */}
              <div className="space-y-3 pt-2 border-t border-line">
                <div>
                  <span className="block text-xs font-bold text-ink mb-1.5">Select delivery date</span>
                  <div className="flex flex-wrap gap-2">
                    {dates.map((opt) => (
                      <button
                        key={opt.iso}
                        type="button"
                        onClick={() => setSelectedDate(opt.iso)}
                        className={cn(
                          "flex flex-col items-center justify-center rounded-xl px-4 py-2 border text-xs font-extrabold transition min-h-[44px]",
                          selectedDate === opt.iso
                            ? "bg-ink text-white border-ink shadow-xs"
                            : "bg-white text-ink border-line hover:border-ink/40"
                        )}
                      >
                        <span>{opt.label}</span>
                        <span className="text-[10px] font-semibold opacity-80">{opt.sub}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-bold text-ink mb-1.5">Select time slot</span>
                  {loading ? (
                    <div className="h-11 rounded-xl bg-bg animate-pulse" />
                  ) : slots.length === 0 ? (
                    <p className="text-xs text-muted">No delivery slots available for {pincode} right now.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {slots.map((slot) => (
                        <button
                          key={slot.id}
                          type="button"
                          onClick={() => setSelectedSlotId(slot.id)}
                          className={cn(
                            "rounded-xl px-4 py-2 border text-xs font-bold transition min-h-[44px] inline-flex items-center gap-1.5",
                            selectedSlotId === slot.id
                              ? "bg-ink text-white border-ink shadow-xs"
                              : "bg-white text-ink border-line hover:border-ink/40"
                          )}
                        >
                          {selectedSlotId === slot.id && <Check className="h-3.5 w-3.5" />}
                          <span>{slot.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Delivery fee info (no separate cold-chain surcharge) */}
              <div className="flex items-center justify-between rounded-2xl bg-[#E7F3DF]/60 p-3.5 border border-[#DFE7D8]">
                <div className="flex items-center gap-2.5">
                  <Truck className="h-4 w-4 text-[#2E7032]" />
                  <div className="text-xs">
                    <span className="font-bold text-[#202820] block">Temperature-controlled delivery</span>
                    <span className="text-muted">
                      No separate cold-chain fee. Free delivery on orders ₹300 and above.
                    </span>
                  </div>
                </div>
                <span className="font-extrabold text-sm text-[#2E7032]">Included</span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer CTA */}
        <div className="border-t border-line bg-white px-5 py-4 sm:px-8">
          <button
            type="button"
            disabled={saving}
            onClick={handleConfirm}
            className="w-full rounded-xl bg-ink py-3 text-sm font-extrabold text-white transition hover:bg-black disabled:opacity-50 min-h-[44px]"
          >
            {saving ? "Saving..." : "Confirm delivery slot"}
          </button>
        </div>
      </div>
    </div>
  );
}
