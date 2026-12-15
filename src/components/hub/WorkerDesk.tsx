"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useShallow } from "zustand/react/shallow";
import { Check, PackageCheck, ScanLine } from "lucide-react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { PACKAGING, useHub, type HubOrder, type ReturnInspection } from "@/store/hub";
import { ROLES, type StaffMember } from "@/lib/staff";
import { cn } from "@/lib/cn";
import { useGateStaff } from "./StaffGate";
import { ActionMessage, BigButton, EmptyNote, Panel, StatusPill, fmtTime, useHubAction } from "./ui";

const SHELL_ROLE: Record<string, string> = {
  picker: "PICKER",
  packer: "PACKER",
  quality_checker: "QUALITY_CHECKER",
  inventory_officer: "INVENTORY_OFFICER",
};

/** /warehouse/worker: one page, a different desk per warehouse role. */
export function WorkerDesk() {
  const gate = useGateStaff();
  if (!gate) return null;
  const { staff } = gate;
  const label = ROLES[staff.role].label;

  if (staff.role === "warehouse_manager") {
    return (
      <div className="grid min-h-screen place-items-center bg-[#F0F2F5] p-4">
        <Panel title="Floor staff task page" subtitle="Pickers, packers, QC and inventory officers work here.">
          <Link href="/warehouse/dashboard" className="font-bold text-[#087A4A] underline">
            Back to the manager dashboard
          </Link>
        </Panel>
      </div>
    );
  }

  return (
    <WarehouseWorkerShell role={SHELL_ROLE[staff.role]} roleTitle={`${label} · My tasks`}>
      <div className="mx-auto max-w-3xl space-y-4" data-testid={`desk-${staff.role}`}>
        <div>
          <h1 className="text-2xl font-black text-gray-900">Hi {staff.name.split(" ")[0]}</h1>
          <p className="text-sm text-gray-600">
            {label} · {staff.employeeId} · {ROLES[staff.role].description}
          </p>
        </div>
        {staff.role === "picker" && <PickerDesk me={staff} />}
        {staff.role === "packer" && <PackerDesk me={staff} />}
        {staff.role === "quality_checker" && <QcDesk me={staff} />}
        {staff.role === "inventory_officer" && <InventoryDesk me={staff} />}
      </div>
    </WarehouseWorkerShell>
  );
}

function useMyOrders(field: "picker" | "packer" | "qc", me: string, statuses: HubOrder["status"][]) {
  const orders = useHub((s) => s.orders);
  return useMemo(() => orders.filter((o) => o[field] === me && statuses.includes(o.status)), [orders, field, me, statuses]);
}

const PICK_STATUSES: HubOrder["status"][] = ["assigned", "picking"];
const PACK_STATUSES: HubOrder["status"][] = ["picked"];
const QC_STATUSES: HubOrder["status"][] = ["packed", "qc_hold"];

function OrderHeader({ o }: { o: HubOrder }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div>
        <p className="font-mono text-sm font-black text-gray-900">{o.id}</p>
        <p className="text-xs text-gray-500">
          {o.customerName} · {o.lines.length} lines · updated {fmtTime(o.updatedAt)}
        </p>
      </div>
      <StatusPill status={o.status} />
    </div>
  );
}

/* ── Picker ── */
function PickerDesk({ me }: { me: StaffMember }) {
  const orders = useMyOrders("picker", me.employeeId, PICK_STATUSES);
  const { msg, run } = useHubAction();
  return (
    <Panel title="My pick list" subtitle="Tick each line as you pick it. Report anything you can't find." testId="pick-list">
      <div className="mb-3"><ActionMessage msg={msg} /></div>
      {orders.length === 0 ? <EmptyNote>No orders assigned to you right now.</EmptyNote> : (
        <div className="space-y-4">{orders.map((o) => <PickCard key={o.id} o={o} run={run} />)}</div>
      )}
    </Panel>
  );
}

type Run = ReturnType<typeof useHubAction>["run"];

