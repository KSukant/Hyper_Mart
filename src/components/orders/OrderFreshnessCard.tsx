import { useEffect, useState } from "react";
import { AlertCircle, Camera, Leaf } from "lucide-react";
import {
  getOrderFreshnessApi,
  submitFreshnessClaimApi,
  type FreshnessPackedItem,
} from "@/lib/api/batch4";
import { toast } from "@/components/ui/primitives";

export function OrderFreshnessCard({
  orderCode,
  delivered,
}: {
  orderCode: string;
  delivered: boolean;
}) {
  const [items, setItems] = useState<FreshnessPackedItem[]>([]);
  const [claimItemId, setClaimItemId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let alive = true;
    void getOrderFreshnessApi(orderCode).then((res) => {
      if (alive && res.ok) setItems(res.data.items);
    });
    return () => {
      alive = false;
    };
  }, [orderCode]);

  if (items.length === 0) return null;

  const handleClaim = async (itemId: string) => {
    if (reason.trim().length < 5) {
      toast("Please describe the freshness issue.");
      return;
    }
    setSubmitting(true);
    const res = await submitFreshnessClaimApi(orderCode, itemId, { reason: reason.trim() });
    setSubmitting(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    setClaimItemId(null);
    setReason("");
    toast(`Freshness claim ${res.data.caseCode} submitted to Support.`);
  };

  return (
    <section
      aria-label="Packed for you freshness promise"
      className="mb-6 rounded-3xl border border-emerald-200 bg-emerald-50/50 p-5 shadow-xs space-y-3"
    >
      <div className="flex items-center gap-2">
        <Leaf className="h-4 w-4 text-emerald-700" />
        <h2 className="text-sm font-extrabold text-emerald-950">
          Packed for you — Freshness Promise
        </h2>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((item) => (
          <div
            key={item.itemId}
            className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-white p-3 text-xs"
          >
            {item.gradePhotoUrl ? (
              <img
                src={item.gradePhotoUrl}
                alt={item.name}
                className="h-14 w-14 shrink-0 rounded-xl object-cover border border-emerald-100"
              />
            ) : (
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
                <Camera className="h-5 w-5" />
              </span>
            )}
            <div className="flex-1 min-w-0 space-y-1">
              <p className="font-bold text-ink truncate">{item.name}</p>
              <p className="text-emerald-800 font-semibold">
                {item.packedGrade ? `Grade ${item.packedGrade}` : "Quality checked"}
                {item.packedRipeness ? ` · ${item.packedRipeness}` : ""}
              </p>
              {delivered && (
                <button
                  type="button"
                  onClick={() =>
                    setClaimItemId(claimItemId === item.itemId ? null : item.itemId)
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 hover:underline"
                >
                  <AlertCircle className="h-3 w-3" /> Not as promised?
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {claimItemId && (
        <div className="rounded-2xl border border-rose-200 bg-white p-3 space-y-2 text-xs">
          <p className="font-bold text-rose-900">Report freshness mismatch (within 24h of delivery)</p>
          <div className="flex flex-wrap gap-2">
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Describe bruising, ripeness, or weight issue..."
              className="h-9 flex-1 min-w-[200px] rounded-xl border border-line px-3"
            />
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleClaim(claimItemId)}
              className="rounded-xl bg-rose-700 px-4 py-2 font-bold text-white hover:bg-rose-800 disabled:opacity-50"
            >
              {submitting ? "Submitting..." : "Submit claim"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
