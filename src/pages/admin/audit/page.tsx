import { AuditLogPanel } from "@/components/hub/HubPanels";
import { AdminAuditPanel } from "@/components/admin/AdminAuditPanel";
import { isApiDataSource } from "@/lib/api/http";

export default function AuditLogDirectPage() {
  return (
    <div className="space-y-6">
      {isApiDataSource() ? <AdminAuditPanel /> : <AuditLogPanel title="System Audit Log" />}
    </div>
  );
}
