'use client';
/** Delivery partner home: today's route at a glance. */
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Empty, PageHead, Panel, StageBadge, Stat } from '@/components/hub/ui';
import { useDeliveryWork } from '@/components/hub/useDeliveryWork';
import { formatINR } from '@/lib/format';
import { productName } from '@/store/hub';

export default function DeliveryDashboardPage() {
  const { me, active, failed, delivered, pickups, cod } = useDeliveryWork();
  const cash = cod.filter((c) => c.status === 'with_partner').reduce((a, c) => a + c.amount, 0);
  const next = active[0];
  return (
    <div className="space-y-6">
      <PageHead title={`Hi ${me.name.split(' ')[0]}`} subtitle="Your deliveries and pickups, live from the warehouse." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="To deliver" value={active.length} tone={active.length ? 'amber' : 'green'} />
        <Stat label="Return pickups" value={pickups.length} />
        <Stat label="Delivered" value={delivered.length} tone="green" />
        <Stat label="Cash to deposit" value={formatINR(cash)} tone={cash ? 'amber' : 'green'} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Next stop" right={<Link href="/delivery-partner/tasks" className="text-xs font-bold text-[#087A4A]">All tasks →</Link>}>
          {next ? (
            <Link href={`/delivery-partner/tasks/${next.id}`} className="flex items-center justify-between gap-3 rounded-xl bg-neutral-50 p-4">
              <div><p className="font-extrabold">{next.id}</p><p className="text-sm text-neutral-600">{next.customerName} · {next.address.line1}, {next.address.city}</p></div>
              <ArrowRight className="h-5 w-5 text-[#087A4A]" />
            </Link>
          ) : <Empty>No parcels on your route right now.</Empty>}
          {failed.length > 0 && <p className="mt-3 text-sm font-semibold text-rose-700">{failed.length} failed attempt{failed.length > 1 ? 's' : ''} to retry — <Link href="/delivery-partner/exceptions" className="underline">see exceptions</Link></p>}
        </Panel>
        <Panel title="Return pickups" right={<Link href="/delivery-partner/returns" className="text-xs font-bold text-[#087A4A]">Pickups →</Link>}>
          {pickups.length ? (
            <ul className="divide-y divide-neutral-100 text-sm">{pickups.map((r) => <li key={r.id} className="py-2"><b>{r.id}</b> · {productName(r.productId)} · {r.customerName}</li>)}</ul>
          ) : <Empty>No pickups scheduled.</Empty>}
        </Panel>
      </div>
      {delivered.length > 0 && (
        <Panel title="Delivered">
          <ul className="divide-y divide-neutral-100 text-sm">{delivered.slice(0, 6).map((o) => <li key={o.id} className="flex justify-between py-2"><span><b>{o.id}</b> · {o.customerName}</span><StageBadge stage={o.fulfilment.stage} /></li>)}</ul>
        </Panel>
      )}
    </div>
  );
}
