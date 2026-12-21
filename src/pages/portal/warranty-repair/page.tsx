import { useEffect, useState } from "react";
import { LiveSupportDeskView } from "@/components/portal/SupportPanels";
import {
  fetchSupportWarrantyClaimsApi,
  updateSupportWarrantyClaimApi,
  type SupportWarrantyClaimRow,
} from "@/lib/api/warranty";
import { toast } from "@/components/ui/primitives";

export default function WarrantyRepairPage() {
  const [claims, setClaims] = useState<SupportWarrantyClaimRow[]>([]);

  const load = async () => {
    const res = await fetchSupportWarrantyClaimsApi();
    if (res.ok) setClaims(res.data.items);
  };

  useEffect(() => {
    void load();
  }, []);

  const advance = async (claimCode: string, status: string) => {
    const res = await updateSupportWarrantyClaimApi(claimCode, { status });
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`Updated ${claimCode} to ${status}`);
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Warranty &amp; Repair Support</h1>
        <p className="text-xs text-gray-500 mt-1">
          Appliance and electronics warranty cards, DOA exchanges, and brand service coordination.
        </p>
      </div>

      {claims.length > 0 && (
        <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
          <h2 className="text-sm font-bold text-gray-900">Warranty Claims Queue</h2>
          <div className="space-y-2">
            {claims.map((c) => (
              <div key={c.claimCode} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-100 p-3 text-xs">
                <div>
                  <strong className="font-mono">{c.claimCode}</strong> · {c.productName} ({c.customerName})
                  <p className="text-gray-500">
                    {c.claimType.replace("_", " ")} · Status: <b className="capitalize">{c.status}</b> · {c.issueSummary}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {c.status === "opened" && (
                    <button
                      type="button"
                      onClick={() => void advance(c.claimCode, "pack_sent")}
                      className="rounded-lg bg-emerald-700 px-2.5 py-1 font-bold text-white"
                    >
                      Mark Pack Sent
                    </button>
                  )}
                  {c.status === "pack_sent" && (
                    <button
                      type="button"
                      onClick={() => void advance(c.claimCode, "with_brand")}
                      className="rounded-lg bg-amber-700 px-2.5 py-1 font-bold text-white"
                    >
                      With Brand
                    </button>
                  )}
                  {(c.status === "with_brand" || c.status === "opened") && (
                    <button
                      type="button"
                      onClick={() => void advance(c.claimCode, "repaired")}
                      className="rounded-lg border border-gray-200 px-2.5 py-1 font-bold text-gray-800"
                    >
                      Mark Repaired
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <LiveSupportDeskView initialFilter="warranty" />
    </div>
  );
}
