'use client';
/** Refunds created when the warehouse passes a returned item (or a prepaid order is cancelled).
 *  Only the Finance Manager can release them; the customer's order page updates at once. */
import { Badge, Empty, PageHead, Panel, Stat, btnCls, report, timeAgo } from '@/components/hub/ui';
import { useHub } from '@/store/hub';
import { useStaffUser } from '@/store/staffSession';
import { can } from '@/lib/staff';
import { formatINR } from '@/lib/format';

export default function RefundProcessingPage() {
  const me = useStaffUser('finance');
  const refunds = useHub((s) => s.refunds);
  const pending = refunds.filter((r) => r.status === 'pending');
  const released = refunds.filter((r) => r.status === 'released');
  const allowed = can(me, 'refunds.release');
  return (
    <div className="space-y-6">
      <PageHead title="Refund processing" subtitle={allowed ? 'Release refunds to the customer\'s original payment method.' : 'You can review refunds. Only the Finance Manager can release them.'} />
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Pending" value={pending.length} tone={pending.length ? 'amber' : 'green'} />
        <Stat label="Pending amount" value={formatINR(pending.reduce((a, r) => a + r.amount, 0))} />
        <Stat label="Released" value={formatINR(released.reduce((a, r) => a + r.amount, 0))} tone="green" />
      </div>
      <Panel title="Pending refunds">
        {pending.length === 0 ? <Empty>No refunds waiting.</Empty> : (
          <ul className="divide-y divide-neutral-100">
            {pending.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm" data-testid="refund-row">
                <div><b>{r.id}</b> · {r.orderId} · {r.customerName}<p className="text-xs text-neutral-500">{r.reason} · to {r.method.toUpperCase()} · {timeAgo(r.createdAt)}</p></div>
                <div className="flex items-center gap-3">
                  <span className="font-extrabold">{formatINR(r.amount)}</span>
                  {allowed && me && <button className={btnCls()} onClick={() => report(useHub.getState().releaseRefund(r.id, me), `${formatINR(r.amount)} refunded to ${r.customerName}`)}>Release</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {released.length > 0 && (
        <Panel title="Released">
          <ul className="divide-y divide-neutral-100 text-sm">
            {released.map((r) => <li key={r.id} className="flex justify-between py-2"><span><b>{r.id}</b> · {r.orderId} · {r.customerName}</span><span className="flex items-center gap-2">{formatINR(r.amount)} <Badge tone="green">by {r.releasedBy}</Badge></span></li>)}
          </ul>
        </Panel>
      )}
    </div>
  );
}
