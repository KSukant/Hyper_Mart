import { useMemo, useState } from "react";
import { useLocation } from "react-router";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { useGateStaff } from "@/components/hub/StaffGate";
import { EmptyNote, Panel, fmtTime } from "@/components/hub/ui";
import { useHm } from "@/store/hm";
import { MovedBanner, ReadOnlyHistoryRow, isTodayIso } from "@/components/warehouse/worker/workerUtils";
import { cn } from "@/lib/cn";

export default function PickerCompletedPage() {
  const gate = useGateStaff();
  const location = useLocation();
  const pickingTasks = useHm((s) => s.pickingTasks);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const [filter, setFilter] = useState<"all" | "today">("all");
  const movedNote = (location.state as { movedNote?: string } | null)?.movedNote;

  const completed = useMemo(() => {
    if (!gate) return [];
    const empId = gate.staff.employeeId;
    return pickingTasks
      .filter((t) => (t.assignedTo === empId || (!t.assignedTo && selfClaim)) && t.status === "completed")
      .filter((t) => (filter === "today" ? isTodayIso(t.completedAt ?? t.createdAt) : true))
      .sort((a, b) => (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt));
  }, [gate, pickingTasks, selfClaim, filter]);

  if (!gate) return null;

  return (
    <WarehouseWorkerShell role="PICKER" roleTitle="Picker · Completed" currentStep={5}>
      <div className="mx-auto max-w-4xl space-y-4" data-testid="picker-completed">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="font-display text-2xl font-black text-[#17231E]">Completed</h1>
            <p className="text-xs text-gray-500 mt-0.5">Finished pick tasks (read-only). Click a row to view item details.</p>
          </div>
          <div className="flex gap-1.5">
            {(["all", "today"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-xs font-bold capitalize",
                  filter === f ? "border-[#087A4A] bg-[#087A4A] text-white" : "border-gray-300 bg-white text-gray-700"
                )}
              >
                {f === "today" ? "Today" : "All"}
              </button>
            ))}
          </div>
        </div>

        {movedNote && <MovedBanner message={movedNote} linkLabel="Go to New tasks" to="/warehouse/worker/picker/new" />}

        <Panel title={`Completed pick tasks (${completed.length})`} testId="picker-completed-list">
          {completed.length === 0 ? (
            <EmptyNote>No completed pick tasks match this filter.</EmptyNote>
          ) : (
            <div className="space-y-2">
              {completed.map((t) => {
                const o = orders.find((x) => x.id === t.orderId);
                return (
                  <ReadOnlyHistoryRow
                    key={t.id}
                    id={t.orderId}
                    subtitle={`${o ? `${o.items.length} lines · Slot ${o.slot.slotLabel} · ` : ""}Completed ${fmtTime(t.completedAt ?? t.createdAt)}`}
                    status="completed"
                  >
                    {o ? (
                      <ul className="space-y-1">
                        {o.items.map((l) => (
                          <li key={l.lineId} className="flex flex-wrap justify-between gap-2">
                            <span>
                              <strong>{l.name}</strong> ({l.sku}) · Bin {l.bin}
                            </span>
                            <span className="font-mono text-gray-600">
                              Picked {l.pickedQty}/{l.qtyOrdered}
                              {l.actualWeightGrams ? ` · ${l.actualWeightGrams}g` : ""}
                              {l.shortQty > 0 ? ` · Short ${l.shortQty}` : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-gray-500">Order details unavailable.</p>
                    )}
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
