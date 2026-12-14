'use client';
/** Cash collected by delivery partners. Partners deposit it at the hub; Finance settles it. */
import { Badge, Empty, PageHead, Panel, Stat, btnCls, report, timeAgo } from '@/components/hub/ui';
import { useHub, staffName } from '@/store/hub';
import { useStaffUser } from '@/store/staffSession';
import { can } from '@/lib/staff';
import { formatINR } from '@/lib/format';

const LABEL = { with_partner: ['With partner', 'amber'], deposited: ['Deposited', 'blue'], settled: ['Settled', 'green'] } as const;

export default function CodSettlementPage() {
  const me = useStaffUser('finance');
  const cod = useHub((s) => s.cod);
  const staff = useHub((s) => s.staff);
  const sum = (s: string) => cod.filter((c) => c.status === s).reduce((a, c) => a + c.amount, 0);
  return (
    <div className="space-y-6">
      <PageHead title="COD settlement" subtitle="Settle cash once the delivery partner has deposited it at the hub." />
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Still with partners" value={formatINR(sum('with_partner'))} tone="amber" />
        <Stat label="Deposited, to settle" value={formatINR(sum('deposited'))} />
        <Stat label="Settled" value={formatINR(sum('settled'))} tone="green" />
      </div>
      <Panel title="Cash entries">
        {cod.length === 0 ? <Empty>No cash-on-delivery collections yet.</Empty> : (
          <ul className="divide-y divide-neutral-100">
            {cod.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div><b>{c.id}</b> · {c.orderId} · {staffName(staff, c.partnerId)}<p className="text-xs text-neutral-500">Collected {timeAgo(c.collectedAt)}{c.settledBy ? ` · settled by ${c.settledBy}` : ''}</p></div>
                <div className="flex items-center gap-2">
                  <span className="font-extrabold">{formatINR(c.amount)}</span>
                  <Badge tone={LABEL[c.status][1]}>{LABEL[c.status][0]}</Badge>
                  {c.status === 'deposited' && me && can(me, 'cod.settle') && <button className={btnCls()} onClick={() => report(useHub.getState().settleCod(c.id, me), `${c.id} settled`)}>Settle</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
