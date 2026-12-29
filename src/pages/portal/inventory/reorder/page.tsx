import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, PackagePlus, RefreshCw, X } from "lucide-react";
import {
  dismissReorderSuggestionApi,
  listReorderSuggestionsApi,
  markReorderOrderedApi,
  type ReorderSuggestionRow,
} from "@/lib/api/offersReorder";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

export default function ReorderRadarPage() {
  const [items, setItems] = useState<ReorderSuggestionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [qtyEdits, setQtyEdits] = useState<Record<string, number>>({});
  const [dismissTarget, setDismissTarget] = useState<string | null>(null);
  const [dismissReason, setDismissReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const res = await listReorderSuggestionsApi("open");
    setLoading(false);
    if (res.ok) {
      setItems(res.data.items);
      const nextQ: Record<string, number> = {};
      res.data.items.forEach((it) => {
        nextQ[it.id] = it.suggestedQty;
      });
      setQtyEdits(nextQ);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleOrder = async (row: ReorderSuggestionRow) => {
    const qty = qtyEdits[row.id] ?? row.suggestedQty;
    const res = await markReorderOrderedApi(row.id, qty);
    if (!res.ok) {
      toast(res.error.message || "Could not mark ordered", "error");
      return;
    }
    toast(`Marked ${row.skuCode} (${qty} units) ordered`, "success");
    void load();
  };

  const handleDismiss = async (id: string) => {
    if (!dismissReason.trim()) {
      toast("Enter a reason", "error");
      return;
    }
    const res = await dismissReorderSuggestionApi(id, dismissReason.trim());
    if (!res.ok) {
      toast(res.error.message || "Could not dismiss", "error");
      return;
    }
    toast("Suggestion dismissed", "info");
    setDismissTarget(null);
    setDismissReason("");
    void load();
  };

  return (
    <div className="min-h-screen bg-[#FAF8F2] p-4 md:p-6 space-y-6">
      <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#EAF7EF] text-[#073922] grid place-items-center">
            <PackagePlus className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-[#073922]">Reorder Radar</h1>
            <p className="text-xs text-[#6B7280]">
              Fast-moving SKUs sorted by days of stock remaining
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl border border-[#D1D5DB] bg-white text-xs font-bold cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          Refresh
        </button>
      </div>

      <div className="max-w-5xl mx-auto space-y-3">
        {loading ? (
          [1, 2, 3].map((n) => (
            <div key={n} className="h-24 rounded-2xl bg-white border border-[#E5E7EB] animate-pulse" />
          ))
        ) : items.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#E5E7EB] p-10 text-center text-sm text-[#6B7280]">
            No open reorder suggestions right now.
          </div>
        ) : (
          items.map((row) => {
            const critical = row.daysLeft < 1;
            return (
              <div
                key={row.id}
                className={cn(
                  "bg-white rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-4",
                  critical ? "border-rose-300 bg-rose-50/40" : "border-[#E5E7EB]"
                )}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-extrabold text-[#073922]">
                      {row.productName || row.skuCode}
                    </span>
                    <span
                      className={cn(
                        "px-2.5 py-0.5 rounded-full text-[11px] font-bold",
                        critical
                          ? "bg-rose-100 text-rose-800"
                          : "bg-amber-100 text-amber-800"
                      )}
                    >
                      {critical && <AlertTriangle className="w-3 h-3 inline mr-1" />}
                      {row.daysLeft.toFixed(1)} days left
                    </span>
                  </div>
                  <div className="text-xs text-[#6B7280]">
                    SKU: {row.skuCode} · Avg {row.avgDailySales}/day
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <label className="text-xs font-semibold text-[#374151]">
                    Qty:
                    <input
                      type="number"
                      min={1}
                      value={qtyEdits[row.id] ?? row.suggestedQty}
                      onChange={(e) =>
                        setQtyEdits((prev) => ({
                          ...prev,
                          [row.id]: Math.max(1, Number(e.target.value) || 1),
                        }))
                      }
                      className="ml-1.5 w-20 min-h-[44px] px-2.5 rounded-xl border border-[#D1D5DB] text-sm font-bold"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => handleOrder(row)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-[#073922] text-white text-xs font-bold cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    Order
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissTarget(row.id)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border border-[#D1D5DB] bg-white text-xs font-semibold cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                    Dismiss
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {dismissTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 grid place-items-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h2 className="text-base font-extrabold text-[#073922]">Dismiss reorder suggestion</h2>
            <input
              type="text"
              value={dismissReason}
              onChange={(e) => setDismissReason(e.target.value)}
              placeholder="Seasonal item / stock arriving separately..."
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#D1D5DB] text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDismissTarget(null);
                  setDismissReason("");
                }}
                className="min-h-[44px] px-4 rounded-xl border border-[#D1D5DB] text-sm font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDismiss(dismissTarget)}
                className="min-h-[44px] px-4 rounded-xl bg-[#073922] text-white text-sm font-bold cursor-pointer"
              >
                Confirm dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
