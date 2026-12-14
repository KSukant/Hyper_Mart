"use client";
/** Small building blocks shared by every live staff screen (warehouse, delivery, support, finance, ops). */
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { toast } from "@/components/ui/primitives";
import { getProductById } from "@/lib/catalog";
import { ROLES, type StaffMember, type StaffRole } from "@/lib/staff";
import { RETURN_LABEL, STAGE_LABEL, type FulfilmentStage, type HubOrder, type ReturnStatus, type Result } from "@/store/hub";

/** Shows the hub's answer to an action as a toast. Returns true when it worked. */
export function report(r: Result, success: string): boolean {
  toast(r.ok ? success : r.error);
  return r.ok;
}

export function Panel({ title, subtitle, right, children, className }: { title: ReactNode; subtitle?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-2xl bg-white shadow-sm ring-1 ring-black/5", className)}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 px-5 py-3.5">
        <div>
          <h2 className="text-sm font-extrabold text-neutral-900">{title}</h2>
          {subtitle && <p className="text-xs text-neutral-500">{subtitle}</p>}
        </div>
        {right}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function PageHead({ title, subtitle, right }: { title: string; subtitle?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-neutral-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-neutral-500">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

const TONES = {
  green: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  blue: "bg-sky-50 text-sky-800 ring-sky-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  red: "bg-rose-50 text-rose-800 ring-rose-200",
  violet: "bg-violet-50 text-violet-800 ring-violet-200",
  grey: "bg-neutral-100 text-neutral-700 ring-neutral-200",
} as const;
export type BadgeTone = keyof typeof TONES;

export function Badge({ tone = "grey", children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ring-1", TONES[tone])}>{children}</span>;
}

const STAGE_TONE: Record<FulfilmentStage, BadgeTone> = {
  awaiting_release: "grey", awaiting_pick: "amber", picking: "blue", awaiting_pack: "amber", packing: "blue",
  awaiting_qc: "violet", ready_to_ship: "green", out_for_delivery: "blue", delivery_failed: "red", delivered: "green", cancelled: "grey",
};
export const StageBadge = ({ stage }: { stage: FulfilmentStage }) => <Badge tone={STAGE_TONE[stage]}>{STAGE_LABEL[stage]}</Badge>;

const RETURN_TONE: Record<ReturnStatus, BadgeTone> = {
  requested: "amber", approved: "blue", rejected: "grey", pickup_scheduled: "blue", picked_up: "violet",
  inspected_pass: "green", inspected_fail: "red", refunded: "green",
};
export const ReturnBadge = ({ status }: { status: ReturnStatus }) => <Badge tone={RETURN_TONE[status]}>{RETURN_LABEL[status]}</Badge>;

export function Stat({ label, value, hint, tone = "grey" }: { label: string; value: ReactNode; hint?: string; tone?: BadgeTone }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
      <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">{label}</p>
      <p className={cn("mt-1 text-2xl font-extrabold", tone === "red" ? "text-rose-700" : tone === "green" ? "text-emerald-700" : tone === "amber" ? "text-amber-700" : "text-neutral-900")}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-neutral-500">{hint}</p>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-neutral-50 px-4 py-6 text-center text-sm text-neutral-500">{children}</p>;
}

export const btnCls = (kind: "primary" | "ghost" | "danger" = "primary") =>
  cn(
    "inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40",
    kind === "primary" && "bg-[#033129] text-white hover:bg-[#07563F]",
    kind === "ghost" && "bg-neutral-100 text-neutral-800 hover:bg-neutral-200",
    kind === "danger" && "bg-rose-50 text-rose-700 hover:bg-rose-100",
  );

export const selectCls = "rounded-xl border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-neutral-800 outline-none focus:border-[#087A4A]";
export const inputCls = "rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm outline-none focus:border-[#087A4A]";

/** Picks a staff member of one role (only active staff of the same warehouse). */
export function StaffSelect({ staff, role, warehouseId, value, onChange, placeholder = "Assign…" }: {
  staff: StaffMember[]; role: StaffRole; warehouseId?: string; value?: string; onChange: (id: string) => void; placeholder?: string;
}) {
  const options = staff.filter((s) => s.role === role && s.active && (!warehouseId || !s.warehouseId || s.warehouseId === warehouseId));
  return (
    <select aria-label={`${ROLES[role].label}`} className={selectCls} value={value ?? ""} onChange={(e) => e.target.value && onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {options.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
  );
}

export function OrderItems({ order, compact }: { order: HubOrder; compact?: boolean }) {
  const lines = order.lines;
  if (compact) {
    const first = getProductById(lines[0]?.productId)?.name ?? "Item";
    return <span className="text-xs text-neutral-600">{first}{lines.length > 1 ? ` + ${lines.length - 1} more` : ""}</span>;
  }
  return (
    <ul className="space-y-1 text-sm">
      {lines.map((l) => (
        <li key={l.productId + l.variantKey} className="flex justify-between gap-3">
          <span className="text-neutral-800">{getProductById(l.productId)?.name ?? l.productId}{l.variantKey && l.variantKey !== "default" ? <span className="text-neutral-400"> · {l.variantKey}</span> : null}</span>
          <span className="font-bold text-neutral-900">× {l.qty}</span>
        </li>
      ))}
    </ul>
  );
}

export const timeAgo = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};
