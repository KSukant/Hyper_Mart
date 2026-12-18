import { useEffect, useState } from "react";
import { reloadAdmin, setAuditFilters, useAdminResource, type AuditFilters } from "@/lib/api/adminSync";
import { AdminLoadState } from "@/components/admin/AdminLoadState";

const INPUT = "h-9 rounded-lg border border-gray-300 px-2 text-xs";
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

/** The backend audit log. The backend masks contact details, secrets and codes before they reach this page. */
export function AdminAuditPanel({ title = "System Audit Log" }: { title?: string }) {
  const audit = useAdminResource("audit");
  const [f, setF] = useState<AuditFilters>({});

  // Other pages (the dashboard) read the same list: leave it unfiltered when this page closes.
  useEffect(
    () => () => {
      setAuditFilters({});
      void reloadAdmin("audit");
    },
    [],
  );

  const apply = () => {
    setAuditFilters(f);
    void reloadAdmin("audit");
  };
  const clear = () => {
    setF({});
    setAuditFilters({});
    void reloadAdmin("audit");
  };
  const set = (k: keyof AuditFilters) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const rows = audit.data ?? [];

  return (
    <section data-testid="audit-log" className="rounded-2xl bg-white border border-[#E1E8E1] shadow-xs p-5 space-y-4">
      <div>
        <h3 className="text-base font-bold text-[#202A25]">{title}</h3>
        <p className="text-xs text-[#6B756F]">Every staff action: who, role, what, target and IST time. Contact details and secrets are masked.</p>
      </div>
      <form
        className="flex flex-wrap items-end gap-2 text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <label><span className="block font-bold mb-1">Actor</span><input aria-label="Filter by actor" placeholder="ADM-001" value={f.actorId ?? ""} onChange={set("actorId")} className={INPUT} /></label>
        <label><span className="block font-bold mb-1">Action</span><input aria-label="Filter by action" placeholder="settings" value={f.action ?? ""} onChange={set("action")} className={INPUT} /></label>
        <label><span className="block font-bold mb-1">Entity</span><input aria-label="Filter by entity" placeholder="setting" value={f.entity ?? ""} onChange={set("entity")} className={INPUT} /></label>
        <label><span className="block font-bold mb-1">From</span><input aria-label="Filter from date" type="date" value={f.dateFrom ?? ""} onChange={set("dateFrom")} className={INPUT} /></label>
        <label><span className="block font-bold mb-1">To</span><input aria-label="Filter to date" type="date" value={f.dateTo ?? ""} onChange={set("dateTo")} className={INPUT} /></label>
        <button type="submit" className="h-9 px-4 rounded-lg bg-[#07563B] text-white font-bold">Apply filters</button>
        <button type="button" onClick={clear} className="h-9 px-3 rounded-lg border border-[#E1E8E1] font-bold text-[#07563B]">Clear</button>
      </form>
      <AdminLoadState resources={[audit]} what="the audit log" />
      {audit.data && rows.length === 0 ? (
        <p className="text-xs text-[#6B756F]">No matching actions.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-gray-500"><tr><th className="py-1">Time</th><th>Actor</th><th>Role</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((a) => (
                <tr key={a.auditCode} data-testid="audit-row">
                  <td className="whitespace-nowrap py-1.5 pr-2">{when(a.at)}</td>
                  <td className="font-mono">{a.actorId}</td>
                  <td>{a.actorRole}</td>
                  <td className="font-semibold">{a.action}</td>
                  <td className="font-mono">{a.entity}:{a.entityCode}</td>
                  <td className="text-gray-600">{a.reason ?? (a.afterState ? `${a.beforeState ?? ""} → ${a.afterState}` : "—")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
