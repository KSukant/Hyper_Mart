import { AuditLogPanel } from "@/components/hub/HubPanels";
import { AdminAuditPanel } from "@/components/admin/AdminAuditPanel";

export default function AuditLogDirectPage() {
  return (
    <div className="space-y-6">
      {(<AdminAuditPanel />)}
    </div>
  );
}
