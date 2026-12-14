"use client";
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { AuditLog } from "@/components/hub/AuditLog";
import { PageHead, Panel } from "@/components/hub/ui";

export default function WarehouseAuditLogPage() {
  return (
    <WarehouseManagerShell title="Audit Log">
      <div className="space-y-6">
        <PageHead title="Warehouse audit log" subtitle="Every assignment, pick, pack, QC decision, handover and stock change, with who did it." />
        <Panel title="Activity"><AuditLog portal="warehouse" /></Panel>
      </div>
    </WarehouseManagerShell>
  );
}
