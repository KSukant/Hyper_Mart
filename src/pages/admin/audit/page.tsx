import { AuditLogPanel } from "@/components/hub/HubPanels";

export default function AuditLogDirectPage() {
  return (
    <div className="space-y-6">
      <AuditLogPanel title="System Audit Log" />
    </div>
  );
}
