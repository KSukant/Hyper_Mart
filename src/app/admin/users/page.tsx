'use client';
/** Staff accounts and roles for every portal. The role decides which portal a person signs in to and
 *  what they may do there; changes apply immediately, even to people already signed in. */
import { useState } from 'react';
import { Badge, PageHead, Panel, Stat, btnCls, inputCls, report, selectCls } from '@/components/hub/ui';
import { useHub } from '@/store/hub';
import { useStaffUser } from '@/store/staffSession';
import { PORTAL_INFO, ROLES, STAFF_PIN, type StaffPortal, type StaffRole } from '@/lib/staff';

const PORTALS = Object.keys(PORTAL_INFO) as StaffPortal[];
const ROLE_LIST = Object.keys(ROLES) as StaffRole[];

export default function AdminUsersPage() {
  const me = useStaffUser('admin');
  const staff = useHub((s) => s.staff);
  const [q, setQ] = useState('');
  const [portal, setPortal] = useState<StaffPortal | 'all'>('all');
  const manage = me?.role === 'super_admin';
  const rows = staff
    .filter((s) => portal === 'all' || ROLES[s.role].portal === portal)
    .filter((s) => !q || `${s.name} ${s.employeeId}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="space-y-6">
      <PageHead title="Staff & roles" subtitle={`Each portal has its own sign-in. Demo PIN for every account: ${STAFF_PIN}.`}
        right={manage ? <button className={btnCls('danger')} onClick={() => { if (confirm('Reset all demo orders, returns, stock and staff changes?')) { useHub.getState().resetDemo(); report({ ok: true }, 'Demo data reset'); } }}>Reset demo data</button> : undefined} />
      <div className="grid grid-cols-3 gap-3 md:grid-cols-6">
        {PORTALS.map((p) => <Stat key={p} label={PORTAL_INFO[p].name.replace(' Portal', '')} value={staff.filter((s) => ROLES[s.role].portal === p && s.active).length} hint="active" />)}
      </div>
      <Panel title="Staff directory" right={
        <div className="flex flex-wrap gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or employee ID" className={`${inputCls} py-1.5`} />
          <select aria-label="Portal" className={selectCls} value={portal} onChange={(e) => setPortal(e.target.value as StaffPortal | 'all')}>
            <option value="all">All portals</option>
            {PORTALS.map((p) => <option key={p} value={p}>{PORTAL_INFO[p].name}</option>)}
          </select>
        </div>
      }>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="text-[11px] uppercase tracking-wider text-neutral-500">
              <tr><th className="pb-2">Person</th><th className="pb-2">Signs in to</th><th className="pb-2">Role</th><th className="pb-2">Access</th></tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {rows.map((s) => (
                <tr key={s.id} data-testid="staff-row">
                  <td className="py-3 pr-3"><b>{s.name}</b><p className="text-xs text-neutral-500">{s.employeeId}{s.warehouseId ? ` · ${s.warehouseId}` : ''}</p></td>
                  <td className="py-3 pr-3 text-xs font-semibold">{PORTAL_INFO[ROLES[s.role].portal].name}</td>
                  <td className="py-3 pr-3">
                    {manage && s.id !== me?.id ? (
                      <select aria-label={`Role for ${s.name}`} className={selectCls} value={s.role}
                        onChange={(e) => me && report(useHub.getState().updateStaff(s.id, { role: e.target.value as StaffRole }, me), `${s.name} is now ${ROLES[e.target.value as StaffRole].label}`)}>
                        {PORTALS.map((p) => (
                          <optgroup key={p} label={PORTAL_INFO[p].name}>
                            {ROLE_LIST.filter((r) => ROLES[r].portal === p).map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}
                          </optgroup>
                        ))}
                      </select>
                    ) : <span className="font-semibold">{ROLES[s.role].label}</span>}
                    <p className="mt-0.5 max-w-xs text-[11px] text-neutral-500">{ROLES[s.role].description}</p>
                  </td>
                  <td className="py-3">
                    {manage && s.id !== me?.id ? (
                      <button className={btnCls(s.active ? 'ghost' : 'primary')} onClick={() => me && report(useHub.getState().updateStaff(s.id, { active: !s.active }, me), `${s.name} ${s.active ? 'switched off' : 'switched on'}`)}>
                        {s.active ? 'Switch off' : 'Switch on'}
                      </button>
                    ) : s.active ? <Badge tone="green">Active</Badge> : <Badge tone="grey">Off</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!manage && <p className="mt-3 text-xs text-neutral-500">Only the Super Admin can change roles.</p>}
      </Panel>
    </div>
  );
}
