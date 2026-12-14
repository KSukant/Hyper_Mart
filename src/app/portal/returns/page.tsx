'use client';
/** Operations view of every return in the pipeline (read-only: Support, Warehouse and Finance act on them). */
import { Empty, PageHead, Panel, ReturnBadge, Stat } from '@/components/hub/ui';
import { useHub, productName, staffName } from '@/store/hub';
import type { ReturnStatus } from '@/store/hub';
import { formatINR } from '@/lib/format';

const OWNER: Record<ReturnStatus, string> = {
  requested: 'Support', approved: 'Support', rejected: '—', pickup_scheduled: 'Delivery', picked_up: 'Warehouse',
  inspected_pass: 'Finance', inspected_fail: '—', refunded: '—',
};

export default function OpsReturnsPage() {
  const returns = useHub((s) => s.returns);
  const staff = useHub((s) => s.staff);
  const open = returns.filter((r) => OWNER[r.status] !== '—');
  return (
    <div className="space-y-6">
      <PageHead title="Returns pipeline" subtitle="Where every return is and which team holds it." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(['Support', 'Delivery', 'Warehouse', 'Finance'] as const).map((t) => <Stat key={t} label={`With ${t}`} value={open.filter((r) => OWNER[r.status] === t).length} />)}
      </div>
      <Panel title="All returns">
        {returns.length === 0 ? <Empty>No returns yet.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="text-[11px] uppercase tracking-wider text-neutral-500"><tr><th className="pb-2">Return</th><th className="pb-2">Item</th><th className="pb-2">Amount</th><th className="pb-2">Status</th><th className="pb-2">With</th></tr></thead>
              <tbody className="divide-y divide-neutral-100">
                {returns.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 pr-3"><b>{r.id}</b><p className="text-xs text-neutral-500">{r.orderId} · {r.customerName}</p></td>
                    <td className="py-2.5 pr-3">{productName(r.productId)} × {r.qty}</td>
                    <td className="py-2.5 pr-3">{formatINR(r.amount)}</td>
                    <td className="py-2.5 pr-3"><ReturnBadge status={r.status} /></td>
                    <td className="py-2.5 text-xs">{OWNER[r.status]}{r.status === 'pickup_scheduled' ? ` · ${staffName(staff, r.pickupPartnerId)}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
