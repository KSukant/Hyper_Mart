import { useEffect, useMemo, useState } from "react";
import { Lock } from "lucide-react";
import { describeApiError, useAdminResource } from "@/lib/api/adminSync";
import { fetchPermissionsApi, fetchRoleGrantsApi, saveRoleGrantsApi, type PermissionInfo, type RoleGrant } from "@/lib/api/adminGovernance";
import { AdminLoadState } from "@/components/admin/AdminLoadState";

const CARD = "rounded-2xl bg-white border border-[#E1E8E1] shadow-xs";
const INPUT = "p-2 rounded-xl bg-[#F7F7F0] border border-[#E1E8E1] text-xs font-semibold text-[#202A25] focus:outline-none focus:border-[#07563B]";

/** Roles and what each may do. Locked rules show a lock and cannot be switched off here; the backend refuses them too. */
export function AdminRolesPanel() {
  const roles = useAdminResource("roles");
  const [permissions, setPermissions] = useState<Record<string, PermissionInfo[]> | null>(null);
  const [permError, setPermError] = useState<string | null>(null);
  const [roleCode, setRoleCode] = useState<string>("");
  const [grants, setGrants] = useState<RoleGrant[] | null>(null);
  const [wanted, setWanted] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetchPermissionsApi().then((r) => (r.ok ? setPermissions(r.data) : setPermError(r.error.message)));
  }, []);

  const loadRole = async (code: string) => {
    setRoleCode(code);
    setNotice(null);
    setGrants(null);
    if (!code) return;
    const res = await fetchRoleGrantsApi(code);
    if (!res.ok) return setNotice({ ok: false, text: res.error.message });
    setGrants(res.data);
    setWanted(Object.fromEntries(res.data.map((g) => [g.permission, g.scope])));
  };

  const lockedSet = useMemo(() => new Set((grants ?? []).filter((g) => g.locked).map((g) => g.permission)), [grants]);
  const dirty = useMemo(() => {
    const had = Object.fromEntries((grants ?? []).map((g) => [g.permission, g.scope]));
    const a = Object.keys(had).sort().join("|");
    const b = Object.keys(wanted).sort().join("|");
    return a !== b;
  }, [grants, wanted]);

  const toggle = (code: string, on: boolean) =>
    setWanted((w) => {
      const next = { ...w };
      if (on) next[code] = "all";
      else delete next[code];
      return next;
    });

  const save = async () => {
    setNotice(null);
    if (reason.trim().length < 3) return setNotice({ ok: false, text: "Enter a reason for this change (at least 3 characters)." });
    setBusy(true);
    const res = await saveRoleGrantsApi(roleCode, Object.entries(wanted).map(([permission, scope]) => ({ permission, scope })), reason.trim());
    setBusy(false);
    if (res.ok) {
      setNotice({ ok: true, text: "Permissions saved." });
      void loadRole(roleCode);
    } else {
      setNotice({ ok: false, text: describeApiError(res.error) });
      // Show what the backend actually holds, not what was attempted.
      setWanted(Object.fromEntries((grants ?? []).map((g) => [g.permission, g.scope])));
    }
  };

  return (
    <div className="space-y-4" data-testid="roles-panel">
      <AdminLoadState resources={[roles]} what="roles" />
      {permError && <p role="alert" className="text-xs font-semibold text-rose-700">Could not load permissions: {permError}</p>}
      <div className={`${CARD} p-4 flex flex-wrap items-end gap-4 text-xs`}>
        <label>
          <span className="block font-bold mb-1">Role</span>
          <select aria-label="Role" value={roleCode} onChange={(e) => void loadRole(e.target.value)} className={INPUT}>
            <option value="">Choose a role…</option>
            {(roles.data ?? []).map((r) => (
              <option key={r.code} value={r.code}>{r.label} ({r.grantsCount})</option>
            ))}
          </select>
        </label>
        <p className="text-[#6B756F] max-w-xl">
          <Lock className="inline w-3 h-3 mr-1" />
          Locked rules protect the business: Super Admin keeps staff and role control, and only the Finance Manager can release refunds or approve COD settlements.
        </p>
      </div>

      {notice && (
        <p role={notice.ok ? "status" : "alert"} data-testid={notice.ok ? "roles-ok" : "roles-error"} className={`text-xs font-semibold ${notice.ok ? "text-emerald-800" : "text-rose-700"}`}>
          {notice.text}
        </p>
      )}

      {roleCode && grants && permissions && (
        <div className={`${CARD} p-5 space-y-5 text-xs`} data-testid="role-grants">
          {Object.entries(permissions).map(([module, list]) => (
            <div key={module}>
              <h4 className="font-bold uppercase tracking-wider text-[11px] text-[#6B756F] mb-2">{module}</h4>
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
                {list.map((p) => {
                  const locked = lockedSet.has(p.code);
                  return (
                    <li key={p.code} className="flex items-start gap-2" data-testid={`grant-${p.code}`}>
                      <input
                        type="checkbox"
                        aria-label={p.code}
                        checked={p.code in wanted}
                        disabled={locked || busy}
                        onChange={(e) => toggle(p.code, e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="font-mono font-semibold text-[#202A25]">{p.code}</span>
                        {locked && (
                          <span data-testid={`locked-${p.code}`} className="ml-2 inline-flex items-center gap-1 text-[10px] font-bold text-amber-800" title="Locked rule — cannot be removed">
                            <Lock className="w-3 h-3" /> Locked
                          </span>
                        )}
                        {p.description && <span className="block text-[#6B756F]">{p.description}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <div className="flex flex-wrap items-end gap-3 border-t border-[#E1E8E1] pt-4">
            <label className="flex-1 min-w-60">
              <span className="block font-bold mb-1">Reason for the change (audited)</span>
              <input aria-label="Reason for permission change" value={reason} onChange={(e) => setReason(e.target.value)} className={`${INPUT} w-full`} />
            </label>
            <button type="button" disabled={busy || !dirty} onClick={() => void save()} className="px-4 py-2 rounded-xl bg-[#07563B] text-xs font-bold text-white hover:bg-[#06452F] disabled:opacity-50">
              Save permissions
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
