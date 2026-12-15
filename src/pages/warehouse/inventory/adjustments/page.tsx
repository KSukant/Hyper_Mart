import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { AdjustmentApprovalsPanel } from "@/components/hub/HubPanels";
import { useHm } from "@/store/hm";
import { EmptyNote, Panel, fmtTime } from "@/components/hub/ui";

export default function StockAdjustmentPage() {
  const adjustments = useHm((s) => s.stockAdjustments);
  return (
    <WarehouseManagerShell pageNumber={5} pageTitle="Stock Adjustment Approvals">
      <div className="space-y-6">
        <div>
          <h1 className="font-display font-black text-2xl sm:text-3xl text-[#17231E] tracking-tight">
            Stock Adjustments &amp; Approvals
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 font-medium mt-0.5">
            Inventory Officers submit adjustments; Warehouse Manager approves or rejects before stock changes.
          </p>
        </div>
        <AdjustmentApprovalsPanel />
        <Panel title={`All Stock Adjustment Requests (${adjustments.length})`}>
          {adjustments.length === 0 ? (
            <EmptyNote>No adjustment requests submitted yet.</EmptyNote>
          ) : (
            <ul className="divide-y divide-gray-100 text-xs">
              {adjustments.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <span>
                    <strong className="font-mono">{a.id}</strong> · {a.sku} · <strong>{a.qtyDelta > 0 ? `+${a.qtyDelta}` : a.qtyDelta}</strong> · {a.reason} · requested by {a.requestedBy} ({fmtTime(a.requestedAt)})
                  </span>
                  <span className="rounded-full bg-gray-100 px-2.5 py-0.5 font-bold uppercase">{a.status}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </WarehouseManagerShell>
  );
}
