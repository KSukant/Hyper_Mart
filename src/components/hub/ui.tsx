import { useCallback, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { ORDER_STATUS_META } from "@/lib/orderFlow";
import type { HmOrderStatus } from "@/store/hmTypes";
import type { ApiResult } from "@/lib/api/types";
import type { Result } from "@/store/hub";

/** Runs a sync store action or async API action and tracks last feedback message. */
export function useHubAction() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = useCallback((fn: () => Result, success?: string) => {
    const r = fn();
    setMsg(r.ok ? (success ? { ok: true, text: success } : null) : { ok: false, text: r.error });
    return r.ok;
  }, []);
  const runAsync = useCallback(async <T,>(fn: () => Promise<ApiResult<T>>, fallbackSuccess?: string) => {
    const r = await fn();
    if (r.ok) {
      const text = r.message ?? fallbackSuccess ?? "Done.";
      setMsg(text ? { ok: true, text } : null);
      return true;
    }
    setMsg({ ok: false, text: r.error.message });
    return false;
  }, []);
  return { msg, run, runAsync, clear: () => setMsg(null) };
}

export function ActionMessage({ msg }: { msg: { ok: boolean; text: string } | null }) {
  return (
    <div aria-live="polite">
      {msg && (
        <p
          role={msg.ok ? "status" : "alert"}
          data-testid={msg.ok ? "action-ok" : "action-error"}
          className={cn(
            "rounded-xl border px-3 py-2 text-sm font-semibold",
            msg.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-700"
          )}
        >
          {msg.text}
        </p>
      )}
    </div>
  );
}

type Tone = "primary" | "danger" | "warn" | "plain";
const TONES: Record<Tone, string> = {
  primary: "bg-[#087A4A] text-white hover:bg-[#066a40]",
  danger: "bg-rose-600 text-white hover:bg-rose-700",
  warn: "bg-amber-500 text-gray-950 hover:bg-amber-400",
  plain: "border border-gray-300 bg-white text-gray-800 hover:bg-gray-50",
};

/** Large, thumb-friendly button for floor staff on phones. */
export function BigButton({ tone = "primary", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }) {
  return (
    <button
      type="button"
      {...p}
      className={cn(
        "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50",
        TONES[tone],
        className
      )}
    />
  );
}

export function SmallButton({ tone = "primary", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }) {
  return (
    <button
      type="button"
      {...p}
      className={cn(
        "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50",
        TONES[tone],
        className
      )}
    />
  );
}

export function Panel({ title, subtitle, children, right, testId }: { title: string; subtitle?: string; children: ReactNode; right?: ReactNode; testId?: string }) {
  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5" data-testid={testId}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-black text-gray-900">{title}</h2>
          {subtitle && <p className="text-xs text-gray-600">{subtitle}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

const HM_STATUS_TONE: Partial<Record<HmOrderStatus | "assigned", string>> = {
  placed: "bg-gray-100 text-gray-700",
  confirmed: "bg-sky-50 text-sky-800",
  on_hold: "bg-amber-100 text-amber-900",
  released: "bg-sky-100 text-sky-900",
  assigned: "bg-indigo-50 text-indigo-800",
  picking: "bg-amber-50 text-amber-800",
  exception: "bg-rose-100 text-rose-800",
  picked: "bg-amber-100 text-amber-900",
  packing: "bg-violet-50 text-violet-800",
  sent_back: "bg-rose-100 text-rose-800",
  packed: "bg-violet-100 text-violet-900",
  qc_pending: "bg-violet-100 text-violet-900",
  qc_hold: "bg-orange-100 text-orange-800",
  qc_failed: "bg-rose-100 text-rose-800",
  qc_passed: "bg-emerald-50 text-emerald-800",
  ready_for_dispatch: "bg-emerald-100 text-emerald-900",
  assigned_to_partner: "bg-indigo-100 text-indigo-900",
  handed_over: "bg-lime-100 text-lime-900",
  out_for_delivery: "bg-lime-200 text-lime-950",
  delivered: "bg-emerald-700 text-white",
  delivery_failed: "bg-rose-100 text-rose-800",
  reattempt_scheduled: "bg-amber-100 text-amber-900",
  returned_to_warehouse: "bg-gray-200 text-gray-800",
  cancelled: "bg-rose-50 text-rose-700",
};

export function StatusPill({ status }: { status: HmOrderStatus | string }) {
  const meta = ORDER_STATUS_META[status as HmOrderStatus];
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold",
        HM_STATUS_TONE[status as HmOrderStatus] ?? "bg-gray-100 text-gray-700"
      )}
      data-testid="hub-status"
    >
      {meta?.label ?? status.replace(/_/g, " ")}
    </span>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-gray-300 p-4 text-center text-sm text-gray-500">{children}</p>;
}

export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
