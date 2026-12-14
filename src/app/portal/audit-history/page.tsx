'use client';
/** Shared audit history, opened from Support, Finance or Operations. */
import { AuditLog } from '@/components/hub/AuditLog';
import { PageHead, Panel } from '@/components/hub/ui';

export default function AuditHistoryPage() {
  return (
    <div className="space-y-6">
      <PageHead title="Audit history" subtitle="Who did what, across every portal. Search an order ID to see its whole chain." />
      <Panel title="Activity"><AuditLog /></Panel>
    </div>
  );
}
