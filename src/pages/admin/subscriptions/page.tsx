import { useEffect, useState } from "react";
import {
  fetchAdminSubscriptionsListApi,
  fetchAdminSubscriptionsOverviewApi,
  type AdminSubscriptionsOverview,
} from "@/lib/api/subscriptions";
import { formatINR } from "@/lib/format";

export default function AdminSubscriptionsPage() {
  const [overview, setOverview] = useState<AdminSubscriptionsOverview | null>(null);
  const [items, setItems] = useState<
    Array<{
      subscriptionCode: string;
      customerCode: string;
      customerName: string;
      status: string;
      createdAt: string;
    }>
  >([]);

  useEffect(() => {
    void Promise.all([
      fetchAdminSubscriptionsOverviewApi(),
      fetchAdminSubscriptionsListApi(),
    ]).then(([o, l]) => {
      if (o.ok) setOverview(o.data);
      if (l.ok) setItems(l.data.items);
    });
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-extrabold text-ink">Morning Basket Subscriptions</h1>
        <p className="text-sm text-muted">5–7 AM daily essentials capacity, built baskets, and skips.</p>
      </div>

      {overview && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <p className="text-xs text-muted">Active subscriptions</p>
            <p className="mt-1 text-2xl font-extrabold text-ink">{overview.activeCount}</p>
          </div>
          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <p className="text-xs text-muted">Tomorrow&apos;s baskets ({overview.tomorrowDate})</p>
            <p className="mt-1 text-2xl font-extrabold text-ink">
              {overview.tomorrowBasketsCount} · {formatINR(Math.round(overview.tomorrowBasketsValuePaise / 100))}
            </p>
          </div>
          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <p className="text-xs text-muted">Slot capacity used</p>
            <p className="mt-1 text-2xl font-extrabold text-ink">
              {overview.slotUsed} / {overview.slotCapacity}
            </p>
          </div>
          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <p className="text-xs text-muted">Failed / skipped</p>
            <p className="mt-1 text-2xl font-extrabold text-ink">
              {overview.failuresCount} failed ·{" "}
              {Object.values(overview.skippedByReason).reduce((a, b) => a + b, 0)} skipped
            </p>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-50 text-xs font-bold text-muted">
            <tr>
              <th className="px-4 py-3">Code</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Created</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {items.map((it) => (
              <tr key={it.subscriptionCode}>
                <td className="px-4 py-3 font-bold text-ink">{it.subscriptionCode}</td>
                <td className="px-4 py-3">
                  {it.customerName} ({it.customerCode})
                </td>
                <td className="px-4 py-3 capitalize">{it.status}</td>
                <td className="px-4 py-3 text-xs text-muted">{it.createdAt.slice(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
