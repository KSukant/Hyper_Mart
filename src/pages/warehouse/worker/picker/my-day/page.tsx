import { useMemo } from "react";
import { Link } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { Panel } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { isTodayIso } from "@/components/warehouse/worker/workerUtils";

export default function PickerMyDayPage() {
  const gate = useGateStaff();
  const pickingTasks = useHm((s) => s.pickingTasks);
  const orders = useHm((s) => s.orders);
  const exceptions = useHm((s) => s.exceptions);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);

  const stats = useMemo(() => {
    if (!gate) return { assigned: 0, inProgress: 0, completed: 0, shortages: 0, nextSlot: "—" };
    const empId = gate.staff.employeeId;
    const owned = pickingTasks.filter((t) => t.assignedTo === empId || (!t.assignedTo && selfClaim));
    const shortageIds = new Set(exceptions.filter((e) => e.type === "shortage").map((e) => e.orderId));
    const activeOrders = owned
      .filter((t) => t.status === "assigned" || t.status === "in_progress")
      .map((t) => orders.find((o) => o.id === t.orderId))
      .filter((o): o is NonNullable<typeof o> => Boolean(o));

    return {
      assigned: owned.filter((t) => t.status === "assigned" || t.status === "unassigned").length,
      inProgress: owned.filter((t) => t.status === "in_progress").length,
      completed: owned.filter((t) => t.status === "completed" && isTodayIso(t.completedAt ?? t.createdAt)).length,
      shortages: owned.filter((t) => t.status === "blocked" || shortageIds.has(t.orderId)).length,
      nextSlot: activeOrders[0]?.slot.slotLabel ?? "No active slot cut-off",
    };
  }, [gate, pickingTasks, orders, exceptions, selfClaim]);

  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="PICKER" roleTitle="Picker · My day" currentStep={1}>
      <div className="mx-auto max-w-4xl space-y-5" data-testid="picker-my-day">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="font-display text-2xl font-black text-[#17231E]">My day</h1>
            <p className="text-xs text-gray-500 mt-0.5">
              {gate.staff.name} ({gate.staff.employeeId}) · Shift: 1st Shift (06:00 AM – 02:00 PM) · Next slot: {stats.nextSlot}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Link to="/warehouse/worker/picker/new" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Assigned</p>
            <p className="mt-1 font-display text-2xl font-black text-[#17231E]">{stats.assigned}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">Open New tasks →</p>
          </Link>
          <Link to="/warehouse/worker/picker/active" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">In progress</p>
            <p className="mt-1 font-display text-2xl font-black text-amber-700">{stats.inProgress}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">Open Picking now →</p>
          </Link>
          <Link to="/warehouse/worker/picker/shortages" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Shortages</p>
            <p className="mt-1 font-display text-2xl font-black text-rose-700">{stats.shortages}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">View Shortages →</p>
          </Link>
          <Link to="/warehouse/worker/picker/completed" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Completed today</p>
            <p className="mt-1 font-display text-2xl font-black text-emerald-700">{stats.completed}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">View Completed →</p>
          </Link>
        </div>

        <Panel title="Shift readiness" subtitle="Start tasks from New tasks, scan items in Picking now, and escalate missing stock to Shortages.">
          <div className="flex flex-wrap gap-3">
            <Link to="/warehouse/worker/picker/new" className="rounded-xl bg-[#087A4A] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#065E39]">
              Go to New tasks ({stats.assigned})
            </Link>
            <Link to="/warehouse/worker/picker/active" className="rounded-xl border border-[#087A4A] px-4 py-2.5 text-xs font-bold text-[#087A4A] hover:bg-[#EAF7EF]">
              Resume Picking now ({stats.inProgress})
            </Link>
          </div>
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
