"use client";
/** One order with its items, the staff on each step and the full action history. Shared by
 *  the Operations and Warehouse portals. */
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Badge, Empty, OrderItems, PageHead, Panel, StageBadge } from "./ui";
import { useHub, staffName } from "@/store/hub";
import { formatINR } from "@/lib/format";

export function OrderDetail({ id, backHref, backLabel, actions }: { id: string; backHref: string; backLabel: string; actions?: React.ReactNode }) {
  const o = useHub((s) => s.orders.find((x) => x.id === decodeURIComponent(id)));
  const staff = useHub((s) => s.staff);
  const audit = useHub((s) => s.audit);
  if (!o) return <Empty>Order not found.</Empty>;
  const f = o.fulfilment;
  const history = audit.filter((a) => a.ref === o.id);
  return (
    <div className="space-y-6">
      <Link href={backHref} className="inline-flex items-center gap-1 text-sm font-semibold text-neutral-500 hover:text-neutral-900"><ArrowLeft className="h-4 w-4" /> {backLabel}</Link>
      <PageHead title={o.id} subtitle={`${o.customerName} · ${o.address.line1}, ${o.address.city}`} right={<div className="flex items-center gap-2">{actions}<StageBadge stage={f.stage} /></div>} />
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Items" right={<span className="text-sm font-bold">{formatINR(o.charges.total)} {o.payment.method === "cod" ? <Badge tone="amber">COD</Badge> : <Badge tone="green">Prepaid</Badge>}</span>}>
          <OrderItems order={o} />
          {o.gift && <p className="mt-3 text-xs font-semibold text-violet-700">Gift wrap requested</p>}
        </Panel>
        <Panel title="Team on this order">
          <dl className="grid grid-cols-2 gap-y-2 text-sm">
            <dt className="text-neutral-500">Picker</dt><dd className="font-semibold">{staffName(staff, f.pickerId)}</dd>
            <dt className="text-neutral-500">Packer</dt><dd className="font-semibold">{staffName(staff, f.packerId)}</dd>
            <dt className="text-neutral-500">Quality checker</dt><dd className="font-semibold">{staffName(staff, f.qcId)}</dd>
            <dt className="text-neutral-500">Delivery partner</dt><dd className="font-semibold">{staffName(staff, f.deliveryPartnerId)}</dd>
            <dt className="text-neutral-500">Tote</dt><dd className="font-semibold">{f.toteId ?? "—"}</dd>
            <dt className="text-neutral-500">Label</dt><dd className="font-semibold">{f.awb ?? "—"}</dd>
          </dl>
          {f.qcNote && <p className="mt-3 rounded-lg bg-neutral-50 px-3 py-2 text-xs">QC note: {f.qcNote}</p>}
          {f.failReason && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">Delivery failed: {f.failReason}</p>}
        </Panel>
      </div>
      <Panel title="History">
        {history.length === 0 ? <Empty>No staff actions yet.</Empty> : (
          <ol className="space-y-2 text-sm">
            {history.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-2 border-b border-neutral-100 pb-2">
                <span><b>{a.action}</b>{a.details ? ` — ${a.details}` : ""}</span>
                <span className="text-xs text-neutral-500">{a.actorName} · {new Date(a.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}

