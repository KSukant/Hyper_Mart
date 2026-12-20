import { useEffect, useState } from "react";
import { IndianRupee, Package, Sparkles } from "lucide-react";
import { getPartnerEarningsApi, type PartnerEarningsData } from "@/lib/api/batch4";
import { formatINR } from "@/lib/format";

export default function DeliveryPartnerEarningsPage() {
  const [data, setData] = useState<PartnerEarningsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void getPartnerEarningsApi().then((res) => {
      setLoading(false);
      if (res.ok) setData(res.data);
    });
  }, []);

  const toRupees = (paise: number) => Math.round(paise / 100);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-900">Partner Earnings</h1>
        <p className="text-xs text-gray-500 mt-0.5">
          Base delivery fees and heavy-load bonuses credited for completed deliveries.
        </p>
      </div>

      {loading ? (
        <p className="text-sm text-gray-500">Loading earnings...</p>
      ) : !data ? (
        <p className="text-sm text-gray-500">Unable to load earnings.</p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-gray-200 bg-white p-4">
              <p className="text-xs font-semibold text-gray-500">Total earned</p>
              <p className="mt-1 flex items-center gap-1 text-2xl font-black text-emerald-800">
                <IndianRupee className="h-5 w-5" />
                {toRupees(data.totalEarnedPaise)}
              </p>
            </div>
            <div className="rounded-2xl border border-gray-200 bg-white p-4">
              <p className="text-xs font-semibold text-gray-500">Heavy load bonuses</p>
              <p className="mt-1 flex items-center gap-1 text-2xl font-black text-amber-700">
                <Sparkles className="h-5 w-5" />
                {formatINR(toRupees(data.heavyBonusTotalPaise))}
              </p>
            </div>
            <div className="rounded-2xl border border-gray-200 bg-white p-4">
              <p className="text-xs font-semibold text-gray-500">Deliveries credited</p>
              <p className="mt-1 flex items-center gap-1 text-2xl font-black text-gray-900">
                <Package className="h-5 w-5 text-gray-500" />
                {data.deliveriesCount}
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
            {data.items.length === 0 ? (
              <p className="p-6 text-sm text-gray-500">No credited deliveries yet.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-50 text-gray-600 uppercase">
                  <tr>
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3">Base fee</th>
                    <th className="px-4 py-3">Heavy bonus</th>
                    <th className="px-4 py-3">Total</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {data.items.map((item) => (
                    <tr key={item.id}>
                      <td className="px-4 py-3 font-mono font-bold">{item.orderCode}</td>
                      <td className="px-4 py-3">{formatINR(toRupees(item.baseFeePaise))}</td>
                      <td className="px-4 py-3 text-amber-700 font-bold">
                        {item.heavyBonusPaise > 0
                          ? `+${formatINR(toRupees(item.heavyBonusPaise))}`
                          : "—"}
                      </td>
                      <td className="px-4 py-3 font-black text-emerald-800">
                        {formatINR(toRupees(item.totalPaise))}
                      </td>
                      <td className="px-4 py-3 capitalize">{item.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
