'use client';
import { AuditLog } from '@/components/hub/AuditLog';
import { PageHead, Panel } from '@/components/hub/ui';

export default function AdminAuditPage() {
  return (
    <div className="space-y-6">
      <PageHead title="Audit log" subtitle="Every action in every portal, including staff role changes." />
      <Panel title="Activity"><AuditLog /></Panel>
    </div>
  );
}
