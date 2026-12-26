import { useMemo, useState } from "react";
import { describeApiError, useAdminResource, type AdminStaffRow } from "@/lib/api/adminSync";
import {
  createStaffApi,
  listStaffSessionsApi,
  resetStaffSecretApi,
  resetStaffTotpApi,
  revokeStaffSessionsApi,
  unlockStaffApi,
  updateStaffApi,
  type StaffSessionRow,
} from "@/lib/api/adminGovernance";
import { useCan } from "@/store/staffSession";
import { AdminLoadState } from "@/components/admin/AdminLoadState";

const CARD = "rounded-2xl bg-white border border-[#E1E8E1] shadow-xs";
const INPUT = "p-2 rounded-xl bg-[#F7F7F0] border border-[#E1E8E1] text-xs font-semibold text-[#202A25] focus:outline-none focus:border-[#07563B]";
const BTN = "px-2.5 py-1 rounded-lg border border-[#E1E8E1] bg-white text-[11px] font-bold text-[#07563B] hover:bg-[#EAF5E9] disabled:opacity-50";
const PRIMARY = "px-4 py-2 rounded-xl bg-[#07563B] text-xs font-bold text-white hover:bg-[#06452F] disabled:opacity-50";

type Notice = { ok: boolean; text: string } | null;

function isLocked(s: AdminStaffRow): boolean {
  return !!s.lockedUntil && new Date(s.lockedUntil).getTime() > Date.now();
}

