'use client';
/** Cash collected on delivery. Deposit it at the hub; Finance then settles it. */
import { Badge, Empty, PageHead, Panel, Stat, btnCls, report, timeAgo } from '@/components/hub/ui';
import { useDeliveryWork } from '@/components/hub/useDeliveryWork';
import { useHub } from '@/store/hub';
import { formatINR } from '@/lib/format';

const LABEL = { with_partner: ['With you', 'amber'], deposited: ['Deposited — waiting for Finance', 'blue'], settled: ['Settled by Finance', 'green'] } as const;

export default function CodCollectionPage() {
  const { me, cod } = useDeliveryWork();
  const sum = (s: string) => cod.filter((c) => c.status === s).reduce((a, c) => a + c.amount, 0);
  return (
    <div className="space-y-6">
      <PageHead title="COD collection" subtitle="Every cash delivery is recorded automatically when you enter the delivery code." />
      <div className="grid grid-cols-3 gap-3">
        <Stat label="With you" value={formatINR(sum('with_partner'))} tone="amber" />
        <Stat label="Deposited" value={formatINR(sum('deposited'))} />
        <Stat label="Settled" value={formatINR(sum('settled'))} tone="green" />
      </div>
      <Panel title="Cash entries">
        {cod.length === 0 ? <Empty>No cash collected yet.</Empty> : (
          <ul className="divide-y divide-neutral-100">
            {cod.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div><b>{c.id}</b> · {c.orderId} · {formatINR(c.amount)}<p className="text-xs text-neutral-500">Collected {timeAgo(c.collectedAt)}</p></div>
                <div className="flex items-center gap-2">
                  <Badge tone={LABEL[c.status][1]}>{LABEL[c.status][0]}</Badge>
                  {c.status === 'with_partner' && <button className={btnCls()} onClick={() => report(useHub.getState().depositCod(c.id, me), `${formatINR(c.amount)} deposited`)}>Deposit at hub</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
