"use client";
/** Everything staff and customers did in the shared hub, newest first. Filter by portal. */
import { useState } from "react";
import { useHub } from "@/store/hub";
import { Empty, inputCls, selectCls } from "./ui";

const PORTALS = ["all", "shop", "operations", "warehouse", "delivery", "support", "finance", "admin"];

export function AuditLog({ portal, limit = 200 }: { portal?: string; limit?: number }) {
  const audit = useHub((s) => s.audit);
  const [p, setP] = useState(portal ?? "all");
  const [q, setQ] = useState("");
  const rows = audit
    .filter((a) => p === "all" || a.portal === p)
    .filter((a) => !q || `${a.action} ${a.ref} ${a.details} ${a.actorName}`.toLowerCase().includes(q.toLowerCase()))
    .slice(0, limit);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search order, return, person…" className={`${inputCls} min-w-0 flex-1`} />
        {!portal && (
          <select aria-label="Portal" className={selectCls} value={p} onChange={(e) => setP(e.target.value)}>
            {PORTALS.map((x) => <option key={x} value={x}>{x === "all" ? "All portals" : x === "shop" ? "Customers" : x[0].toUpperCase() + x.slice(1)}</option>)}
          </select>
        )}
      </div>
      {rows.length === 0 ? <Empty>No activity yet. Actions taken in any portal show up here.</Empty> : (
        <div className="overflow-x-auto rounded-xl border border-neutral-200">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-neutral-50 text-[11px] uppercase tracking-wider text-neutral-500">
              <tr><th className="px-3 py-2">When</th><th className="px-3 py-2">Who</th><th className="px-3 py-2">Action</th><th className="px-3 py-2">Reference</th><th className="px-3 py-2">Details</th></tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {rows.map((a) => (
                <tr key={a.id}>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-neutral-500">{new Date(a.at).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}</td>
                  <td className="px-3 py-2"><span className="font-semibold">{a.actorName}</span><span className="block text-[11px] text-neutral-500">{a.role} · {a.portal}</span></td>
                  <td className="px-3 py-2 font-semibold">{a.action}</td>
                  <td className="px-3 py-2 font-mono text-xs">{a.ref}</td>
                  <td className="px-3 py-2 text-xs text-neutral-600">{a.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