function PickCard({ o, run }: { o: HubOrder; run: Run }) {
  const { togglePicked, reportShort, finishPicking } = useHub(
    useShallow((s) => ({ togglePicked: s.togglePicked, reportShort: s.reportShort, finishPicking: s.finishPicking })),
  );
  const [shortFor, setShortFor] = useState<string | null>(null);
  const [shortQty, setShortQty] = useState("1");
  const done = o.lines.every((l) => l.picked || l.short > 0);

  return (
    <article className="rounded-xl border border-gray-200 p-3" data-testid="pick-card">
      <OrderHeader o={o} />
      <ul className="space-y-2">
        {o.lines.map((l) => (
          <li key={l.productId} className="rounded-xl bg-gray-50 p-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => run(() => togglePicked(o.id, l.productId))}
                aria-pressed={l.picked}
                className={cn(
                  "flex min-h-12 flex-1 items-center gap-3 rounded-xl border px-3 text-left text-sm font-semibold transition",
                  l.picked ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-gray-300 bg-white text-gray-900",
                )}
              >
                <span className={cn("grid h-7 w-7 flex-shrink-0 place-items-center rounded-lg border-2", l.picked ? "border-emerald-600 bg-emerald-600 text-white" : "border-gray-400")}>
                  {l.picked && <Check className="h-4 w-4" aria-hidden />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{l.name}</span>
                  <span className="block text-xs font-medium text-gray-500">
                    Qty {l.qty}{l.short > 0 && <span className="font-bold text-rose-600"> · {l.short} short</span>}
                  </span>
                </span>
              </button>
              <BigButton tone="plain" onClick={() => { setShortFor(shortFor === l.productId ? null : l.productId); setShortQty("1"); }}>
                Short
              </BigButton>
            </div>
            {shortFor === l.productId && (
              <div className="mt-2 flex items-center gap-2">
                <label className="text-xs font-bold text-gray-700" htmlFor={`short-${o.id}-${l.productId}`}>Missing qty</label>
                <input
                  id={`short-${o.id}-${l.productId}`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={l.qty}
                  value={shortQty}
                  onChange={(e) => setShortQty(e.target.value)}
                  className="h-12 w-20 rounded-xl border border-gray-300 px-3 text-sm"
                />
                <BigButton tone="warn" onClick={() => run(() => reportShort(o.id, l.productId, Number(shortQty)), "Short pick reported.") && setShortFor(null)}>
                  Report short
                </BigButton>
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-3 space-y-2">
        <BigButton className="w-full" disabled={!done} onClick={() => run(() => finishPicking(o.id), "Picking finished. Sent to packing.")}>
          <ScanLine className="h-4 w-4" aria-hidden /> Finish picking
        </BigButton>
      </div>
    </article>
  );
}

/* ── Packer ── */
function PackerDesk({ me }: { me: StaffMember }) {
  const orders = useMyOrders("packer", me.employeeId, PACK_STATUSES);
  const { msg, run } = useHubAction();
  return (
    <Panel title="My packing queue" subtitle="Check each item, choose the packaging, then finish." testId="pack-queue">
      <div className="mb-3"><ActionMessage msg={msg} /></div>
      {orders.length === 0 ? <EmptyNote>No picked orders waiting for you.</EmptyNote> : (
        <div className="space-y-4">{orders.map((o) => <PackCard key={o.id} o={o} run={run} />)}</div>
      )}
    </Panel>
  );
}

function PackCard({ o, run }: { o: HubOrder; run: Run }) {
  const { togglePackChecked, finishPacking } = useHub(useShallow((s) => ({ togglePackChecked: s.togglePackChecked, finishPacking: s.finishPacking })));
  const [pkg, setPkg] = useState<string>("");
  const allChecked = o.lines.every((l) => l.packChecked || l.short >= l.qty);
  return (
    <article className="rounded-xl border border-gray-200 p-3" data-testid="pack-card">
      <OrderHeader o={o} />
      <ul className="space-y-2">
        {o.lines.filter((l) => l.short < l.qty).map((l) => (
          <li key={l.productId}>
            <button
              type="button"
              aria-pressed={l.packChecked}
              onClick={() => run(() => togglePackChecked(o.id, l.productId))}
              className={cn(
                "flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 text-left text-sm font-semibold",
                l.packChecked ? "border-emerald-300 bg-emerald-50" : "border-gray-300 bg-white",
              )}
            >
              <span className={cn("grid h-7 w-7 place-items-center rounded-lg border-2", l.packChecked ? "border-emerald-600 bg-emerald-600 text-white" : "border-gray-400")}>
                {l.packChecked && <Check className="h-4 w-4" aria-hidden />}
              </span>
              <span className="flex-1 truncate">{l.name}</span>
              <span className="text-xs text-gray-500">× {l.qty - l.short}</span>
            </button>
          </li>
        ))}
      </ul>
      <fieldset className="mt-3">
        <legend className="mb-1 text-xs font-bold text-gray-700">Packaging</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {PACKAGING.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={pkg === p}
              onClick={() => setPkg(p)}
              className={cn("min-h-12 rounded-xl border px-2 text-sm font-semibold", pkg === p ? "border-[#087A4A] bg-[#EAF7EF] text-[#033129]" : "border-gray-300 bg-white")}
            >
              {p}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="mt-3 space-y-2">
        <BigButton className="w-full" disabled={!allChecked || !pkg} onClick={() => run(() => finishPacking(o.id, pkg), "Packed. Sent to QC.")}>
          <PackageCheck className="h-4 w-4" aria-hidden /> Finish packing
        </BigButton>
      </div>
    </article>
  );
}

/* ── Quality checker ── */
function QcDesk({ me }: { me: StaffMember }) {
  const orders = useMyOrders("qc", me.employeeId, QC_STATUSES);
  const { msg, run } = useHubAction();
  return (
    <>
      <Panel title="My inspection queue" subtitle="Pass, fail or hold each packed order. Fail and hold need a reason." testId="qc-queue">
        <div className="mb-3"><ActionMessage msg={msg} /></div>
        {orders.length === 0 ? <EmptyNote>No packed orders waiting for you.</EmptyNote> : (
          <div className="space-y-4">{orders.map((o) => <QcCard key={o.id} o={o} run={run} />)}</div>
        )}
      </Panel>
      <ReturnInspectionForm />
      <p className="text-center text-xs text-gray-500">
        More quality tools: <Link className="font-bold underline" href="/warehouse/quality">Quality overview</Link>
      </p>
    </>
  );
}

function QcCard({ o, run }: { o: HubOrder; run: Run }) {
  const qcDecision = useHub((s) => s.qcDecision);
  const [reason, setReason] = useState(o.qcReason ?? "");
  return (
    <article className="rounded-xl border border-gray-200 p-3" data-testid="qc-card">
      <OrderHeader o={o} />
      <p className="mb-2 text-xs text-gray-600">Packaging: <strong>{o.packaging}</strong> · {o.lines.map((l) => `${l.name} × ${l.qty - l.short}`).join(", ")}</p>
      <label className="block text-xs font-bold text-gray-700" htmlFor={`qc-${o.id}`}>Reason (needed to fail or hold)</label>
      <textarea id={`qc-${o.id}`} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="mt-1 w-full rounded-xl border border-gray-300 p-2 text-sm" />
      <div className="mt-2 grid grid-cols-3 gap-2">
        <BigButton onClick={() => run(() => qcDecision(o.id, "pass", reason), "QC passed.")}>Pass</BigButton>
        <BigButton tone="warn" onClick={() => run(() => qcDecision(o.id, "hold", reason), "Put on hold.")}>Hold</BigButton>
        <BigButton tone="danger" onClick={() => run(() => qcDecision(o.id, "fail", reason), "QC failed. Manager will reassign.")}>Fail</BigButton>
      </div>
    </article>
  );
}

function ReturnInspectionForm() {
  const inspectReturn = useHub((s) => s.inspectReturn);
  const recent = useHub((s) => s.returnInspections);
  const { msg, run } = useHubAction();
  const [orderId, setOrderId] = useState("");
  const [result, setResult] = useState<ReturnInspection["result"]>("restock");
  const [reason, setReason] = useState("");
  return (
    <Panel title="Inspect a returned item">
      <form
        className="grid gap-2 sm:grid-cols-[1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          if (run(() => inspectReturn(orderId, result, reason), "Return inspection saved.")) { setOrderId(""); setReason(""); }
        }}
      >
        <input value={orderId} onChange={(e) => setOrderId(e.target.value)} placeholder="Order or return ID" className="h-12 rounded-xl border border-gray-300 px-3 text-sm" />
        <select value={result} onChange={(e) => setResult(e.target.value as ReturnInspection["result"])} className="h-12 rounded-xl border border-gray-300 px-3 text-sm">
          <option value="restock">Restock</option>
          <option value="refurbish">Refurbish</option>
          <option value="damaged">Damaged</option>
        </select>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" className="h-12 rounded-xl border border-gray-300 px-3 text-sm sm:col-span-2" />
        <BigButton type="submit" className="sm:col-span-2">Save inspection</BigButton>
      </form>
      <div className="mt-2"><ActionMessage msg={msg} /></div>
      {recent.length > 0 && (
        <ul className="mt-3 divide-y divide-gray-100 text-xs">
          {recent.slice(0, 5).map((r) => (
            <li key={r.id} className="py-1.5"><strong>{r.orderId}</strong> · {r.result} · {r.reason} · {fmtTime(r.at)}</li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ── Inventory officer ── */
function InventoryDesk({ me }: { me: StaffMember }) {
  const { stock, adjustments, recordAdjustment, recordStockTake } = useHub(
    useShallow((s) => ({ stock: s.stock, adjustments: s.adjustments, recordAdjustment: s.recordAdjustment, recordStockTake: s.recordStockTake })),
  );
  const adj = useHubAction();
  const take = useHubAction();
  const [sku, setSku] = useState("");
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [counts, setCounts] = useState<Record<string, string>>({});
  const mine = useMemo(() => adjustments.filter((a) => a.by === me.employeeId).slice(0, 8), [adjustments, me.employeeId]);

  return (
    <>
      <Panel title="Stock desk" subtitle="Current stock at this warehouse." testId="stock-desk"
        right={<Link href="/warehouse/inventory" className="text-xs font-bold text-[#087A4A] underline">Full inventory</Link>}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-gray-500"><tr><th className="py-1">Item</th><th>Bin</th><th className="text-right">Qty</th><th className="text-right">Counted</th></tr></thead>
            <tbody className="divide-y divide-gray-100">
              {stock.map((s) => (
                <tr key={s.sku}>
                  <td className="py-1.5 pr-2"><span className="block font-semibold">{s.name}</span><span className="font-mono text-[11px] text-gray-500">{s.sku}</span></td>
                  <td className="font-mono text-xs">{s.bin}</td>
                  <td className="text-right font-bold">{s.qty}</td>
                  <td className="text-right">
                    <input aria-label={`Counted ${s.name}`} inputMode="numeric" value={counts[s.sku] ?? ""} onChange={(e) => setCounts({ ...counts, [s.sku]: e.target.value.replace(/\D/g, "") })} className="h-10 w-20 rounded-lg border border-gray-300 px-2 text-right" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 space-y-2">
          <BigButton
            className="w-full"
            onClick={() => {
              const list = Object.entries(counts).filter(([, v]) => v !== "").map(([k, v]) => ({ sku: k, counted: Number(v) }));
              if (take.run(() => recordStockTake(list), `Stock take saved (${list.length} items).`)) setCounts({});
            }}
          >
            Save stock take
          </BigButton>
          <ActionMessage msg={take.msg} />
        </div>
      </Panel>

      <Panel title="Record a stock adjustment" subtitle="The warehouse manager approves it before stock changes.">
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (adj.run(() => recordAdjustment(sku, Number(delta), reason), "Adjustment sent for approval.")) { setDelta(""); setReason(""); }
          }}
        >
          <select value={sku} onChange={(e) => setSku(e.target.value)} className="h-12 rounded-xl border border-gray-300 px-3 text-sm sm:col-span-2" aria-label="Stock item">
            <option value="">Choose an item…</option>
            {stock.map((s) => <option key={s.sku} value={s.sku}>{s.name} ({s.qty})</option>)}
          </select>
          <input value={delta} onChange={(e) => setDelta(e.target.value)} inputMode="numeric" placeholder="Change, e.g. -3 or 10" aria-label="Quantity change" className="h-12 rounded-xl border border-gray-300 px-3 text-sm" />
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (damaged, found, expired…)" aria-label="Reason" className="h-12 rounded-xl border border-gray-300 px-3 text-sm" />
          <BigButton type="submit" className="sm:col-span-2">Record adjustment</BigButton>
        </form>
        <div className="mt-2"><ActionMessage msg={adj.msg} /></div>
        {mine.length > 0 && (
          <ul className="mt-3 divide-y divide-gray-100 text-xs">
            {mine.map((a) => (
              <li key={a.id} className="flex justify-between py-1.5">
                <span>{a.name} · {a.delta > 0 ? "+" : ""}{a.delta} · {a.reason}</span>
                <span className={cn("font-bold", a.status === "approved" ? "text-emerald-700" : a.status === "rejected" ? "text-rose-700" : "text-amber-700")}>{a.status}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
