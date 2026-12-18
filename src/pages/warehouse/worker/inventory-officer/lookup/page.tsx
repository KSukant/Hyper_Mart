import { useMemo, useState } from "react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { EmptyNote, Panel, fmtTime } from "@/components/hub/ui";
import { availableOf, useHm } from "@/store/hm";
import { cn } from "@/lib/cn";

export default function InventoryLookupPage() {
  const gate = useGateStaff();
  const stock = useHm((s) => s.stock);
  const movements = useHm((s) => s.stockMovements);
  const [query, setQuery] = useState("");
  const [lowOnly, setLowOnly] = useState(false);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return stock
      .filter((r) => r.warehouseId === "wh-cbe-01")
      .filter((r) => !lowOnly || availableOf(r) <= r.reorderLevel)
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q) || r.barcode.toLowerCase().includes(q) || r.bin.toLowerCase().includes(q));
  }, [stock, query, lowOnly]);

  const recentMovements = useMemo(() => {
    const q = query.trim().toLowerCase();
    return movements
      .filter((m) => !q || m.sku.toLowerCase().includes(q) || m.reference.toLowerCase().includes(q))
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 12);
  }, [movements, query]);

  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="INVENTORY_OFFICER" roleTitle="Inventory Officer · Stock lookup" currentStep={5}>
      <div className="mx-auto max-w-5xl space-y-4" data-testid="inventory-lookup">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Stock lookup</h1>
          <p className="text-xs text-gray-500 mt-0.5">Search SKU, barcode, or bin to inspect state levels and recent stock movements.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search SKU, barcode, product name, or bin…"
            aria-label="Search stock"
            className="h-10 flex-1 min-w-56 rounded-xl border border-gray-300 bg-white px-3 text-xs"
          />
          <button
            type="button"
            onClick={() => setLowOnly((v) => !v)}
            className={cn(
              "h-10 rounded-xl border px-3 text-xs font-bold",
              lowOnly ? "border-rose-600 bg-rose-600 text-white" : "border-gray-300 bg-white text-gray-700"
            )}
          >
            Low stock only
          </button>
        </div>

        <Panel title={`Warehouse stock (${rows.length})`} testId="stock-desk">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-gray-500">
                <tr>
                  <th className="py-1.5">SKU / Barcode</th>
                  <th>Bin</th>
                  <th className="text-right">On hand</th>
                  <th className="text-right">Reserved</th>
                  <th className="text-right">Picked</th>
                  <th className="text-right">Packed</th>
                  <th className="text-right">Damaged</th>
                  <th className="text-right">Available</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.slice(0, 50).map((s) => {
                  const avail = availableOf(s);
                  return (
                    <tr key={`${s.sku}-${s.warehouseId}`}>
                      <td className="py-1.5 pr-2">
                        <span className="block font-semibold text-gray-900">{s.name}</span>
                        <span className="font-mono text-[10px] text-gray-500">{s.barcode}</span>
                      </td>
                      <td className="font-mono">{s.bin}</td>
                      <td className="text-right">{s.onHand}</td>
                      <td className="text-right font-semibold text-amber-700">{s.reserved}</td>
                      <td className="text-right text-sky-700">{s.picked}</td>
                      <td className="text-right text-violet-700">{s.packed}</td>
                      <td className="text-right text-rose-700">{s.damaged}</td>
                      <td className={cn("text-right font-bold", avail <= s.reorderLevel ? "text-rose-700" : "text-emerald-700")}>{avail}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title={`Recent stock movements (${recentMovements.length})`}>
          {recentMovements.length === 0 ? (
            <EmptyNote>No matching stock movements.</EmptyNote>
          ) : (
            <ul className="divide-y divide-gray-100 text-xs">
              {recentMovements.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <strong className="font-mono">{m.sku}</strong> · {m.fromState} → {m.toState} ({m.qty > 0 ? `+${m.qty}` : m.qty}) · {m.reason} ({m.reference})
                  </span>
                  <span className="text-gray-500">{m.by} · {fmtTime(m.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
