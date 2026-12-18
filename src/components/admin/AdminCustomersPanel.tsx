import { useMemo, useState } from "react";
import { describeApiError, useAdminResource, type AdminCustomerRow } from "@/lib/api/adminSync";
import { revealContactApi } from "@/lib/api/adminGovernance";
import { useCan } from "@/store/staffSession";
import { AdminLoadState } from "@/components/admin/AdminLoadState";
import { formatINR } from "@/lib/format";

const INPUT = "p-2 rounded-xl bg-[#F7F7F0] border border-[#E1E8E1] text-xs font-semibold text-[#202A25] focus:outline-none focus:border-[#07563B]";
const BTN = "px-2.5 py-1 rounded-lg border border-[#E1E8E1] bg-white text-[11px] font-bold text-[#07563B] hover:bg-[#EAF5E9] disabled:opacity-50";

/** Customers with masked contact. The reveal needs a reason, is audited, and is only offered to roles the backend allows. */
export function AdminCustomersPanel() {
  const customers = useAdminResource("customers");
  const canReveal = useCan("admin", "customer.view_contact");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [revealed, setRevealed] = useState<Record<string, { phone?: string; email?: string | null }>>({});
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (customers.data ?? []).filter((c) => !t || c.customerCode.toLowerCase().includes(t) || c.name.toLowerCase().includes(t));
  }, [customers.data, q]);

  const reveal = async (c: AdminCustomerRow) => {
    setNotice(null);
    if (reason.trim().length < 3) return setNotice({ ok: false, text: "Enter the reason for viewing this contact (at least 3 characters)." });
    const res = await revealContactApi(c.id, reason.trim());
    if (!res.ok) return setNotice({ ok: false, text: describeApiError(res.error) });
    setRevealed((r) => ({ ...r, [c.id]: { phone: res.data.phone, email: res.data.email } }));
    setNotice({ ok: true, text: "Contact shown. This view has been recorded in the audit log." });
    setReason("");
  };

  return (
    <div className="space-y-4" data-testid="customers-panel">
      <AdminLoadState resources={[customers]} what="customers" />
      {notice && (
        <p role={notice.ok ? "status" : "alert"} data-testid={notice.ok ? "customer-ok" : "customer-error"} className={`text-xs font-semibold ${notice.ok ? "text-emerald-800" : "text-rose-700"}`}>
          {notice.text}
        </p>
      )}
      <div className="rounded-2xl bg-white border border-[#E1E8E1] shadow-xs overflow-hidden">
        <div className="p-4 border-b border-[#E1E8E1] flex items-center justify-between gap-3 text-xs">
          <input aria-label="Search customers" placeholder="Search customer code or name…" value={q} onChange={(e) => setQ(e.target.value)} className={`${INPUT} w-full sm:w-80`} />
          <span className="text-[#6B756F] font-semibold">{rows.length} customers</span>
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#E1E8E1] bg-[#F7F7F0] text-[11px] uppercase tracking-wider text-[#6B756F]">
              <th className="py-3 px-4 font-semibold">Customer</th>
              <th className="py-3 px-4 font-semibold">Contact</th>
              <th className="py-3 px-4 font-semibold">Orders</th>
              <th className="py-3 px-4 font-semibold">Spend</th>
              <th className="py-3 px-4 font-semibold">Open cases</th>
              <th className="py-3 px-4" />
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E1E8E1]">
            {rows.map((c) => {
              const shown = revealed[c.id];
              return (
                <tr key={c.id} data-testid="customer-row">
                  <td className="py-3 px-4">
                    <div className="font-bold text-[#202A25]">{c.name}{c.isMember ? " · Member" : ""}</div>
                    <div className="font-mono text-[11px] text-[#6B756F]">{c.customerCode}</div>
                  </td>
                  <td className="py-3 px-4 font-mono" data-testid="customer-contact">
                    {shown?.phone ?? c.phone}
                    {(shown?.email ?? c.email) && <div className="text-[11px] text-[#6B756F]">{shown?.email ?? c.email}</div>}
                  </td>
                  <td className="py-3 px-4">{c.orderCount}</td>
                  <td className="py-3 px-4">{formatINR(c.totalSpendPaise / 100)}</td>
                  <td className="py-3 px-4">{c.openCasesCount}</td>
                  <td className="py-3 px-4 text-right">
                    {canReveal && !shown && (
                      <button type="button" className={BTN} onClick={() => setOpen(open === c.id ? null : c.id)}>Reveal contact</button>
                    )}
                  </td>
                </tr>
              );
            })}
            {open && canReveal && (
              <tr>
                <td colSpan={6} className="p-4 bg-[#F7F7F0]">
                  <div className="flex flex-wrap items-end gap-3 text-xs">
                    <label className="flex-1 min-w-60">
                      <span className="block font-bold mb-1">Reason for viewing this contact</span>
                      <input aria-label="Reason for revealing contact" value={reason} onChange={(e) => setReason(e.target.value)} className={`${INPUT} w-full`} />
                    </label>
                    <button type="button" className={BTN} onClick={() => { const c = rows.find((r) => r.id === open); if (c) void reveal(c); }}>Show contact</button>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
