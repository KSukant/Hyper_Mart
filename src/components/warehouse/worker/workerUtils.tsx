import { useMemo, useState } from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Home,
  Layers,
  PackageCheck,
  RotateCcw,
  ScanLine,
  Search,
  ShieldCheck,
} from "lucide-react";
import type { WorkerStep } from "@/components/warehouse/WarehouseWorkerShell";
import { availableOf, useHm } from "@/store/hm";
import type { HmOrder } from "@/store/hmTypes";
import type { StaffRole } from "@/lib/staff";
import { StatusPill, fmtTime } from "@/components/hub/ui";
import { cn } from "@/lib/cn";

const ACTIVE_QC_STORAGE_KEY = "hm-active-qc-order";

export function getActiveQcOrderId(): string | null {
  try {
    return window.sessionStorage.getItem(ACTIVE_QC_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setActiveQcOrderId(orderId: string | null): void {
  try {
    if (orderId) window.sessionStorage.setItem(ACTIVE_QC_STORAGE_KEY, orderId);
    else window.sessionStorage.removeItem(ACTIVE_QC_STORAGE_KEY);
  } catch {
    // ignore storage failures
  }
}

export function isTodayIso(iso?: string): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
  return fmt.format(d) === fmt.format(new Date());
}

export function useWorkerNavSteps(role: StaffRole, employeeId: string): WorkerStep[] {
  const pickingTasks = useHm((s) => s.pickingTasks);
  const packingTasks = useHm((s) => s.packingTasks);
  const qcTasks = useHm((s) => s.qcTasks);
  const orders = useHm((s) => s.orders);
  const exceptions = useHm((s) => s.exceptions);
  const stock = useHm((s) => s.stock);
  const stockAdjustments = useHm((s) => s.stockAdjustments);
  const stockMovements = useHm((s) => s.stockMovements);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);

  return useMemo(() => {
    if (role === "picker") {
      const owned = pickingTasks.filter((t) => t.assignedTo === employeeId || (!t.assignedTo && selfClaim));
      const newCount = owned.filter((t) => t.status === "assigned" || t.status === "unassigned").length;
      const activeCount = owned.filter((t) => t.status === "in_progress").length;
      const shortageOrderIds = new Set(exceptions.filter((e) => e.type === "shortage").map((e) => e.orderId));
      const shortageCount = owned.filter((t) => t.status === "blocked" || shortageOrderIds.has(t.orderId)).length;
      const completedCount = owned.filter((t) => t.status === "completed").length;

      return [
        { stepNum: 1, label: "My day", href: "/warehouse/worker/picker/my-day", icon: Home },
        { stepNum: 2, label: "New tasks", href: "/warehouse/worker/picker/new", icon: ClipboardList, badge: newCount },
        { stepNum: 3, label: "Picking now", href: "/warehouse/worker/picker/active", icon: ScanLine, badge: activeCount },
        { stepNum: 4, label: "Shortages", href: "/warehouse/worker/picker/shortages", icon: AlertTriangle, badge: shortageCount },
        { stepNum: 5, label: "Completed", href: "/warehouse/worker/picker/completed", icon: CheckCircle2, badge: completedCount },
      ];
    }

    if (role === "packer") {
      const owned = packingTasks.filter((t) => t.assignedTo === employeeId || (!t.assignedTo && selfClaim));
      const isReturnedFromQc = (t: (typeof owned)[number]) => {
        if (t.status === "completed") return false;
        const order = orders.find((o) => o.id === t.orderId);
        const latestQc = [...qcTasks].reverse().find((q) => q.orderId === t.orderId);
        return Boolean(t.sendBackReason) || order?.status === "qc_failed" || latestQc?.status === "failed";
      };
      const toPackCount = owned.filter((t) => (t.status === "assigned" || t.status === "unassigned") && !isReturnedFromQc(t)).length;
      const activeCount = owned.filter((t) => t.status === "in_progress" && !isReturnedFromQc(t)).length;
      const returnedCount = owned.filter((t) => isReturnedFromQc(t)).length;
      const sentCount = owned.filter((t) => t.status === "completed").length;

      return [
        { stepNum: 1, label: "My day", href: "/warehouse/worker/packer/my-day", icon: Home },
        { stepNum: 2, label: "To pack", href: "/warehouse/worker/packer/to-pack", icon: ClipboardList, badge: toPackCount },
        { stepNum: 3, label: "Packing now", href: "/warehouse/worker/packer/active", icon: PackageCheck, badge: activeCount },
        { stepNum: 4, label: "Returned from QC", href: "/warehouse/worker/packer/returned", icon: RotateCcw, badge: returnedCount },
        { stepNum: 5, label: "Sent to QC", href: "/warehouse/worker/packer/sent", icon: CheckCircle2, badge: sentCount },
      ];
    }

    if (role === "quality_checker") {
      const owned = qcTasks.filter((t) => t.assignedTo === employeeId || !t.assignedTo || selfClaim);
      const activeId = getActiveQcOrderId();
      const waitingList = owned.filter((t) => t.status === "pending" || t.status === "assigned");
      const activeCount = activeId && waitingList.some((t) => t.orderId === activeId) ? 1 : 0;
      const queueCount = waitingList.length;
      const failedCount = owned.filter((t) => t.status === "failed" || t.status === "hold").length;
      const passedCount = owned.filter((t) => t.status === "passed").length;

      return [
        { stepNum: 1, label: "My day", href: "/warehouse/worker/quality-checker/my-day", icon: Home },
        { stepNum: 2, label: "QC queue", href: "/warehouse/worker/quality-checker/queue", icon: ClipboardList, badge: queueCount },
        { stepNum: 3, label: "Checking now", href: "/warehouse/worker/quality-checker/active", icon: ShieldCheck, badge: activeCount },
        { stepNum: 4, label: "Failed", href: "/warehouse/worker/quality-checker/failed", icon: AlertTriangle, badge: failedCount },
        { stepNum: 5, label: "Passed", href: "/warehouse/worker/quality-checker/passed", icon: CheckCircle2, badge: passedCount },
      ];
    }

    // inventory_officer
    const receiptsToday = stockMovements.filter((m) => m.reason === "received" && isTodayIso(m.at)).length;
    const pendingAdj = stockAdjustments.filter((a) => a.status === "pending").length;
    const lowStock = stock.filter((r) => r.warehouseId === "wh-cbe-01" && availableOf(r) <= r.reorderLevel).length;
    const damagedCount = stock.filter((r) => r.warehouseId === "wh-cbe-01" && r.damaged > 0).length;

    return [
      { stepNum: 1, label: "My day", href: "/warehouse/worker/inventory-officer/my-day", icon: Home },
      { stepNum: 2, label: "Goods receiving", href: "/warehouse/worker/inventory-officer/receiving", icon: ArrowLeftRight, badge: receiptsToday },
      { stepNum: 3, label: "Stock adjustments", href: "/warehouse/worker/inventory-officer/adjustments", icon: ClipboardList, badge: pendingAdj },
      { stepNum: 4, label: "Damaged & expiry", href: "/warehouse/worker/inventory-officer/damaged", icon: CalendarClock, badge: damagedCount },
      { stepNum: 5, label: "Stock lookup", href: "/warehouse/worker/inventory-officer/lookup", icon: Search, badge: lowStock },
    ];
  }, [role, employeeId, pickingTasks, packingTasks, qcTasks, orders, exceptions, stock, stockAdjustments, stockMovements, selfClaim]);
}

export function CompactTaskCard({
  order,
  statusLabel,
  meta,
  action,
  extra,
  testId,
}: {
  order: HmOrder;
  statusLabel?: string;
  meta?: React.ReactNode;
  action?: React.ReactNode;
  extra?: React.ReactNode;
  testId?: string;
}) {
  return (
    <article
      className="flex flex-col gap-3 rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between"
      data-testid={testId}
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-black text-[#17231E]">{order.id}</span>
          <StatusPill status={statusLabel || order.status} />
        </div>
        <p className="text-xs text-gray-600">
          {order.items.length} line{order.items.length === 1 ? "" : "s"} · Slot {order.slot.slotLabel} · Updated {fmtTime(order.updatedAt)}
        </p>
        {meta && <div className="text-xs text-gray-600">{meta}</div>}
        {extra}
      </div>
      {action && <div className="flex-shrink-0">{action}</div>}
    </article>
  );
}

export function ReadOnlyHistoryRow({
  id,
  subtitle,
  status,
  children,
  testId,
}: {
  id: string;
  subtitle: string;
  status: string;
  children: React.ReactNode;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-[#E1E8E3] bg-white shadow-2xs" data-testid={testId}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-gray-50"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {open ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronRight className="h-4 w-4 text-gray-400" />}
          <div className="min-w-0">
            <p className="font-mono text-sm font-black text-[#17231E]">{id}</p>
            <p className="truncate text-xs text-gray-500">{subtitle}</p>
          </div>
        </div>
        <StatusPill status={status} />
      </button>
      {open && <div className="border-t border-gray-100 bg-gray-50/60 px-4 py-3 text-xs">{children}</div>}
    </div>
  );
}

export function MovedBanner({
  message,
  linkLabel,
  to,
}: {
  message: string;
  linkLabel: string;
  to: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900"
      )}
    >
      <span>{message}</span>
      <Link to={to} className="font-bold text-[#087A4A] underline">
        {linkLabel} →
      </Link>
    </div>
  );
}
