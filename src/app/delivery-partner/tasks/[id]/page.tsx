'use client';
/** One delivery: where to go, what to collect, and the customer's code as proof of delivery. */
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, MapPin, Phone } from 'lucide-react';
import { Badge, Empty, OrderItems, PageHead, Panel, StageBadge, btnCls, inputCls, report, selectCls } from '@/components/hub/ui';
import { FAIL_REASONS } from '@/components/hub/useDeliveryWork';
import { useHub } from '@/store/hub';
import { useStaffUser } from '@/store/staffSession';
import { formatINR } from '@/lib/format';

export default function DeliveryTaskPage() {
  const { id } = useParams<{ id: string }>();
  const me = useStaffUser('delivery')!;
  const o = useHub((s) => s.orders.find((x) => x.id === decodeURIComponent(id)));
  const [otp, setOtp] = useState('');
  const [reason, setReason] = useState(FAIL_REASONS[0]);
  if (!o || o.fulfilment.deliveryPartnerId !== me.id) return <Empty>This parcel isn&apos;t on your route.</Empty>;
  const hub = useHub.getState;
  const cod = o.payment.method === 'cod';
  return (
    <div className="space-y-6">
      <Link href="/delivery-partner/tasks" className="inline-flex items-center gap-1 text-sm font-semibold text-neutral-500 hover:text-neutral-900"><ArrowLeft className="h-4 w-4" /> Delivery tasks</Link>
      <PageHead title={o.id} subtitle={`Label ${o.fulfilment.awb ?? '—'}`} right={<StageBadge stage={o.fulfilment.stage} />} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Customer">
          <p className="text-base font-bold">{o.customerName}</p>
          <p className="mt-1 flex items-start gap-1.5 text-sm text-neutral-700"><MapPin className="mt-0.5 h-4 w-4 shrink-0" />{o.address.line1}{o.address.line2 ? `, ${o.address.line2}` : ''}, {o.address.city} {o.address.pincode}</p>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-neutral-700"><Phone className="h-4 w-4" />{o.customerPhone}</p>
          <div className="mt-3">{cod ? <Badge tone="amber">Collect cash {formatINR(o.charges.total)}</Badge> : <Badge tone="green">Prepaid — nothing to collect</Badge>}</div>
        </Panel>
        <Panel title="Parcel"><OrderItems order={o} /></Panel>
      </div>
      {o.fulfilment.stage === 'out_for_delivery' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel title="Hand over" subtitle="The customer reads the delivery code from their order page.">
            <div className="flex flex-wrap gap-2">
              <input aria-label="Delivery code" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="4-digit code" className={`${inputCls} w-36 text-center text-lg font-bold tracking-[0.3em]`} />
              <button className={btnCls()} disabled={otp.length !== 4} onClick={() => report(hub().deliver(o.id, otp, me), cod ? `Delivered — ${formatINR(o.charges.total)} cash collected` : 'Delivered')}>
                {cod ? `Collected ${formatINR(o.charges.total)} · Delivered` : 'Mark delivered'}
              </button>
            </div>
          </Panel>
          <Panel title="Couldn't deliver?">
            <div className="flex flex-wrap gap-2">
              <select aria-label="Reason" className={selectCls} value={reason} onChange={(e) => setReason(e.target.value)}>{FAIL_REASONS.map((r) => <option key={r}>{r}</option>)}</select>
              <button className={btnCls('danger')} onClick={() => report(hub().failDelivery(o.id, reason, me), 'Attempt recorded — the customer and warehouse can see it')}>Record failed attempt</button>
            </div>
          </Panel>
        </div>
      )}
      {o.fulfilment.stage === 'delivery_failed' && (
        <Panel title="Failed attempt" subtitle={o.fulfilment.failReason}>
          <button className={btnCls()} onClick={() => report(hub().retryDelivery(o.id, me), 'Back on your route')}>Try again</button>
        </Panel>
      )}
      {o.fulfilment.stage === 'delivered' && <Panel title="Delivered"><p className="text-sm text-neutral-600">Done. {cod ? 'Deposit the cash from COD collection.' : ''}</p></Panel>}
    </div>
  );
}
