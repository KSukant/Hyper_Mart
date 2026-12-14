'use client';
/** Support decides return requests and books the pickup. After that the warehouse inspects the item
 *  and Finance releases the refund; Support can follow every step here to answer the customer. */
import { useState } from 'react';
import { Empty, PageHead, Panel, ReturnBadge, StaffSelect, Stat, btnCls, inputCls, report, timeAgo } from '@/components/hub/ui';
import { useHub, productName, staffName, type HubReturn } from '@/store/hub';
import { useStaffUser } from '@/store/staffSession';
import type { StaffMember } from '@/lib/staff';
import { formatINR } from '@/lib/format';

function Decide({ r, me }: { r: HubReturn; me: StaffMember }) {
  const [note, setNote] = useState('');
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note to customer (needed to reject)" className={`${inputCls} min-w-0 flex-1`} />
      <button className={btnCls()} onClick={() => report(useHub.getState().decideReturn(r.id, true, note, me), `${r.id} approved`)}>Approve</button>
      <button className={btnCls('danger')} onClick={() => report(useHub.getState().decideReturn(r.id, false, note, me), `${r.id} rejected`)}>Reject</button>
    </div>
  );
}

function Schedule({ r, me }: { r: HubReturn; me: StaffMember }) {
  const staff = useHub((s) => s.staff);
  const wh = useHub((s) => s.orders.find((o) => o.id === r.orderId)?.warehouseId);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold text-neutral-600">Book pickup with</span>
      <StaffSelect staff={staff} role="delivery_partner" warehouseId={wh} onChange={(id) => report(useHub.getState().schedulePickup(r.id, id, me), `Pickup booked with ${staffName(staff, id)}`)} placeholder="Delivery partner…" />
    </div>
  );
}

export default function SupportReturnsPage() {
  const me = useStaffUser('support');
  const returns = useHub((s) => s.returns);
  const staff = useHub((s) => s.staff);
  const [tab, setTab] = useState<'action' | 'all'>('action');
  const needs = returns.filter((r) => r.status === 'requested' || r.status === 'approved');
  const list = tab === 'action' ? needs : returns;
  if (!me) return null;
  return (
    <div className="space-y-6">
      <PageHead title="Returns & refunds" subtitle="Approve or reject requests, then book a pickup. Warehouse inspects; Finance pays out." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="To decide" value={returns.filter((r) => r.status === 'requested').length} tone="amber" />
        <Stat label="Need a pickup" value={returns.filter((r) => r.status === 'approved').length} tone="amber" />
        <Stat label="With warehouse" value={returns.filter((r) => ['pickup_scheduled', 'picked_up'].includes(r.status)).length} />
        <Stat label="Refunded" value={returns.filter((r) => r.status === 'refunded').length} tone="green" />
      </div>
      <div className="flex gap-2">
        {(['action', 'all'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`rounded-full px-3.5 py-1.5 text-xs font-bold ring-1 ${tab === t ? 'bg-[#033129] text-white ring-[#033129]' : 'bg-white text-neutral-700 ring-neutral-200'}`}>{t === 'action' ? `Needs action (${needs.length})` : `All returns (${returns.length})`}</button>
        ))}
      </div>
      <Panel title={tab === 'action' ? 'Needs action' : 'All returns'}>
        {list.length === 0 ? <Empty>Nothing waiting. New requests from customers appear here instantly.</Empty> : (
          <ul className="space-y-3">
            {list.map((r) => (
              <li key={r.id} className="rounded-xl border border-neutral-200 p-4" data-testid="support-return">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-extrabold">{r.id} <span className="font-semibold text-neutral-400">· {r.orderId}</span></p>
                    <p className="text-sm">{productName(r.productId)} × {r.qty} · {formatINR(r.amount)} · {r.customerName}</p>
                    <p className="text-xs text-neutral-500">{r.reason}{r.notes ? ` — “${r.notes}”` : ''} · {timeAgo(r.createdAt)}</p>
                    {r.pickupPartnerId && <p className="text-xs text-neutral-500">Pickup: {staffName(staff, r.pickupPartnerId)}</p>}
                    {r.inspectionNote && <p className="text-xs text-neutral-500">Inspection: {r.inspectionNote}</p>}
                  </div>
                  <ReturnBadge status={r.status} />
                </div>
                {r.status === 'requested' && <Decide r={r} me={me} />}
                {r.status === 'approved' && <Schedule r={r} me={me} />}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
