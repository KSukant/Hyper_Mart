import { useEffect, useState } from "react";
import { Download, ShieldCheck, Wrench } from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { toast } from "@/components/ui/primitives";
import {
  fetchMyWarrantiesApi,
  openWarrantyClaimApi,
  type WarrantyRecordData,
} from "@/lib/api/warranty";
import { useAuth } from "@/store";
import { FitDevicesSection } from "@/components/fit/FitDevicesSection";
import { isApiDataSource } from "@/lib/api/http";

export default function AccountDevicesPage() {
  const customerId = useAuth((s) => s.customerId);
  const [items, setItems] = useState<WarrantyRecordData[]>([]);
  const [activeCode, setActiveCode] = useState<string | null>(null);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!customerId) return;
    const res = await fetchMyWarrantiesApi();
    if (res.ok) setItems(res.data.items);
  };

  useEffect(() => {
    void load();
  }, [customerId]);

  const handleOpenClaim = async (warrantyCode: string) => {
    if (issue.trim().length < 5) {
      toast("Describe the issue in at least 5 characters.");
      return;
    }
    setBusy(true);
    const res = await openWarrantyClaimApi(warrantyCode, issue.trim());
    setBusy(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`Warranty claim ${res.data.claimCode} opened.`);
    setIssue("");
    setActiveCode(null);
    await load();
  };

  return (
    <TaskPage>
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">My Devices</h1>
          <p className="mt-1 text-sm text-muted">
            Digital warranty cards, serial numbers, service center details, and one-tap brand claim packs.
          </p>
        </div>

        {isApiDataSource() && customerId && <FitDevicesSection />}

        <h2 className="text-lg font-extrabold text-ink">Warranty</h2>

        {items.length === 0 ? (
          <div className="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-muted">
            No warranty cards yet. Warranties are created automatically when electronics orders are delivered.
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((w) => (
              <div key={w.warrantyCode} className="rounded-2xl border border-stone-200 bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-5 w-5 text-emerald-700" />
                      <h2 className="text-base font-extrabold text-ink">{w.productName}</h2>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Card <span className="font-mono font-bold">{w.warrantyCode}</span> · Order {w.orderCode}
                      {w.serialNumber && <> · Serial <span className="font-mono">{w.serialNumber}</span></>}
                    </p>
                  </div>
                  <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800 capitalize">
                    {w.status.replace("_", " ")} · Expires {w.expiresAt.slice(0, 10)}
                  </span>
                </div>

                <p className="text-xs text-stone-600">{w.coverageText}</p>
                <p className="text-xs text-stone-500">
                  Service Desk: {w.serviceCenterAddress} ({w.serviceCenterPhone})
                </p>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveCode(activeCode === w.warrantyCode ? null : w.warrantyCode)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 px-3 py-1.5 text-xs font-bold text-ink hover:bg-stone-50"
                  >
                    <Wrench className="h-3.5 w-3.5" /> Open Warranty Claim
                  </button>
                </div>

                {activeCode === w.warrantyCode && (
                  <div className="space-y-2 rounded-xl bg-stone-50 p-3">
                    <textarea
                      rows={2}
                      value={issue}
                      onChange={(e) => setIssue(e.target.value)}
                      placeholder="Describe the hardware defect or issue..."
                      className="w-full rounded-lg border border-stone-200 bg-white p-2 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleOpenClaim(w.warrantyCode)}
                      className="rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                    >
                      Submit Claim
                    </button>
                  </div>
                )}

                {w.claims.length > 0 && (
                  <div className="border-t border-stone-100 pt-3 space-y-2">
                    <p className="text-xs font-bold text-ink">Claims</p>
                    {w.claims.map((cl) => (
                      <div key={cl.claimCode} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-stone-50 px-3 py-2 text-xs">
                        <div>
                          <span className="font-mono font-bold">{cl.claimCode}</span> ·{" "}
                          <span className="capitalize">{cl.claimType.replace("_", " ")}</span> ·{" "}
                          <span className="font-semibold capitalize">{cl.status.replace("_", " ")}</span>
                          <p className="text-[11px] text-muted">{cl.issueSummary}</p>
                        </div>
                        <a
                          href={`/api/v1/me/claims/${encodeURIComponent(cl.claimCode)}/pack.pdf`}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-50"
                        >
                          <Download className="h-3.5 w-3.5" /> Claim Pack PDF
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </TaskPage>
  );
}
