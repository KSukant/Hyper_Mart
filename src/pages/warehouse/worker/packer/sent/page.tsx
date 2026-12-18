import { useMemo, useState } from "react";
import { useLocation } from "react-router";
import { Printer } from "lucide-react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { ActionMessage, EmptyNote, Panel, SmallButton, fmtTime, useHubAction } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { staffActor } from "@/lib/api/types";
import { printPackageLabel } from "@/lib/api/fulfilment";
import { MovedBanner, ReadOnlyHistoryRow } from "@/components/warehouse/worker/workerUtils";

export default function PackerSentToQcPage() {
  const gate = useGateStaff();
  const location = useLocation();
  const packingTasks = useHm((s) => s.packingTasks);
  const qcTasks = useHm((s) => s.qcTasks);
  const packages = useHm((s) => s.packages);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const { msg, runAsync } = useHubAction();
  const [previewPkgId, setPreviewPkgId] = useState<string | null>(null);
  const movedNote = (location.state as { movedNote?: string } | null)?.movedNote;

  const completed = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    return packingTasks
      .filter((t) => (t.assignedTo === empId || (!t.assignedTo && selfClaim)) && t.status === "completed")
      .sort((a, b) => (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt));
  }, [gate, packingTasks, selfClaim]);

  if (!gate) return null;
  const actor = staffActor(gate.staff);

  return (
    <WarehouseWorkerShell role="PACKER" roleTitle="Packer · Sent to QC" currentStep={5}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="packer-sent">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Sent to QC</h1>
          <p className="text-xs text-gray-500 mt-0.5">Completed packing tasks (read-only). Click a row to view packages or reprint labels.</p>
        </div>

        {movedNote && <MovedBanner message={movedNote} linkLabel="Go to To pack" to="/warehouse/worker/packer/to-pack" />}
        <ActionMessage msg={msg} />

        <Panel title={`Completed packing (${completed.length})`} testId="packer-sent-list">
          {completed.length === 0 ? (
            <EmptyNote>No completed packing tasks yet.</EmptyNote>
          ) : (
            <div className="space-y-2">
              {completed.map((t) => {
                const o = orders.find((x) => x.id === t.orderId);
                const latestQc = [...qcTasks].reverse().find((q) => q.orderId === t.orderId);
                const qcChip =
                  latestQc?.status === "passed"
                    ? "qc_passed"
                    : latestQc?.status === "failed"
                      ? "qc_failed"
                      : "qc_pending";
                const orderPkgs = packages.filter((p) => p.orderId === t.orderId);

                return (
                  <ReadOnlyHistoryRow
                    key={t.id}
                    id={t.orderId}
                    subtitle={`${orderPkgs.length} package(s) · Packed ${fmtTime(t.completedAt ?? t.createdAt)}`}
                    status={qcChip}
                  >
                    <div className="space-y-2">
                      {orderPkgs.map((pkg, idx) => (
                        <div key={pkg.id} className="space-y-1.5 rounded-lg border border-gray-200 bg-white p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-bold text-gray-900">
                              {pkg.id} · {pkg.packagingType} · {pkg.weightKg} kg
                            </span>
                            <SmallButton
                              tone="plain"
                              onClick={() => {
                                setPreviewPkgId(pkg.id);
                                void runAsync(() => printPackageLabel(actor, t.orderId, pkg.id), `Label reprinted for ${pkg.id}.`);
                              }}
                            >
                              <Printer className="h-3.5 w-3.5" /> Reprint Label
                            </SmallButton>
                          </div>
                          {previewPkgId === pkg.id && o && (
                            <div className="rounded border border-dashed border-gray-400 bg-gray-50 p-2 font-mono text-[11px]">
                              <p className="font-bold">HYPERMART SHIPPING LABEL — {pkg.id}</p>
                              <p>Order: {o.id} · Package {idx + 1} of {orderPkgs.length}</p>
                              <p>PIN: {o.address.pincode} ({o.address.area}) · Slot: {o.slot.slotLabel}</p>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </ReadOnlyHistoryRow>
                );
              })}
            </div>
          )}
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
