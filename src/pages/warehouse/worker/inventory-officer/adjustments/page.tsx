import { useMemo, useState } from "react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { ActionMessage, BigButton, EmptyNote, Panel, StatusPill, fmtTime, useHubAction } from "@/components/hub/ui";
import { availableOf, useHm } from "@/store/hm";
import { staffActor } from "@/lib/api/types";
import { requestStockAdjustment } from "@/lib/api/inventory";

export default function InventoryOfficerAdjustmentsPage() {
  const gate = useGateStaff();
  const stock = useHm((s) => s.stock);
  const adjustments = useHm((s) => s.stockAdjustments);
  const { msg, runAsync } = useHubAction();

  const [selectedSku, setSelectedSku] = useState("");
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");

  const cbeRows = useMemo(() => stock.filter((r) => r.warehouseId === "wh-cbe-01").slice(0, 50), [stock]);
  const sortedAdj = useMemo(() => [...adjustments].sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)), [adjustments]);

  if (!gate) return null;
  const actor = staffActor(gate.staff);

  return (
    <WarehouseWorkerShell role="INVENTORY_OFFICER" roleTitle="Inventory Officer · Stock adjustments" currentStep={3}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="inventory-adjustments">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Stock adjustments</h1>
          <p className="text-xs text-gray-500 mt-0.5">Submit stock adjustment requests. Warehouse Manager approval is required before On-hand changes.</p>
        </div>

        <ActionMessage msg={msg} />

        <Panel title="Request stock adjustment">
          <div className="grid gap-3 sm:grid-cols-3">
            <select
              value={selectedSku}
              onChange={(e) => setSelectedSku(e.target.value)}
              aria-label="Choose SKU"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs sm:col-span-3"
            >
              <option value="">Choose SKU…</option>
              {cbeRows.map((s) => (
                <option key={s.sku} value={s.sku}>
                  {s.name} (Avail: {availableOf(s)})
                </option>
              ))}
            </select>
            <input
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
              placeholder="Delta (-2 or +5)"
              aria-label="Quantity delta"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs"
            />
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason…"
              aria-label="Adjustment reason"
              className="h-10 rounded-xl border border-gray-300 px-3 text-xs sm:col-span-2"
            />
            <div className="sm:col-span-3">
              <BigButton
                tone="warn"
                disabled={!selectedSku || !delta || Number(delta) === 0 || !reason.trim()}
                onClick={() =>
                  runAsync(() => requestStockAdjustment(actor, selectedSku, "wh-cbe-01", Number(delta), reason), "Adjustment requested.").then(
                    (ok) => {
                      if (ok) {
                        setDelta("");
                        setReason("");
                      }
                    }
                  )
                }
              >
                Request Adj
              </BigButton>
            </div>
          </div>
        </Panel>

        <Panel title={`Adjustment requests (${sortedAdj.length})`} testId="officer-adjustments-list">
          {sortedAdj.length === 0 ? (
            <EmptyNote>No stock adjustment requests submitted yet.</EmptyNote>
          ) : (
            <ul className="divide-y divide-gray-100 text-xs">
              {sortedAdj.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <p>
                      <strong className="font-mono text-[#17231E]">{a.id}</strong> · {a.sku} ·{" "}
                      <span className="font-mono font-bold">{a.qtyDelta > 0 ? `+${a.qtyDelta}` : a.qtyDelta}</span> · {a.reason}
                    </p>
                    <p className="text-gray-500">
                      Requested {fmtTime(a.requestedAt)}
                      {a.decisionNote ? ` · Manager note: ${a.decisionNote}` : ""}
                    </p>
                  </div>
                  <StatusPill status={a.status} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
