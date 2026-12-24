import { useEffect, useState } from "react";
import { Link } from "react-router";
import { fetchAskedForApi, type AskedFor } from "@/lib/api/adminFit";

export default function AdminCompatRequestsPage() {
  const [rows, setRows] = useState<AskedFor[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    void fetchAskedForApi().then((r) => {
      setError(!r.ok);
      setRows(r.ok ? r.data : []);
    });
  }, []);
  return (
    <div className="space-y-4" data-testid="admin-compat-requests">
      <header>
        <h1 className="text-2xl font-black text-gray-900">Asked for</h1>
        <p className="text-xs text-gray-500">Customers who asked us to confirm a fit. They are told when you add a rule.</p>
      </header>
      {error && <p className="text-sm text-amber-900">We couldn't load this list. Please refresh.</p>}
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="text-xs text-gray-500">
            <th className="py-2">Product</th>
            <th>Model</th>
            <th>Asked</th>
            <th>Latest</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows === null && (
            <tr>
              <td colSpan={5}>
                <div className="h-10 animate-pulse rounded bg-gray-100" />
              </td>
            </tr>
          )}
          {rows?.length === 0 && (
            <tr>
              <td colSpan={5} className="py-4 text-gray-500">
                Nobody is waiting for an answer.
              </td>
            </tr>
          )}
          {rows?.map((r) => (
            <tr key={`${r.productCode}-${r.device.id}`} className="border-t border-gray-100">
              <td className="py-2 font-semibold">{r.productName}</td>
              <td>
                {r.device.brand} {r.device.label}
              </td>
              <td>{r.count}</td>
              <td>{new Date(r.latestAt).toLocaleDateString("en-IN")}</td>
              <td>
                <Link
                  className="inline-flex min-h-[44px] items-center font-bold text-[#085A2E] underline"
                  to={`/admin/compatibility?product=${encodeURIComponent(r.productCode)}&device=${encodeURIComponent(r.device.label)}`}
                >
                  Set rule
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
