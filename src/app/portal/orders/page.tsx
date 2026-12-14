'use client';
/** Every order on the platform, live. Operations releases new orders to their warehouse; from then on
 *  the warehouse manager owns them. */
import { useState } from 'react';
import Link from 'next/link';
import { Badge, Empty, OrderItems, PageHead, Panel, StageBadge, Stat, btnCls, inputCls, report, selectCls, timeAgo } from '@/components/hub/ui';
import { useHub, type FulfilmentStage } from '@/store/hub';
import { useStaffUser } from '@/store/staffSession';
import { can } from '@/lib/staff';
import { getWarehouse } from '@/lib/catalog';
import { formatINR } from '@/lib/format';

const FILTERS: { id: string; label: string; stages?: FulfilmentStage[] }[] = [
  { id: 'all', label: 'All' },
  { id: 'release', label: 'To release', stages: ['awaiting_release'] },
  { id: 'floor', label: 'In warehouse', stages: ['awaiting_pick', 'picking', 'awaiting_pack', 'packing', 'awaiting_qc', 'ready_to_ship'] },
  { id: 'road', label: 'Out for delivery', stages: ['out_for_delivery', 'delivery_failed'] },
  { id: 'done', label: 'Delivered', stages: ['delivered'] },
  { id: 'cancelled', label: 'Cancelled', stages: ['cancelled'] },
];

export default function OpsOrdersPage() {
  const me = useStaffUser('operations');
  const orders = useHub((s) => s.orders);
  const [f, setF] = useState('all');
  const [q, setQ] = useState('');
  const [wh, setWh] = useState('all');
  const filter = FILTERS.find((x) => x.id === f)!;
  const whs = [...new Set(orders.map((o) => o.warehouseId))];
  const rows = [...orders]
    .sort((a, b) => b.placedAt.localeCompare(a.placedAt))
    .filter((o) => !filter.stages || filter.stages.includes(o.fulfilment.stage))
    .filter((o) => wh === 'all' || o.warehouseId === wh)
    .filter((o) => !q || `${o.id} ${o.customerName}`.toLowerCase().includes(q.toLowerCase()));
  const toRelease = orders.filter((o) => o.fulfilment.stage === 'awaiting_release');
  const releaseAll = () => {
    if (!me) return;
    toRelease.forEach((o) => useHub.getState().releaseOrder(o.id, me));
    report({ ok: true }, `${toRelease.length} order${toRelease.length === 1 ? '' : 's'} released`);
  };

  return (
    <div className="space-y-6">
      <PageHead title="Orders" subtitle="Live across every warehouse. Release new orders so the warehouse can start picking."
        right={can(me, 'orders.release') && toRelease.length > 0 ? <button className={btnCls()} onClick={releaseAll}>Release all ({toRelease.length})</button> : undefined} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Waiting for release" value={toRelease.length} tone={toRelease.length ? 'amber' : 'green'} />
        <Stat label="In warehouses" value={orders.filter((o) => FILTERS[2].stages!.includes(o.fulfilment.stage)).length} />
        <Stat label="Out for delivery" value={orders.filter((o) => o.fulfilment.stage === 'out_for_delivery').length} />
        <Stat label="Failed deliveries" value={orders.filter((o) => o.fulfilment.stage === 'delivery_failed').length} tone="red" />
      </div>
      <Panel title="All orders" right={
        <div className="flex flex-wrap gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Order or customer" className={`${inputCls} py-1.5`} />
          <select aria-label="Warehouse" className={selectCls} value={wh} onChange={(e) => setWh(e.target.value)}>
            <option value="all">All warehouses</option>
            {whs.map((w) => <option key={w} value={w}>{getWarehouse(w)?.name ?? w}</option>)}
          </select>
        </div>
      }>
        <div className="mb-4 flex flex-wrap gap-2">
          {FILTERS.map((x) => (
            <button key={x.id} onClick={() => setF(x.id)} className={`rounded-full px-3.5 py-1.5 text-xs font-bold ring-1 ${f === x.id ? 'bg-[#033129] text-white ring-[#033129]' : 'bg-white text-neutral-700 ring-neutral-200'}`}>{x.label}</button>
          ))}
        </div>
        {rows.length === 0 ? <Empty>No orders match.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="text-[11px] uppercase tracking-wider text-neutral-500">
                <tr><th className="pb-2">Order</th><th className="pb-2">Items</th><th className="pb-2">Warehouse</th><th className="pb-2">Total</th><th className="pb-2">Stage</th><th className="pb-2" /></tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {rows.map((o) => (
                  <tr key={o.id} data-testid="ops-order-row">
                    <td className="py-3 pr-3"><Link href={`/portal/orders/${o.id}`} className="font-bold text-[#087A4A] hover:underline">{o.id}</Link><p className="text-xs text-neutral-500">{o.customerName} · {timeAgo(o.placedAt)}</p></td>
                    <td className="py-3 pr-3"><OrderItems order={o} compact /></td>
                    <td className="py-3 pr-3 text-xs">{getWarehouse(o.warehouseId)?.name ?? o.warehouseId}</td>
                    <td className="py-3 pr-3 font-semibold">{formatINR(o.charges.total)} {o.payment.method === 'cod' && <Badge tone="amber">COD</Badge>}</td>
                    <td className="py-3 pr-3"><StageBadge stage={o.fulfilment.stage} /></td>
                    <td className="py-3 text-right">
                      {o.fulfilment.stage === 'awaiting_release' && me && can(me, 'orders.release') && (
                        <button className={btnCls()} onClick={() => report(useHub.getState().releaseOrder(o.id, me), `${o.id} released to ${getWarehouse(o.warehouseId)?.name ?? 'the warehouse'}`)}>Release</button>
                      )}
                    </td>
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
