import { useMemo } from "react";
import { Link } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { Panel } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { getActiveQcOrderId } from "@/components/warehouse/worker/workerUtils";

export default function QcMyDayPage() {
  const gate = useGateStaff();
  const qcTasks = useHm((s) => s.qcTasks);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);

  const stats = useMemo(() => {
    if (!gate) return { waiting: 0, checkingNow: 0, passed: 0, failed: 0 };
    const empId = gate.staff.employeeId;
    const owned = qcTasks.filter((t) => t.assignedTo === empId || !t.assignedTo || selfClaim);
    const waitingList = owned.filter((t) => t.status === "pending" || t.status === "assigned");
    const activeId = getActiveQcOrderId();
    return {
      waiting: waitingList.length,
      checkingNow: activeId && waitingList.some((t) => t.orderId === activeId) ? 1 : 0,
      passed: owned.filter((t) => t.status === "passed").length,
      failed: owned.filter((t) => t.status === "failed" || t.status === "hold").length,
    };
  }, [gate, qcTasks, selfClaim]);

  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="QUALITY_CHECKER" roleTitle="Quality Checker · My day" currentStep={1}>
      <div className="mx-auto max-w-4xl space-y-5" data-testid="qc-my-day">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">My day</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            {gate.staff.name} ({gate.staff.employeeId}) · Shift: 1st Shift (06:00 AM – 02:00 PM)
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Link to="/warehouse/worker/quality-checker/queue" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Waiting</p>
            <p className="mt-1 font-display text-2xl font-black text-[#17231E]">{stats.waiting}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">Open QC queue →</p>
          </Link>
          <Link to="/warehouse/worker/quality-checker/active" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Checking now</p>
            <p className="mt-1 font-display text-2xl font-black text-amber-700">{stats.checkingNow}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">Open Checking now →</p>
          </Link>
          <Link to="/warehouse/worker/quality-checker/failed" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Failed</p>
            <p className="mt-1 font-display text-2xl font-black text-rose-700">{stats.failed}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">View Failed →</p>
          </Link>
          <Link to="/warehouse/worker/quality-checker/passed" className="rounded-2xl border border-[#E1E8E3] bg-white p-4 shadow-2xs transition hover:border-[#087A4A]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Passed</p>
            <p className="mt-1 font-display text-2xl font-black text-emerald-700">{stats.passed}</p>
            <p className="mt-1 text-xs font-semibold text-[#087A4A]">View Passed →</p>
          </Link>
        </div>

        <Panel title="Inspection workflow" subtitle="Start an order from QC queue, verify packages and cold-chain/damage checks in Checking now, then Pass or Fail.">
          <div className="flex flex-wrap gap-3">
            <Link to="/warehouse/worker/quality-checker/queue" className="rounded-xl bg-[#087A4A] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#065E39]">
              Go to QC queue ({stats.waiting})
            </Link>
            <Link to="/warehouse/worker/quality-checker/active" className="rounded-xl border border-[#087A4A] px-4 py-2.5 text-xs font-bold text-[#087A4A] hover:bg-[#EAF7EF]">
              Resume Checking now ({stats.checkingNow})
            </Link>
          </div>
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
