"use client";
/** Stock counts and adjustments for one warehouse. Used by the inventory officer and the warehouse
 *  manager. Every change goes through the hub, so the shop shows the new stock at once. */
import { useMemo, useState } from "react";
import { useHub, productName } from "@/store/hub";
import { allProducts, getStock, variantStock } from "@/lib/catalog";
import type { StaffMember } from "@/lib/staff";
import { Badge, Empty, btnCls, inputCls, report, selectCls, timeAgo } from "./ui";

const REASONS = ["Cycle count correction", "Damaged in storage", "Expired / near expiry", "Found during stock take", "Supplier delivery received"];

export function StockDesk({ actor, warehouseId }: { actor: StaffMember; warehouseId: string }) {
  useHub((s) => s.stockDeltas); // re-render when stock changes
  const moves = useHub((s) => s.stockMoves);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "low" | "out">("all");
  const [edit, setEdit] = useState<{ productId: string; variantKey: string } | null>(null);
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState(REASONS[0]);

  const rows = useMemo(() => {
    const list: { productId: string; variantKey: string; name: string; available: number; status: string }[] = [];
    for (const p of allProducts()) {
      for (const v of variantStock(p.id, warehouseId)) {
        const s = getStock(p.id, warehouseId, v.variantKey);
        list.push({ productId: p.id, variantKey: v.variantKey, name: p.name, available: s.available, status: s.status });
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warehouseId, moves]);

  const shown = rows
    .filter((r) => (filter === "all" ? true : filter === "low" ? r.status === "low" : r.status === "out"))
    .filter((r) => !q || r.name.toLowerCase().includes(q.toLowerCase()))
    .slice(0, 60);

  const save = () => {
    if (!edit) return;
    const n = Number(delta);
    if (report(useHub.getState().adjustStock(edit.productId, edit.variantKey, warehouseId, n, reason, actor), `Stock updated (${n > 0 ? "+" : ""}${n})`)) {
      setEdit(null); setDelta("");
    }
  };

  const local = moves.filter((m) => m.warehouseId === warehouseId).slice(0, 8);
  return (
    <div className="grid gap-5 xl:grid-cols-[1.6fr_1fr]">
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products" className={`${inputCls} min-w-0 flex-1`} />
          <select className={selectCls} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
            <option value="all">All stock</option><option value="low">Low stock</option><option value="out">Out of stock</option>
          </select>
        </div>
        <div className="overflow-x-auto rounded-xl border border-neutral-200">
          <table className="w-full text-left text-sm">
            <thead className="bg-neutral-50 text-[11px] uppercase tracking-wider text-neutral-500">
              <tr><th className="px-3 py-2">Product</th><th className="px-3 py-2">Variant</th><th className="px-3 py-2 text-right">On hand</th><th className="px-3 py-2" /></tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {shown.map((r) => {
                const editing = edit?.productId === r.productId && edit.variantKey === r.variantKey;
                return (
                  <tr key={r.productId + r.variantKey}>
                    <td className="px-3 py-2 font-semibold text-neutral-800">{r.name}</td>
                    <td className="px-3 py-2 text-xs text-neutral-500">{r.variantKey}</td>
                    <td className="px-3 py-2 text-right">
                      <span className="mr-2 font-bold">{r.available}</span>
                      {r.status === "out" ? <Badge tone="red">Out</Badge> : r.status === "low" ? <Badge tone="amber">Low</Badge> : null}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {editing ? (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <input aria-label="Change" value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="+5 or -2" className={`${inputCls} w-20 py-1.5`} />
                          <select aria-label="Reason" className={selectCls} value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((x) => <option key={x}>{x}</option>)}</select>
                          <button className={btnCls()} onClick={save}>Save</button>
                          <button className={btnCls("ghost")} onClick={() => setEdit(null)}>Cancel</button>
                        </div>
                      ) : (
                        <button className={btnCls("ghost")} onClick={() => { setEdit({ productId: r.productId, variantKey: r.variantKey }); setDelta(""); }}>Adjust</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {shown.length === 0 && <Empty>No matching stock.</Empty>}
        </div>
      </div>
      <div>
        <p className="mb-2 text-xs font-bold uppercase tracking-wider text-neutral-500">Latest stock movements</p>
        {local.length === 0 ? <Empty>No movements yet.</Empty> : (
          <ul className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 text-sm">
            {local.map((m) => (
              <li key={m.id} className="px-3 py-2">
                <div className="flex justify-between gap-2"><span className="font-semibold">{productName(m.productId)}</span><span className={m.delta < 0 ? "font-bold text-rose-700" : "font-bold text-emerald-700"}>{m.delta > 0 ? "+" : ""}{m.delta}</span></div>
                <p className="text-xs text-neutral-500">{m.reason} · {m.by} · {timeAgo(m.at)}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
