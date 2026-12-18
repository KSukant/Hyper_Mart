import { useMemo } from "react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { EmptyNote, Panel, StatusPill, fmtTime } from "@/components/hub/ui";
import { useHm } from "@/store/hm";

export default function PickerShortagesPage() {
  const gate = useGateStaff();
  const pickingTasks = useHm((s) => s.pickingTasks);
  const orders = useHm((s) => s.orders);
  const exceptions = useHm((s) => s.exceptions);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);

  const items = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    const owned = pickingTasks.filter((t) => t.assignedTo === empId || (!t.assignedTo && selfClaim));
    return owned
      .map((t) => {
        const order = orders.find((o) => o.id === t.orderId);
        const excs = exceptions.filter((e) => e.orderId === t.orderId && e.type === "shortage");
        if (t.status !== "blocked" && excs.length === 0) return null;
        return { task: t, order, excs };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [gate, pickingTasks, orders, exceptions, selfClaim]);

  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="PICKER" roleTitle="Picker · Shortages" currentStep={4}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="picker-shortages">
        <div>
          <h1 className="font-display text-2xl font-black text-[#17231E]">Shortages</h1>
          <p className="text-xs text-gray-500 mt-0.5">Tasks with shortage exceptions awaiting Operations / customer decision and their outcomes.</p>
        </div>

        <Panel title={`Shortage cases (${items.length})`} testId="picker-shortages-list">
          {items.length === 0 ? (
            <EmptyNote>No shortage exceptions on your pick tasks.</EmptyNote>
          ) : (
            <div className="space-y-3">
              {items.map(({ task, order, excs }) => (
                <article key={task.id} className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-sm font-black text-[#17231E]">{task.orderId}</span>
                      {order && (
                        <span className="ml-2 text-gray-600">
                          Slot {order.slot.slotLabel} · Updated {fmtTime(order.updatedAt)}
                        </span>
                      )}
                    </div>
                    <StatusPill status={task.status} />
                  </div>
                  {excs.map((e) => (
                    <div key={e.id} className="rounded-lg border border-amber-200 bg-white p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-gray-900">{e.id}</span>
                        <StatusPill status={e.status} />
                      </div>
                      <p className="mt-1 text-gray-700">{e.description}</p>
                      {e.resolution && (
                        <p className="mt-1 font-semibold text-emerald-800">Decision: {e.resolution}</p>
                      )}
                    </div>
                  ))}
                </article>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </WarehouseWorkerShell>
  );
}
