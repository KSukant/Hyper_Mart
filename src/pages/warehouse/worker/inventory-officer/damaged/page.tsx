import { useMemo, useState } from "react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { ActionMessage, BigButton, EmptyNote, Panel, useHubAction } from "@/components/hub/ui";
import { availableOf, useHm } from "@/store/hm";
import { staffActor } from "@/lib/api/types";
import { requestStockAdjustment } from "@/lib/api/inventory";

export default function InventoryDamagedPage() {
  const gate = useGateStaff();
  const stock = useHm((s) => s.stock);
  const { msg, runAsync } = useHubAction();

  const [selectedSku, setSelectedSku] = useState("");
  const [qty, setQty] = useState("1");
  const [kind, setKind] = useState<"Damaged" | "Expired">("Damaged");
  const [note, setNote] = useState("");

  const cbeRows = useMemo(() => stock.filter((r) => r.warehouseId === "wh-cbe-01"), [stock]);
  const damagedRows = useMemo(() => cbeRows.filter((r) => r.damaged > 0), [cbeRows]);

  if (!gate) return null;
  const actor = staffActor(gate.staff);

  return (
    <WarehouseWorkerShell role="INVENTORY_OFFICER" roleTitle="Inventory Officer · Damaged & expiry" currentStep={4}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="inventory-damaged">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Damaged &amp; expiry</h1>
          <p className="text-xs text-gray-500 mt-0.5">Report damaged or expired stock for Warehouse Manager write-off approval.</p>
        </div>

        <ActionMessage msg={msg} />

        <Panel title="Report damaged or expired units">
          <div className="grid gap-3 sm:grid-cols-3">
            <select
              value={selectedSku}
              onChange={(e) => setSelectedSku(e.target.value)}
              aria-label="Choose SKU"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs sm:col-span-3"
            >
              <option value="">Choose SKU…</option>
              {cbeRows.slice(0, 50).map((s) => (
                <option key={s.sku} value={s.sku}>
                  {s.name} (Avail: {availableOf(s)})
                </option>
              ))}
            </select>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as "Damaged" | "Expired")}
              aria-label="Issue type"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs"
            >
              <option value="Damaged">Damaged</option>
              <option value="Expired">Expired</option>
            </select>
            <input
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              type="number"
              min="1"
              aria-label="Damaged quantity"
              placeholder="Qty"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs"
            />
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Batch / damage note…"
              aria-label="Damage note"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs"
            />
            <div className="sm:col-span-3">
              <BigButton
                tone="danger"
                disabled={!selectedSku || Number(qty) <= 0}
                onClick={() =>
                  runAsync(
                    () =>
                      requestStockAdjustment(
                        actor,
                        selectedSku,
                        "wh-cbe-01",
                        -Math.abs(Number(qty)),
                        `${kind}${note.trim() ? `: ${note.trim()}` : ""}`
                      ),
                    `${kind} write-off request submitted.`
                  ).then((ok) => {
                    if (ok) setNote("");
                  })
                }
              >
                Submit {kind} Report
              </BigButton>
            </div>
          </div>
        </Panel>

        <Panel title={`SKUs with damaged units (${damagedRows.length})`} testId="damaged-sku-list">
          {damagedRows.length === 0 ? (
            <EmptyNote>No SKUs currently marked with damaged stock.</EmptyNote>
          ) : (
            <ul className="divide-y divide-gray-100 text-xs">
              {damagedRows.map((r) => (
                <li key={r.sku} className="flex items-center justify-between py-2">
                  <span>
                    <strong>{r.name}</strong> · <span className="font-mono text-gray-500">{r.bin}</span>
                  </span>
                  <span className="font-mono font-bold text-rose-700">{r.damaged} damaged</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
