import { useMemo } from "react";
import { Link } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { Panel } from "@/components/hub/ui";
import { useHm } from "@/store/hm";

export default function PackerMyDayPage() {
  const gate = useGateStaff();
  const packingTasks = useHm((s) => s.packingTasks);
  const qcTasks = useHm((s) => s.qcTasks);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);

  const stats = useMemo(() => {
    if (!gate) return { toPack: 0, packingNow: 0, returned: 0, sentToQc: 0 };
    const empId = gate.staff.employeeId;
    const owned = packingTasks.filter((t) => t.assignedTo === empId || (!t.assignedTo && selfClaim));
    const isReturned = (t: (typeof owned)[number]) => {
      if (t.status === "completed") return false;
      const o = orders.find((x) => x.id === t.orderId);
      const q = [...qcTasks].reverse().find((x) => x.orderId === t.orderId);
      return Boolean(t.sendBackReason) || o?.status === "qc_failed" || q?.status === "failed";
    };
    return {
      toPack: owned.filter((t) => (t.status === "assigned" || t.status === "unassigned") && !isReturned(t)).length,
      packingNow: owned.filter((t) => t.status === "in_progress" && !isReturned(t)).length,
      returned: owned.filter((t) => isReturned(t)).length,
      sentToQc: owned.filter((t) => t.status === "completed").length,
    };
  }, [gate, packingTasks, qcTasks, orders, selfClaim]);

  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="PACKER" roleTitle="Packer · My day" currentStep={1}>
      <div className="mx-auto max-w-4xl space-y-5" data-testid="packer-my-day">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">My day</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            {gate.staff.name} ({gate.staff.employeeId}) · Shift: 2nd Shift (02:00 PM – 10:00 PM)
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Link to="/warehouse/worker/packer/to-pack" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">To pack</p>
            <p className="mt-1 font-display text-2xl font-black text-[#17231E]">{stats.toPack}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">Open To pack →</p>
          </Link>
          <Link to="/warehouse/worker/packer/active" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Packing now</p>
            <p className="mt-1 font-display text-2xl font-black text-amber-700">{stats.packingNow}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">Open Packing now →</p>
          </Link>
          <Link to="/warehouse/worker/packer/returned" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Returned from QC</p>
            <p className="mt-1 font-display text-2xl font-black text-rose-700">{stats.returned}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">Open Returned →</p>
          </Link>
          <Link to="/warehouse/worker/packer/sent" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Sent to QC</p>
            <p className="mt-1 font-display text-2xl font-black text-emerald-700">{stats.sentToQc}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">View Sent to QC →</p>
          </Link>
        </div>

        <Panel title="Packing workflow" subtitle="Start from To pack, complete scan → packages → checklist → label in Packing now, and handle QC returns promptly.">
          <div className="flex flex-wrap gap-3">
            <Link to="/warehouse/worker/packer/to-pack" className="rounded-xl bg-[#087A4A] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#065E39]">
              Go to To pack ({stats.toPack})
            </Link>
            <Link to="/warehouse/worker/packer/active" className="rounded-xl border border-[#087A4A] px-4 py-2.5 text-xs font-bold text-[#087A4A] hover:bg-[#EAF7EF]">
              Resume Packing now ({stats.packingNow})
            </Link>
          </div>
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
