'use client';
/** Return pickups Support scheduled for this partner. Collected items go back to the warehouse for inspection. */
import { Empty, PageHead, Panel, ReturnBadge, btnCls, report } from '@/components/hub/ui';
import { useDeliveryWork } from '@/components/hub/useDeliveryWork';
import { useHub, productName } from '@/store/hub';

export default function DeliveryReturnsPage() {
  const { me, pickups, pickedUp } = useDeliveryWork();
  const orders = useHub((s) => s.orders);
  return (
    <div className="space-y-6">
      <PageHead title="Returns and handover" subtitle="Collect the item, then drop it at the warehouse returns desk." />
      <Panel title="Pickups to do">
        {pickups.length === 0 ? <Empty>No pickups scheduled for you.</Empty> : (
          <ul className="divide-y divide-neutral-100">
            {pickups.map((r) => {
              const o = orders.find((x) => x.id === r.orderId);
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div><b>{r.id}</b> · {productName(r.productId)} × {r.qty}<p className="text-xs text-neutral-500">{r.customerName}{o ? ` · ${o.address.line1}, ${o.address.city}` : ''} · {r.reason}</p></div>
                  <button className={btnCls()} onClick={() => report(useHub.getState().pickupReturn(r.id, me), `${r.id} collected — taken to the warehouse`)}>Collected from customer</button>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      {pickedUp.length > 0 && (
        <Panel title="Collected">
          <ul className="divide-y divide-neutral-100 text-sm">{pickedUp.map((r) => <li key={r.id} className="flex justify-between py-2"><span><b>{r.id}</b> · {productName(r.productId)}</span><ReturnBadge status={r.status} /></li>)}</ul>
        </Panel>
      )}
    </div>
  );
}
