"use client";
/** Returned items that reached the warehouse, waiting for inspection. Used by the quality checker
 *  (worker workspace) and the warehouse manager (Returns page). Pass → refund goes to Finance. */
import { useState } from "react";
import { useHub, productName, type HubReturn } from "@/store/hub";
import type { StaffMember } from "@/lib/staff";
import { formatINR } from "@/lib/format";
import { Empty, ReturnBadge, btnCls, inputCls, report, timeAgo } from "./ui";

function Row({ r, actor }: { r: HubReturn; actor: StaffMember }) {
  const [note, setNote] = useState("");
  const act = (pass: boolean) => {
    if (report(useHub.getState().inspectReturn(r.id, pass, note, actor), pass ? `${r.id} passed — refund sent to Finance` : `${r.id} failed inspection`)) setNote("");
  };
  return (
    <li className="rounded-xl border border-neutral-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-extrabold text-neutral-900">{r.id} <span className="font-semibold text-neutral-400">· {r.orderId}</span></p>
          <p className="text-sm text-neutral-700">{productName(r.productId)} × {r.qty} · {formatINR(r.amount)}</p>
          <p className="text-xs text-neutral-500">Reason: {r.reason}{r.notes ? ` — “${r.notes}”` : ""} · {r.customerName}</p>
        </div>
        <ReturnBadge status={r.status} />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Inspection note (needed to fail)" className={`${inputCls} min-w-0 flex-1`} />
        <button className={btnCls()} onClick={() => act(true)}>Pass · restock</button>
        <button className={btnCls("danger")} onClick={() => act(false)}>Fail</button>
      </div>
    </li>
  );
}

export function ReturnInspection({ actor, warehouseId }: { actor: StaffMember; warehouseId?: string }) {
  const returns = useHub((s) => s.returns);
  const orders = useHub((s) => s.orders);
  const inHouse = returns.filter((r) => r.status === "picked_up" && (!warehouseId || orders.find((o) => o.id === r.orderId)?.warehouseId === warehouseId));
  const done = returns.filter((r) => ["inspected_pass", "inspected_fail", "refunded"].includes(r.status)).slice(0, 6);
  return (
    <div className="space-y-4">
      {inHouse.length === 0 ? <Empty>No returned items waiting for inspection.</Empty> : <ul className="space-y-3">{inHouse.map((r) => <Row key={r.id} r={r} actor={actor} />)}</ul>}
      {done.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-neutral-500">Recently inspected</p>
          <ul className="divide-y divide-neutral-100 text-sm">
            {done.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                <span>{r.id} · {productName(r.productId)}</span>
                <span className="flex items-center gap-2 text-xs text-neutral-500">{timeAgo(r.timeline[r.timeline.length - 1].at)} <ReturnBadge status={r.status} /></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
