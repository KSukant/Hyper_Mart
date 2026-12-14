'use client';
/** Parcels the warehouse handed to this partner. Open one to deliver it with the customer's code. */
import Link from 'next/link';
import { Badge, Empty, OrderItems, PageHead, Panel, StageBadge, Stat } from '@/components/hub/ui';
import { useDeliveryWork } from '@/components/hub/useDeliveryWork';
import { formatINR } from '@/lib/format';
import type { HubOrder } from '@/store/hub';

function TaskRow({ o }: { o: HubOrder }) {
  return (
    <li>
      <Link href={`/delivery-partner/tasks/${o.id}`} data-testid="delivery-task" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 p-4 transition hover:border-[#087A4A]">
        <div>
          <p className="text-sm font-extrabold">{o.id} {o.payment.method === 'cod' && <Badge tone="amber">Collect {formatINR(o.charges.total)}</Badge>}</p>
          <p className="text-sm text-neutral-700">{o.customerName} · {o.address.line1}, {o.address.city}</p>
          <OrderItems order={o} compact />
        </div>
        <StageBadge stage={o.fulfilment.stage} />
      </Link>
    </li>
  );
}

export default function DeliveryTasksPage() {
  const { active, failed, delivered, pickups } = useDeliveryWork();
  return (
    <div className="space-y-6">
      <PageHead title="Delivery tasks" subtitle="Ask the customer for the 4-digit delivery code shown on their order page." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="To deliver" value={active.length} tone={active.length ? 'amber' : 'green'} />
        <Stat label="Failed attempts" value={failed.length} tone="red" />
        <Stat label="Delivered" value={delivered.length} tone="green" />
        <Stat label="Return pickups" value={pickups.length} />
      </div>
      <Panel title="On my route">
        {active.length ? <ul className="space-y-3">{active.map((o) => <TaskRow key={o.id} o={o} />)}</ul> : <Empty>No parcels assigned. The warehouse manager hands parcels to you after quality check.</Empty>}
      </Panel>
      {failed.length > 0 && <Panel title="Failed attempts"><ul className="space-y-3">{failed.map((o) => <TaskRow key={o.id} o={o} />)}</ul></Panel>}
      {delivered.length > 0 && (
        <Panel title="Delivered">
          <ul className="divide-y divide-neutral-100 text-sm">{delivered.slice(0, 10).map((o) => <li key={o.id} className="flex justify-between py-2"><span><b>{o.id}</b> · {o.customerName}</span><StageBadge stage={o.fulfilment.stage} /></li>)}</ul>
        </Panel>
      )}
    </div>
  );
}
