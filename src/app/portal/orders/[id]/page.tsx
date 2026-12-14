'use client';
import { useParams } from 'next/navigation';
import { OrderDetail } from '@/components/hub/OrderDetail';
import { btnCls, report } from '@/components/hub/ui';
import { useHub } from '@/store/hub';
import { useStaffUser } from '@/store/staffSession';
import { can } from '@/lib/staff';

export default function OpsOrderPage() {
  const { id } = useParams<{ id: string }>();
  const me = useStaffUser('operations');
  const o = useHub((s) => s.orders.find((x) => x.id === decodeURIComponent(id)));
  const release = o?.fulfilment.stage === 'awaiting_release' && can(me, 'orders.release') && me
    ? <button className={btnCls()} onClick={() => report(useHub.getState().releaseOrder(o.id, me), `${o.id} released to the warehouse`)}>Release to warehouse</button>
    : null;
  return <OrderDetail id={id} backHref="/portal/orders" backLabel="All orders" actions={release} />;
}
