import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import {
  fetchOpsCodProtectionApi,
  overrideCustomerTrustApi,
  type OpsCodOverview,
} from "@/lib/api/codProtection";
import { toast } from "@/components/ui/primitives";

export default function OpsCodProtectionPage() {
  const [data, setData] = useState<OpsCodOverview | null>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);

  const load = async () => {
    const res = await fetchOpsCodProtectionApi();
    if (res.ok) setData(res.data);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleOverride = async (customerCode: string, tier: string) => {
    setBusyCode(customerCode);
    const res = await overrideCustomerTrustApi(customerCode, tier, `Ops manual override to ${tier}`);
    setBusyCode(null);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`Updated ${customerCode} to ${tier}`);
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <ShieldAlert className="h-6 w-6 text-amber-700" />
        <div>
          <h1 className="text-2xl font-black text-gray-900">COD Protection &amp; Trust Tiers</h1>
          <p className="text-xs text-gray-500">
            Review customer COD reliability scores, no-shows, appeals, and manual tier overrides.
          </p>
        </div>
      </div>

      {data && (
        <>
          <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 font-bold text-gray-600">
                <tr>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Score</th>
                  <th className="px-4 py-3">Tier</th>
                  <th className="px-4 py-3">COD Delivered</th>
                  <th className="px-4 py-3">Failed / No-Show</th>
                  <th className="px-4 py-3">Override</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.customers.map((c) => (
                  <tr key={c.customerCode}>
                    <td className="px-4 py-3 font-semibold text-gray-900">
                      {c.name} <span className="font-mono text-gray-400">({c.customerCode})</span>
                    </td>
                    <td className="px-4 py-3 font-mono font-bold">{c.score}/100</td>
                    <td className="px-4 py-3 capitalize font-semibold">{c.codTier.replace("_", " ")}</td>
                    <td className="px-4 py-3">{c.successfulCodCount}</td>
                    <td className="px-4 py-3">
                      {c.failedCodCount} ({c.noShow30d} no-show)
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {(["trusted", "caution", "prepaid_only"] as const).map((tier) => (
                          <button
                            key={tier}
                            type="button"
                            disabled={busyCode === c.customerCode || c.codTier === tier}
                            onClick={() => void handleOverride(c.customerCode, tier)}
                            className="rounded-lg border border-gray-200 px-2 py-1 text-[11px] font-semibold hover:bg-gray-50 disabled:opacity-40"
                          >
                            {tier}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {data.appeals.length > 0 && (
            <div className="rounded-2xl border border-gray-200 bg-white p-4">
              <h2 className="text-sm font-bold text-gray-900">Recent COD Appeals</h2>
              <ul className="mt-2 space-y-1 text-xs">
                {data.appeals.map((a) => (
                  <li key={a.caseCode} className="flex justify-between">
                    <span className="font-mono font-bold">{a.caseCode}</span>
                    <span className="capitalize text-gray-600">{a.status}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
