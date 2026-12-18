import { useMemo, useState } from "react";
import { Link } from "react-router";
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { availableOf, useHm } from "@/store/hm";
import { EmptyNote, Panel, fmtTime } from "@/components/hub/ui";
import { warehouses } from "@/data/locations";

export default function InventoryDashboardPage() {
  const stock = useHm((s) => s.stock);
  const movements = useHm((s) => s.stockMovements);
  const [whFilter, setWhFilter] = useState("wh-cbe-01");
  const [search, setSearch] = useState("");
  const [lowOnly, setLowOnly] = useState(false);

  const filtered = useMemo(
    () =>
      stock.filter((r) => {
        if (whFilter !== "all" && r.warehouseId !== whFilter) return false;
        const avail = availableOf(r);
        if (lowOnly && avail > r.reorderLevel) return false;
        if (search.trim()) {
          const q = search.toLowerCase();
          return (
            r.name.toLowerCase().includes(q) ||
            r.sku.toLowerCase().includes(q) ||
            r.barcode.toLowerCase().includes(q) ||
            r.bin.toLowerCase().includes(q)
          );
        }
        return true;
      }),
    [stock, whFilter, lowOnly, search]
  );

  return (
    <WarehouseManagerShell pageNumber={4} pageTitle="Inventory Dashboard">
      <div className="space-y-6">
        <div>
          <h1 className="font-display font-black text-2xl sm:text-3xl text-[#17231E] tracking-tight">
            Inventory Dashboard
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 font-medium mt-0.5">
            Live SKU inventory per warehouse (Available = On-hand − Reserved − Picked − Packed − Damaged).
          </p>
        </div>

        <div className="flex justify-end">
          <Link to="/warehouse/inventory/adjustments" className="rounded-xl border border-[#087A4A]/30 bg-white px-3 py-1.5 text-xs font-bold text-[#087A4A] hover:bg-[#EAF7EF]">
            View &amp; Approve Stock Adjustments →
          </Link>
        </div>

        <Panel
          title={`Live Stock Ledger (${filtered.length} SKUs)`}
          right={
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select value={whFilter} onChange={(e) => setWhFilter(e.target.value)} className="h-9 rounded-lg border border-gray-300 px-2">
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
                <option value="all">All warehouses</option>
              </select>
              <label className="inline-flex items-center gap-1 font-semibold">
                <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
                Low stock only
              </label>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search SKU / bin…" className="h-9 w-48 rounded-lg border border-gray-300 px-2" />
            </div>
          }
        >
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-white border-b text-gray-500 uppercase text-[10px]">
                <tr><th className="py-2">Product</th><th>SKU / Barcode</th><th>Bin</th><th className="text-right">On hand</th><th className="text-right">Reserved</th><th className="text-right">Picked</th><th className="text-right">Packed</th><th className="text-right">Damaged</th><th className="text-right">Available</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.slice(0, 60).map((r) => {
                  const avail = availableOf(r);
                  return (
                    <tr key={`${r.sku}-${r.warehouseId}`}>
                      <td className="py-2 font-semibold">{r.name}</td>
                      <td className="font-mono text-[11px]">{r.barcode}</td>
                      <td className="font-mono">{r.bin}</td>
                      <td className="text-right">{r.onHand}</td>
                      <td className="text-right text-amber-700 font-bold">{r.reserved}</td>
                      <td className="text-right text-sky-700">{r.picked}</td>
                      <td className="text-right text-violet-700">{r.packed}</td>
                      <td className="text-right text-rose-700">{r.damaged}</td>
                      <td className={`text-right font-bold ${avail <= r.reorderLevel ? "text-rose-700" : "text-emerald-700"}`}>{avail}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title={`Recent Stock Movements (${movements.length})`} subtitle="Every reservation, pick, pack, dispatch, return, and adjustment.">
          {movements.length === 0 ? (
            <EmptyNote>No stock movements yet — movements record automatically as orders progress.</EmptyNote>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b text-gray-500"><tr><th className="py-1.5">Time</th><th>SKU</th><th>Flow</th><th className="text-right">Qty</th><th>Reason</th><th>Ref</th><th>By</th></tr></thead>
                <tbody className="divide-y divide-gray-100">
                  {movements.slice(0, 30).map((m) => (
                    <tr key={m.id}>
                      <td className="py-1.5">{fmtTime(m.at)}</td>
                      <td className="font-mono">{m.sku}</td>
                      <td>{m.fromState} → {m.toState}</td>
                      <td className="text-right font-mono font-bold">{m.qty > 0 ? `+${m.qty}` : m.qty}</td>
                      <td>{m.reason}</td>
                      <td className="font-mono">{m.reference}</td>
                      <td>{m.by}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </WarehouseManagerShell>
  );
}
