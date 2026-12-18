import { useMemo, useState } from "react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { ActionMessage, BigButton, EmptyNote, Panel, fmtTime, useHubAction } from "@/components/hub/ui";
import { availableOf, useHm } from "@/store/hm";
import { staffActor } from "@/lib/api/types";
import { receiveGoods } from "@/lib/api/inventory";

export default function InventoryReceivingPage() {
  const gate = useGateStaff();
  const stock = useHm((s) => s.stock);
  const movements = useHm((s) => s.stockMovements);
  const { msg, runAsync } = useHubAction();

  const [query, setQuery] = useState("");
  const [selectedSku, setSelectedSku] = useState("");
  const [qty, setQty] = useState("10");
  const [batchNo, setBatchNo] = useState("");
  const [expiryDate, setExpiryDate] = useState("");

  const cbeRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return stock
      .filter((r) => r.warehouseId === "wh-cbe-01")
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q) || r.barcode.toLowerCase().includes(q))
      .slice(0, 50);
  }, [stock, query]);

  const recentReceipts = useMemo(
    () =>
      movements
        .filter((m) => m.reason === "received")
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 15),
    [movements]
  );

  if (!gate) return null;
  const actor = staffActor(gate.staff);

  return (
    <WarehouseWorkerShell role="INVENTORY_OFFICER" roleTitle="Inventory Officer · Goods receiving" currentStep={2}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="inventory-receiving">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Goods receiving</h1>
          <p className="text-xs text-gray-500 mt-0.5">Receive inbound stock into Coimbatore DC (adds to On-hand immediately).</p>
        </div>

        <ActionMessage msg={msg} />

        <Panel title="Receive inbound stock" subtitle="Search by barcode or SKU, enter quantity, optional batch & expiry date.">
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter SKU, name, or barcode…"
              aria-label="Search SKU or barcode"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs sm:col-span-2"
            />
            <select
              value={selectedSku}
              onChange={(e) => setSelectedSku(e.target.value)}
              aria-label="Choose SKU"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs sm:col-span-2"
            >
              <option value="">Choose SKU…</option>
              {cbeRows.map((s) => (
                <option key={s.sku} value={s.sku}>
                  {s.name} · {s.barcode} (Avail: {availableOf(s)})
                </option>
              ))}
            </select>
            <input
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              type="number"
              min="1"
              aria-label="Receive quantity"
              placeholder="Quantity"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs"
            />
            <input
              value={batchNo}
              onChange={(e) => setBatchNo(e.target.value)}
              placeholder="Batch no (optional)"
              aria-label="Batch number"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs"
            />
            <input
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              type="date"
              aria-label="Expiry date"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs"
            />
            <BigButton
              disabled={!selectedSku || Number(qty) <= 0}
              onClick={() =>
                runAsync(
                  () => receiveGoods(actor, selectedSku, "wh-cbe-01", Number(qty), batchNo || undefined, expiryDate || undefined),
                  "Goods received into On-hand stock."
                ).then((ok) => {
                  if (ok) {
                    setBatchNo("");
                    setExpiryDate("");
                  }
                })
              }
            >
              Receive
            </BigButton>
          </div>
        </Panel>

        <Panel title={`Recent receipts (${recentReceipts.length})`} testId="recent-receipts-list">
          {recentReceipts.length === 0 ? (
            <EmptyNote>No goods receipts recorded yet.</EmptyNote>
          ) : (
            <ul className="divide-y divide-gray-100 text-xs">
              {recentReceipts.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <strong className="font-mono text-[#17231E]">{m.sku}</strong> · +{m.qty} units ({m.reference})
                  </span>
                  <span className="text-gray-500">
                    {m.by} · {fmtTime(m.at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
