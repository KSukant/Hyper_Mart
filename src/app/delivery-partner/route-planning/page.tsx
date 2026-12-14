'use client';
/** Today's stops in one list: deliveries and return pickups, grouped by area. */
import Link from 'next/link';
import { MapPin } from 'lucide-react';
import { Badge, Empty, PageHead, Panel } from '@/components/hub/ui';
import { useDeliveryWork } from '@/components/hub/useDeliveryWork';
import { useHub, productName } from '@/store/hub';

export default function RoutePlanningPage() {
  const { active, pickups } = useDeliveryWork();
  const orders = useHub((s) => s.orders);
  const stops = [
    ...active.map((o) => ({ key: o.id, area: o.address.city, place: o.address.line1, who: o.customerName, kind: 'Delivery' as const, href: `/delivery-partner/tasks/${o.id}`, what: o.id })),
    ...pickups.map((r) => {
      const o = orders.find((x) => x.id === r.orderId);
      return { key: r.id, area: o?.address.city ?? '—', place: o?.address.line1 ?? '', who: r.customerName, kind: 'Pickup' as const, href: '/delivery-partner/returns', what: `${r.id} · ${productName(r.productId)}` };
    }),
  ];
  const areas = [...new Set(stops.map((s) => s.area))];
  return (
    <div className="space-y-6">
      <PageHead title="Route planning" subtitle={`${stops.length} stop${stops.length === 1 ? '' : 's'} today, grouped by area.`} />
      {stops.length === 0 ? <Empty>No stops yet.</Empty> : areas.map((a) => (
        <Panel key={a} title={a}>
          <ol className="space-y-2">
            {stops.filter((s) => s.area === a).map((s, i) => (
              <li key={s.key}>
                <Link href={s.href} className="flex items-center justify-between gap-3 rounded-xl bg-neutral-50 p-3 text-sm hover:bg-neutral-100">
                  <span className="flex items-center gap-3"><span className="grid h-7 w-7 place-items-center rounded-full bg-[#033129] text-xs font-bold text-white">{i + 1}</span><span><b>{s.what}</b><span className="block text-xs text-neutral-500"><MapPin className="mr-1 inline h-3 w-3" />{s.place} · {s.who}</span></span></span>
                  <Badge tone={s.kind === 'Delivery' ? 'blue' : 'violet'}>{s.kind}</Badge>
                </Link>
              </li>
            ))}
          </ol>
        </Panel>
      ))}
    </div>
  );
}
