import { useMemo } from "react";
import { Link } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { Panel } from "@/components/hub/ui";
import { availableOf, useHm } from "@/store/hm";
import { isTodayIso } from "@/components/warehouse/worker/workerUtils";

export default function InventoryOfficerMyDayPage() {
  const gate = useGateStaff();
  const stock = useHm((s) => s.stock);
  const stockAdjustments = useHm((s) => s.stockAdjustments);
  const stockMovements = useHm((s) => s.stockMovements);

  const stats = useMemo(() => {
    const cbe = stock.filter((r) => r.warehouseId === "wh-cbe-01");
    return {
      receiptsToday: stockMovements.filter((m) => m.reason === "received" && isTodayIso(m.at)).length,
      pendingAdj: stockAdjustments.filter((a) => a.status === "pending").length,
      lowStock: cbe.filter((r) => availableOf(r) <= r.reorderLevel).length,
      damaged: cbe.filter((r) => r.damaged > 0).length,
    };
  }, [stock, stockAdjustments, stockMovements]);

  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="INVENTORY_OFFICER" roleTitle="Inventory Officer · My day" currentStep={1}>
      <div className="mx-auto max-w-4xl space-y-5" data-testid="inventory-my-day">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">My day</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            {gate.staff.name} ({gate.staff.employeeId}) · Warehouse: Coimbatore (wh-cbe-01)
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Link to="/warehouse/worker/inventory-officer/receiving" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Receipts today</p>
            <p className="mt-1 font-display text-2xl font-black text-emerald-700">{stats.receiptsToday}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">Open Receiving →</p>
          </Link>
          <Link to="/warehouse/worker/inventory-officer/adjustments" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Pending adjustments</p>
            <p className="mt-1 font-display text-2xl font-black text-amber-700">{stats.pendingAdj}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">Open Adjustments →</p>
          </Link>
          <Link to="/warehouse/worker/inventory-officer/damaged" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Damaged SKUs</p>
            <p className="mt-1 font-display text-2xl font-black text-rose-700">{stats.damaged}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">Open Damaged →</p>
          </Link>
          <Link to="/warehouse/worker/inventory-officer/lookup" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Low stock SKUs</p>
            <p className="mt-1 font-display text-2xl font-black text-[#17231E]">{stats.lowStock}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">Open Stock lookup →</p>
          </Link>
        </div>

        <Panel title="Inventory workspace" subtitle="Receive inbound goods, raise adjustment requests for manager approval, log damaged stock, or inspect SKU levels.">
          <div className="flex flex-wrap gap-3">
            <Link to="/warehouse/worker/inventory-officer/receiving" className="rounded-xl bg-[#087A4A] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#065E39]">
              Receive goods
            </Link>
            <Link to="/warehouse/worker/inventory-officer/adjustments" className="rounded-xl border border-[#087A4A] px-4 py-2.5 text-xs font-bold text-[#087A4A] hover:bg-[#EAF7EF]">
              New adjustment request
            </Link>
          </div>
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
