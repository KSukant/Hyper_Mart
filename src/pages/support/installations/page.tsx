import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { CheckCircle2, Settings, Wrench } from "lucide-react";
import {
  staffListInstallationsApi,
  staffRegisterBrandTicketApi,
  staffUpdateInstallationStatusApi,
  type InstallationRequestItem,
} from "@/lib/api/installations";
import { toast } from "@/components/ui/primitives";

export default function StaffInstallationDeskPage() {
  const [items, setItems] = useState<InstallationRequestItem[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [tickets, setTickets] = useState<Record<string, { ticket: string; tech: string; phone: string }>>({});

  const load = useCallback(async () => {
    const r = await staffListInstallationsApi(statusFilter || undefined);
    if (r.ok) setItems(r.data.items);
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="min-h-screen bg-[#F7FAF8] p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E1E8E3] bg-white p-5">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold text-[#073922]">
              <Wrench className="h-6 w-6 text-[#087A4A]" /> Brand Installation Desk
            </h1>
            <p className="text-sm text-[#475467]">
              Register brand tickets, assign technician details, and track 48h installation SLAs.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
            >
              <option value="">All statuses</option>
              <option value="awaiting_brand">Awaiting brand</option>
              <option value="scheduled">Scheduled</option>
              <option value="in_progress">In progress</option>
              <option value="completed">Completed</option>
            </select>
            <Link
              to="/admin/installations-config"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#D0D5DD] px-4 text-sm font-bold text-[#073922]"
            >
              <Settings className="h-4 w-4" /> Terms &amp; Fit Rules
            </Link>
          </div>
        </header>

        <div className="space-y-4">
          {items.length === 0 ? (
            <div className="rounded-2xl border border-[#E1E8E3] bg-white p-8 text-center text-sm text-[#667085]">
              No installation requests found.
            </div>
          ) : (
            items.map((inst) => {
              const form = tickets[inst.requestCode] ?? {
                ticket: inst.brandTicketNo ?? "",
                tech: inst.technicianName ?? "",
                phone: inst.technicianPhone ?? "",
              };
              return (
                <div
                  key={inst.requestCode}
                  className="rounded-2xl border border-[#E1E8E3] bg-white p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-base font-extrabold text-[#073922]">
                        {inst.requestCode} · {inst.productName}
                      </p>
                      <p className="text-xs text-[#475467]">
                        Order {inst.orderCode} · Brand: {inst.brandName} · Status:{" "}
                        <strong className="capitalize">{inst.status.replace(/_/g, " ")}</strong>
                        {inst.slaBreached && (
                          <span className="ml-2 rounded bg-[#FEF3F2] px-2 py-0.5 font-bold text-[#B42318]">
                            SLA Breached
                          </span>
                        )}
                      </p>
                    </div>
                    {inst.status !== "completed" && (
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await staffUpdateInstallationStatusApi(
                            inst.requestCode,
                            "completed",
                            "Verified completed"
                          );
                          if (r.ok) {
                            toast(`${inst.requestCode} marked completed`);
                            void load();
                          } else {
                            toast(r.error.message);
                          }
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#087A4A] px-4 text-xs font-bold text-white"
                      >
                        <CheckCircle2 className="h-4 w-4" /> Mark Completed
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                    <input
                      placeholder="Brand Ticket #"
                      value={form.ticket}
                      onChange={(e) =>
                        setTickets((p) => ({
                          ...p,
                          [inst.requestCode]: { ...form, ticket: e.target.value },
                        }))
                      }
                      className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
                    />
                    <input
                      placeholder="Technician Name"
                      value={form.tech}
                      onChange={(e) =>
                        setTickets((p) => ({
                          ...p,
                          [inst.requestCode]: { ...form, tech: e.target.value },
                        }))
                      }
                      className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
                    />
                    <input
                      placeholder="Technician Phone"
                      value={form.phone}
                      onChange={(e) =>
                        setTickets((p) => ({
                          ...p,
                          [inst.requestCode]: { ...form, phone: e.target.value },
                        }))
                      }
                      className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await staffRegisterBrandTicketApi(inst.requestCode, {
                          brandTicketNo: form.ticket,
                          technicianName: form.tech || undefined,
                          technicianPhone: form.phone || undefined,
                        });
                        if (r.ok) {
                          toast(`Brand ticket registered for ${inst.requestCode}`);
                          void load();
                        } else {
                          toast(r.error.message);
                        }
                      }}
                      className="min-h-[44px] rounded-xl bg-[#073922] px-4 text-xs font-bold text-white"
                    >
                      Register Brand Ticket
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
