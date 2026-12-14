'use client';
/** Failed delivery attempts. The customer and the warehouse see the reason straight away. */
import Link from 'next/link';
import { Empty, PageHead, Panel, btnCls, report } from '@/components/hub/ui';
import { useDeliveryWork } from '@/components/hub/useDeliveryWork';
import { useHub } from '@/store/hub';

export default function DeliveryExceptionsPage() {
  const { me, failed } = useDeliveryWork();
  return (
    <div className="space-y-6">
      <PageHead title="Exceptions" subtitle="Parcels you couldn't deliver. Try again when the customer is ready." />
      <Panel title="Failed attempts">
        {failed.length === 0 ? <Empty>No failed deliveries.</Empty> : (
          <ul className="divide-y divide-neutral-100">
            {failed.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div><Link href={`/delivery-partner/tasks/${o.id}`} className="font-bold text-[#087A4A]">{o.id}</Link> · {o.customerName}<p className="text-xs text-rose-700">{o.fulfilment.failReason}</p></div>
                <button className={btnCls()} onClick={() => report(useHub.getState().retryDelivery(o.id, me), `${o.id} back on your route`)}>Try again</button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
