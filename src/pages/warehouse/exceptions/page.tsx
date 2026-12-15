import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { ManagerPipelinePanel } from "@/components/hub/HubPanels";
import { useHm } from "@/store/hm";
import { EmptyNote, Panel, fmtTime } from "@/components/hub/ui";

export default function ExceptionManagementPage() {
  const exceptions = useHm((s) => s.exceptions);
  return (
    <WarehouseManagerShell pageNumber={8} pageTitle="Exception Management">
      <div className="space-y-6">
        <div>
          <h1 className="font-display font-black text-2xl sm:text-3xl text-[#17231E] tracking-tight">
            Exception Management
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 font-medium mt-0.5">
            Resolve picking shortages, packing send-backs, and QC failures before orders proceed to dispatch.
          </p>
        </div>
        <ManagerPipelinePanel />
        <Panel title={`All Logged Exceptions (${exceptions.length})`} subtitle="Live audit trail of warehouse exceptions.">
          {exceptions.length === 0 ? (
            <EmptyNote>No warehouse exceptions logged.</EmptyNote>
          ) : (
            <ul className="divide-y divide-gray-100 text-xs">
              {exceptions.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <strong className="font-mono text-sm">{e.id}</strong> · {e.orderId} · <span className="uppercase font-bold">{e.type}</span>
                    <p className="text-gray-600">{e.description}</p>
                    {e.resolution && <p className="text-emerald-700 font-semibold">Resolved ({e.resolvedBy}): {e.resolution}</p>}
                  </div>
                  <span className="rounded-full bg-gray-100 px-2.5 py-0.5 font-bold uppercase">{e.status} · {fmtTime(e.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </WarehouseManagerShell>
  );
}
