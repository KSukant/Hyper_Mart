import { useMemo } from "react";
import { useNavigate } from "react-router";
import { RotateCcw } from "lucide-react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { BigButton, EmptyNote, Panel } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { CompactTaskCard } from "@/components/warehouse/worker/workerUtils";

export default function PackerReturnedPage() {
  const gate = useGateStaff();
  const navigate = useNavigate();
  const packingTasks = useHm((s) => s.packingTasks);
  const qcTasks = useHm((s) => s.qcTasks);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);

  const returned = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    return packingTasks
      .filter((t) => {
        if (!(t.assignedTo === empId || (!t.assignedTo && selfClaim))) return false;
        if (t.status === "completed") return false;
        const o = orders.find((x) => x.id === t.orderId);
        const q = [...qcTasks].reverse().find((x) => x.orderId === t.orderId);
        return Boolean(t.sendBackReason) || o?.status === "qc_failed" || q?.status === "failed";
      })
      .map((t) => {
        const o = orders.find((x) => x.id === t.orderId);
        const q = [...qcTasks].reverse().find((x) => x.orderId === t.orderId);
        return { task: t, order: o, reason: t.sendBackReason || q?.reason || "QC failed — re-pack required" };
      });
  }, [gate, packingTasks, qcTasks, orders, selfClaim]);

  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="PACKER" roleTitle="Packer · Returned from QC" currentStep={4}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="packer-returned">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Returned from QC</h1>
          <p className="text-xs text-gray-500 mt-0.5">Orders failed by Quality Check that need re-packing.</p>
        </div>

        <Panel title={`QC returns (${returned.length})`} testId="packer-returned-list">
          {returned.length === 0 ? (
            <EmptyNote>No orders returned from QC.</EmptyNote>
          ) : (
            <div className="space-y-3">
              {returned.map(({ task, order, reason }) => {
                if (!order) return null;
                return (
                  <CompactTaskCard
                    key={task.id}
                    order={order}
                    statusLabel="qc_failed"
                    testId="pack-returned-card"
                    meta={<span className="font-semibold text-rose-700">QC reason: {reason}</span>}
                    action={
                      <BigButton
                        onClick={() =>
                          navigate(`/warehouse/worker/packer/active?orderId=${encodeURIComponent(order.id)}`, {
                            state: { movedNote: `Re-packing ${order.id} in Packing now` },
                          })
                        }
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden /> Re-pack
                      </BigButton>
                    }
                  />
                );
              })}
            </div>
          )}
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
