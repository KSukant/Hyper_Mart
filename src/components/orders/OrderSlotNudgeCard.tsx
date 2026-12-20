import { useState } from "react";
import { CalendarClock, CheckCircle2, CreditCard } from "lucide-react";
import { payCodOnlineApi, slotActionApi } from "@/lib/api/batch4";
import { formatINR } from "@/lib/format";
import { toast } from "@/components/ui/primitives";

interface OrderSlotNudgeCardProps {
  orderCode: string;
  slotDate: string;
  slotId: string;
  isCod: boolean;
  paymentStatus?: string;
}

export function OrderSlotNudgeCard({
  orderCode,
  slotDate,
  slotId,
  isCod,
  paymentStatus,
}: OrderSlotNudgeCardProps) {
  const [confirmed, setConfirmed] = useState(false);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [newDate, setNewDate] = useState(slotDate);
  const [newSlot, setNewSlot] = useState(slotId || "morning");
  const [busy, setBusy] = useState(false);
  const [onlineRef, setOnlineRef] = useState<{
    paymentCode: string;
    amountPaise: number;
  } | null>(null);

  const handleConfirm = async () => {
    setBusy(true);
    const res = await slotActionApi(orderCode, { action: "confirm" });
    setBusy(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    setConfirmed(true);
    toast("Slot confirmed! Rider will expect you at the selected time.");
  };

  const handleReschedule = async () => {
    setBusy(true);
    const res = await slotActionApi(orderCode, {
      action: "reschedule",
      newSlotDate: newDate,
      newSlotCode: newSlot,
    });
    setBusy(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    setRescheduleOpen(false);
    setConfirmed(true);
    toast(`Rescheduled to ${res.data.slotDate} (${res.data.slotCode}).`);
  };

  const handleSwitchCod = async () => {
    setBusy(true);
    const res = await payCodOnlineApi(orderCode);
    setBusy(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    setOnlineRef({ paymentCode: res.data.paymentCode, amountPaise: res.data.amountPaise });
    toast(`Online payment intent ${res.data.paymentCode} ready.`);
  };

  return (
    <section
      aria-label="Delivery slot confirmation"
      className="mb-6 rounded-3xl border border-line/80 bg-white p-4 shadow-xs sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CalendarClock className="h-5 w-5 text-primary shrink-0" />
          <div>
            <h2 className="text-sm font-extrabold text-ink">
              Delivery slot: {slotDate} · {slotId}
            </h2>
            <p className="text-xs text-muted">
              {confirmed
                ? "You confirmed this delivery window."
                : "Let us know if you'll be home or pick another slot."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || confirmed}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-xs font-bold text-white hover:bg-primary/90 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" /> {confirmed ? "Confirmed" : "I'll be home"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setRescheduleOpen((v) => !v)}
            className="rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-bold text-ink hover:bg-bg"
          >
            Reschedule
          </button>
          {isCod && paymentStatus !== "paid" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSwitchCod()}
              className="inline-flex items-center gap-1 rounded-xl border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
            >
              <CreditCard className="h-3.5 w-3.5" /> Pay online / UPI
            </button>
          )}
        </div>
      </div>

      {rescheduleOpen && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-bg/60 p-3 text-xs">
          <input
            type="date"
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            className="h-9 rounded-xl border border-line bg-white px-2.5"
          />
          <select
            value={newSlot}
            onChange={(e) => setNewSlot(e.target.value)}
            className="h-9 rounded-xl border border-line bg-white px-2.5"
          >
            <option value="morning">Morning (7 AM - 11 AM)</option>
            <option value="afternoon">Afternoon (12 PM - 4 PM)</option>
            <option value="evening">Evening (5 PM - 9 PM)</option>
          </select>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReschedule()}
            className="rounded-xl bg-primary px-4 py-2 font-bold text-white"
          >
            Save slot
          </button>
        </div>
      )}

      {onlineRef && (
        <p className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-900">
          UPI / Online payment ready ({onlineRef.paymentCode}) for{" "}
          {formatINR(Math.round(onlineRef.amountPaise / 100))}.
        </p>
      )}
    </section>
  );
}
