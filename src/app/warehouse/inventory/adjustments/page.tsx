"use client";
/** Stock corrections for this warehouse. The same desk the inventory officer uses. */
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { StockDesk } from "@/components/hub/StockDesk";
import { PageHead, Panel } from "@/components/hub/ui";
import { useStaffUser } from "@/store/staffSession";

function Adjustments() {
  const me = useStaffUser("warehouse")!;
  return (
    <div className="space-y-6">
      <PageHead title="Stock adjustments" subtitle="Every change is logged with who made it and why, and the shop shows the new count at once." />
      <Panel title="Stock on hand"><StockDesk actor={me} warehouseId={me.warehouseId ?? "wh-cbe-01"} /></Panel>
    </div>
  );
}

export default function StockAdjustmentsPage() {
  return <WarehouseManagerShell title="Stock Adjustments"><Adjustments /></WarehouseManagerShell>;
}