/** Staff accounts on the backend. Buttons the member's role cannot use are not shown; the backend still has the final say. */
export function AdminStaffPanel() {
  const staff = useAdminResource("staff");
  const roles = useAdminResource("roles");
  const canReset = useCan("admin", "staff.secret.reset");
  const canSessions = useCan("admin", "staff.sessions.manage");
  const canUnlock = useCan("admin", "staff.unlock");
  const [q, setQ] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ employeeId: "", name: "", roleCode: "", warehouseCode: "", initialSecret: "" });
  const [picked, setPicked] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [newSecret, setNewSecret] = useState("");
  const [sessions, setSessions] = useState<StaffSessionRow[] | null>(null);
  const [busy, setBusy] = useState(false);

  const roleList = roles.data ?? [];
  const roleLabel = (code: string) => roleList.find((r) => r.code === code)?.label ?? code;
  const rows = useMemo(
    () =>
      (staff.data ?? []).filter((s) => {
        const t = q.trim().toLowerCase();
        return !t || s.employeeId.toLowerCase().includes(t) || s.name.toLowerCase().includes(t) || s.roleCode.toLowerCase().includes(t);
      }),
    [staff.data, q],
  );
  const selected = (staff.data ?? []).find((s) => s.employeeId === picked) ?? null;

  const done = (what: string, res: { ok: true } | { ok: false; error: { message: string; details?: unknown } }) =>
    setNotice(res.ok ? { ok: true, text: what } : { ok: false, text: describeApiError(res.error as never) });

  const guarded = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const needReason = (): boolean => {
    if (reason.trim().length >= 3) return true;
    setNotice({ ok: false, text: "Enter a reason (at least 3 characters)." });
    return false;
  };

  const create = () =>
    guarded(async () => {
      const role = roleList.find((r) => r.code === draft.roleCode);
      if (!role) return setNotice({ ok: false, text: "Choose a role." });
      const res = await createStaffApi({
        employeeId: draft.employeeId.trim().toUpperCase(),
        name: draft.name.trim(),
        roleCode: role.code,
        portal: role.portal,
        warehouseCode: draft.warehouseCode.trim() || null,
        initialSecret: draft.initialSecret || undefined,
      });
      const link = res.ok && res.data?.activationPath ? `${window.location.origin}${res.data.activationPath}` : null;
      done(
        link
          ? `${draft.employeeId.trim().toUpperCase()} created. Send them this one-time link (valid 72 hours): ${link}`
          : `${draft.employeeId.trim().toUpperCase()} created. They must change the temporary ${role.tier === 3 ? "PIN" : "password"} at first login.`,
        res
      );
      if (res.ok) {
        setDraft({ employeeId: "", name: "", roleCode: "", warehouseCode: "", initialSecret: "" });
        setCreating(false);
      }
    });

  const toggleActive = (s: AdminStaffRow) =>
    guarded(async () => {
      const res = await updateStaffApi(s.employeeId, { active: !s.active });
      done(s.active ? `${s.employeeId} deactivated. Their sessions are ended.` : `${s.employeeId} reactivated.`, res);
    });

  const changeRole = (s: AdminStaffRow, roleCode: string) =>
    guarded(async () => done(`${s.employeeId} is now ${roleLabel(roleCode)}.`, await updateStaffApi(s.employeeId, { roleCode })));

  const resetSecret = (s: AdminStaffRow) =>
    guarded(async () => {
      if (!needReason()) return;
      const res = await resetStaffSecretApi(s.employeeId, newSecret, reason.trim());
      done(`Credential reset for ${s.employeeId}. They must change it at next login and were signed out.`, res);
      if (res.ok) setNewSecret("");
    });

  const resetTotp = (s: AdminStaffRow) =>
    guarded(async () => {
      if (!needReason()) return;
      done(
        `Authenticator reset for ${s.employeeId}. They will set up Google Authenticator at next login.`,
        await resetStaffTotpApi(s.employeeId, reason.trim())
      );
    });

  const unlock = (s: AdminStaffRow) =>
    guarded(async () => {
      if (!needReason()) return;
      done(`${s.employeeId} unlocked.`, await unlockStaffApi(s.employeeId, reason.trim()));
    });

  const showSessions = (s: AdminStaffRow) =>
    guarded(async () => {
      const res = await listStaffSessionsApi(s.employeeId);
      if (res.ok) setSessions(res.data);
      else done("", res);
    });

  const killSessions = (s: AdminStaffRow) =>
    guarded(async () => {
      const res = await revokeStaffSessionsApi(s.employeeId);
      done(res.ok ? `${res.data.revokedCount} session(s) ended for ${s.employeeId}.` : "", res);
      if (res.ok) setSessions([]);
    });

  return (
    <div className="space-y-4" data-testid="staff-panel">
      <AdminLoadState resources={[staff, roles]} what="staff" />
      {notice && (
        <p role={notice.ok ? "status" : "alert"} data-testid={notice.ok ? "staff-ok" : "staff-error"} className={`text-xs font-semibold ${notice.ok ? "text-emerald-800" : "text-rose-700"}`}>
          {notice.text}
        </p>
      )}

      <div className={CARD}>
        <div className="p-4 border-b border-[#E1E8E1] flex flex-wrap items-center justify-between gap-3 text-xs">
          <input aria-label="Search staff" placeholder="Search name, employee ID or role…" value={q} onChange={(e) => setQ(e.target.value)} className={`${INPUT} w-full sm:w-80`} />
          <div className="flex items-center gap-3">
            <span className="text-[#6B756F] font-semibold">{rows.length} staff accounts</span>
            <button type="button" className={PRIMARY} onClick={() => setCreating((v) => !v)}>
              {creating ? "Close" : "Add staff member"}
            </button>
          </div>
        </div>

        {creating && (
          <div className="p-4 border-b border-[#E1E8E1] grid grid-cols-1 md:grid-cols-3 gap-3 text-xs" data-testid="staff-create">
            <label>
              <span className="block font-bold mb-1">Employee ID</span>
              <input aria-label="Employee ID" value={draft.employeeId} onChange={(e) => setDraft({ ...draft, employeeId: e.target.value })} className={`${INPUT} w-full`} />
            </label>
            <label>
              <span className="block font-bold mb-1">Full name</span>
              <input aria-label="Staff name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={`${INPUT} w-full`} />
            </label>
            <label>
              <span className="block font-bold mb-1">Role</span>
              <select aria-label="Staff role" value={draft.roleCode} onChange={(e) => setDraft({ ...draft, roleCode: e.target.value })} className={`${INPUT} w-full`}>
                <option value="">Choose a role…</option>
                {roleList.map((r) => (
                  <option key={r.code} value={r.code}>{r.label}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="block font-bold mb-1">Warehouse (if any)</span>
              <select aria-label="Staff warehouse" value={draft.warehouseCode} onChange={(e) => setDraft({ ...draft, warehouseCode: e.target.value })} className={`${INPUT} w-full`}>
                <option value="">None (HQ / All)</option>
                <option value="wh-cbe-01">Coimbatore DC (wh-cbe-01)</option>
              </select>
            </label>
            <label>
              <span className="block font-bold mb-1">Temporary PIN / password (empty = send an activation link)</span>
              <input aria-label="Temporary secret" type="password" autoComplete="new-password" value={draft.initialSecret} onChange={(e) => setDraft({ ...draft, initialSecret: e.target.value })} className={`${INPUT} w-full`} />
            </label>
            <div className="flex items-end">
              <button type="button" disabled={busy} className={PRIMARY} onClick={() => void create()}>Create account</button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E1E8E1] bg-[#F7F7F0] text-[11px] uppercase tracking-wider text-[#6B756F]">
                <th className="py-3 px-4 font-semibold">Employee</th>
                <th className="py-3 px-4 font-semibold">Role</th>
                <th className="py-3 px-4 font-semibold">Warehouse</th>
                <th className="py-3 px-4 font-semibold">2FA</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E1E8E1]">
              {rows.map((s) => (
                <tr key={s.employeeId} data-testid="staff-row" className="hover:bg-[#F7F7F0]/60">
                  <td className="py-3 px-4">
                    <div className="font-bold text-[#202A25]">{s.name}</div>
                    <div className="text-[11px] text-[#6B756F] font-mono">{s.employeeId}</div>
                  </td>
                  <td className="py-3 px-4 font-semibold text-[#07563B]">
                    {roleLabel(s.roleCode)}
                    {s.roleCode === "delivery_partner" && (
                      <span className="ml-1.5 rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-stone-700">
                        {(s as { vehicleType?: string }).vehicleType === "van" ? "Van" : "Bike"}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-[#6B756F]">{s.warehouseCode ?? "—"}</td>
                  <td className="py-3 px-4">{s.totpEnabled ? "Enabled" : "—"}</td>
                  <td className="py-3 px-4">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${!s.active ? "bg-rose-100 text-rose-800" : isLocked(s) ? "bg-amber-100 text-amber-800" : "bg-[#EAF5E9] text-[#07563B]"}`}>
                      {!s.active ? "Deactivated" : isLocked(s) ? "Locked" : "Active"}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button type="button" className={BTN} aria-label={`Manage ${s.employeeId}`} onClick={() => { setPicked(picked === s.employeeId ? null : s.employeeId); setSessions(null); setNotice(null); }}>
                      {picked === s.employeeId ? "Close" : "Manage"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <div className={`${CARD} p-5 space-y-4 text-xs`} data-testid="staff-manage">
          <h3 className="text-base font-bold text-[#202A25]">
            {selected.name} <span className="font-mono text-[#6B756F] text-xs">{selected.employeeId}</span>
          </h3>
          <div className="flex flex-wrap items-end gap-3">
            <label>
              <span className="block font-bold mb-1">Role</span>
              <select aria-label="Change role" value={selected.roleCode} disabled={busy} onChange={(e) => void changeRole(selected, e.target.value)} className={INPUT}>
                {roleList.map((r) => (
                  <option key={r.code} value={r.code}>{r.label}</option>
                ))}
              </select>
            </label>
            <button type="button" disabled={busy} className={BTN} onClick={() => void toggleActive(selected)}>
              {selected.active ? "Deactivate" : "Reactivate"}
            </button>
          </div>

          {(canReset || canUnlock) && (
            <label className="block max-w-md">
              <span className="block font-bold mb-1">Reason (needed to reset or unlock)</span>
              <input aria-label="Reason for staff action" value={reason} onChange={(e) => setReason(e.target.value)} className={`${INPUT} w-full`} />
            </label>
          )}

          {canReset && (
            <div className="flex flex-wrap items-end gap-3">
              <label>
                <span className="block font-bold mb-1">New temporary PIN / password</span>
                <input aria-label="New temporary secret" type="password" autoComplete="new-password" value={newSecret} onChange={(e) => setNewSecret(e.target.value)} className={INPUT} />
              </label>
              <button type="button" disabled={busy || newSecret.length < 4} className={BTN} onClick={() => void resetSecret(selected)}>
                Reset PIN / password
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {canUnlock && (
              <button type="button" disabled={busy} className={BTN} onClick={() => void unlock(selected)}>Unlock account</button>
            )}
            {canReset && (selected.totpEnabled || selected.roleCode === "super_admin" || selected.roleCode === "finance_manager") && (
              <button type="button" disabled={busy} className={BTN} onClick={() => void resetTotp(selected)}>Reset authenticator</button>
            )}
            {canSessions && (
              <>
                <button type="button" disabled={busy} className={BTN} onClick={() => void showSessions(selected)}>View sessions</button>
                <button type="button" disabled={busy} className={BTN} onClick={() => void killSessions(selected)}>End all sessions</button>
              </>
            )}
          </div>

          {sessions && (
            <ul className="divide-y divide-[#E1E8E1] border border-[#E1E8E1] rounded-xl" data-testid="staff-sessions">
              {sessions.length === 0 && <li className="p-3 text-[#6B756F]">No active sessions.</li>}
              {sessions.map((s) => (
                <li key={s.id} className="p-3 flex flex-wrap justify-between gap-2">
                  <span className="font-semibold">{s.userAgent ?? "Unknown device"}</span>
                  <span className="text-[#6B756F]">Last seen {new Date(s.lastSeenAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
