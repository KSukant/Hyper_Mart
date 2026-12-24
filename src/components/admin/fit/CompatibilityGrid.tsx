import { useCallback, useEffect, useState } from "react";
import { toast } from "@/components/ui/primitives";
import {
  fetchAdminCompatApi,
  fetchCompatSettingsApi,
  importCompatApi,
  putAdminCompatApi,
  setAccessoryTypeApi,
  type CompatRow,
  type ImportResult,
} from "@/lib/api/adminFit";
import { searchDeviceModelsApi, type DeviceModelLite } from "@/lib/api/fit";

type Draft = { status: "" | "compatible" | "not_compatible"; note: string };

/** Product-level compatibility grid: model, status (Compatible / Not compatible / Unknown), note. */
export function CompatibilityGrid({ productCode, focusDevice }: { productCode: string; focusDevice?: string }) {
  const [data, setData] = useState<{ name: string; accessoryType: string | null; rows: CompatRow[] } | null>(null);
  const [types, setTypes] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [extra, setExtra] = useState<DeviceModelLite[]>([]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<DeviceModelLite[]>([]);
  const [bulkQ, setBulkQ] = useState("");
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [d, s] = await Promise.all([fetchAdminCompatApi(productCode), fetchCompatSettingsApi()]);
    if (d.ok) {
      setData(d.data);
      setDrafts(Object.fromEntries(d.data.rows.filter((r) => !r.skuCode).map((r) => [r.device.id, { status: r.status, note: r.note ?? "" }])));
    }
    if (s.ok) setTypes(s.data.categories);
  }, [productCode]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (focusDevice) void searchDeviceModelsApi(focusDevice).then((r) => r.ok && setExtra(r.data.slice(0, 1)));
  }, [focusDevice]);

  useEffect(() => {
    if (q.trim().length < 2) return setHits([]);
    const t = window.setTimeout(() => void searchDeviceModelsApi(q.trim()).then((r) => setHits(r.ok ? r.data : [])), 250);
    return () => window.clearTimeout(t);
  }, [q]);

  if (!data) return <div className="h-24 animate-pulse rounded-2xl bg-gray-100" />;

  const ids = [...new Set([...data.rows.filter((r) => !r.skuCode).map((r) => r.device.id), ...extra.map((e) => e.id), ...Object.keys(drafts)])];
  const labelOf = (id: string) =>
    data.rows.find((r) => r.device.id === id)?.device ?? extra.find((e) => e.id === id) ?? hits.find((h) => h.id === id) ?? { id, label: id, brand: "" };

  const save = async () => {
    setBusy(true);
    const rows = ids.map((id) => ({
      productId: productCode,
      deviceModelId: id,
      status: drafts[id]?.status ?? "",
      note: drafts[id]?.note || undefined,
    }));
    const r = await putAdminCompatApi(rows);
    setBusy(false);
    toast(r.ok ? `Saved · ${r.data.created} new, ${r.data.updated} changed, ${r.data.deleted} cleared` : "We couldn't save the grid");
    if (r.ok) void load();
  };

  const bulk = async (status: "compatible" | "not_compatible") => {
    if (bulkQ.trim().length < 2) return;
    const r = await searchDeviceModelsApi(bulkQ.trim());
    if (!r.ok) return;
    setDrafts((d) => {
      const n = { ...d };
      r.data.forEach((m) => (n[m.id] = { status, note: n[m.id]?.note ?? "" }));
      return n;
    });
    setExtra((e) => [...e, ...r.data]);
    toast(`${r.data.length} models set — press Save to apply`);
  };

  return (
    <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-5" aria-label="Compatibility">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-gray-900">Compatibility</h2>
          <p className="text-xs text-gray-500">No row means "Not confirmed". Customers see exactly what you set here.</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          Accessory type
          <select
            value={data.accessoryType ?? ""}
            onChange={async (e) => {
              const r = await setAccessoryTypeApi(productCode, e.target.value || null);
              toast(r.ok ? "Accessory type saved" : "We couldn't save that");
              void load();
            }}
            className="h-11 rounded-xl border border-gray-300 px-2"
          >
            <option value="">Not an accessory</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {t.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </label>
      </header>

      {!data.accessoryType ? (
        <p className="text-sm text-gray-600">Choose an accessory type to start adding fit rules.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <input
              aria-label="Add a model"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search a model to add"
              className="h-11 w-64 rounded-xl border border-gray-300 px-3 text-sm"
            />
            {hits.map((h) => (
              <button
                key={h.id}
                type="button"
                className="min-h-[44px] rounded-full border border-gray-300 px-3 text-xs font-semibold"
                onClick={() => {
                  setExtra((e) => [...e, h]);
                  setDrafts((d) => ({ ...d, [h.id]: d[h.id] ?? { status: "compatible", note: "" } }));
                  setQ("");
                }}
              >
                + {h.brand} {h.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              aria-label="Series to set in bulk"
              value={bulkQ}
              onChange={(e) => setBulkQ(e.target.value)}
              placeholder="e.g. Galaxy S23"
              className="h-11 w-48 rounded-xl border border-gray-300 px-3 text-sm"
            />
            <button type="button" className="min-h-[44px] rounded-xl border border-emerald-700 px-3 font-bold text-emerald-800" onClick={() => void bulk("compatible")}>
              Mark all compatible
            </button>
            <button type="button" className="min-h-[44px] rounded-xl border border-red-700 px-3 font-bold text-red-700" onClick={() => void bulk("not_compatible")}>
              Mark all not compatible
            </button>
          </div>

          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs text-gray-500">
                <th className="py-2">Model</th>
                <th>Status</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {ids.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-4 text-gray-500">
                    No rules yet.
                  </td>
                </tr>
              )}
              {ids.map((id) => (
                <tr key={id} className="border-t border-gray-100">
                  <td className="py-2 pr-2 font-semibold">
                    {labelOf(id).brand} {labelOf(id).label}
                  </td>
                  <td className="pr-2">
                    <select
                      aria-label={`Status for ${labelOf(id).label}`}
                      value={drafts[id]?.status ?? ""}
                      onChange={(e) => setDrafts((d) => ({ ...d, [id]: { status: e.target.value as Draft["status"], note: d[id]?.note ?? "" } }))}
                      className="h-11 rounded-xl border border-gray-300 px-2"
                    >
                      <option value="compatible">Compatible</option>
                      <option value="not_compatible">Not compatible</option>
                      <option value="">Unknown</option>
                    </select>
                  </td>
                  <td>
                    <input
                      aria-label={`Note for ${labelOf(id).label}`}
                      maxLength={120}
                      value={drafts[id]?.note ?? ""}
                      onChange={(e) => setDrafts((d) => ({ ...d, [id]: { status: d[id]?.status ?? "compatible", note: e.target.value } }))}
                      className="h-11 w-full rounded-xl border border-gray-300 px-2"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" disabled={busy} className="min-h-[44px] rounded-xl bg-[#085A2E] px-5 text-sm font-bold text-white" onClick={() => void save()}>
            Save grid
          </button>

          <details>
            <summary className="min-h-[44px] cursor-pointer content-center text-sm font-bold">Import CSV for this product</summary>
            <p className="text-xs text-gray-500">Columns: product_sku_or_slug, brand, model, variant, status, note</p>
            <textarea
              aria-label="CSV"
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
              rows={4}
              className="mt-2 w-full rounded-xl border border-gray-300 p-2 font-mono text-xs"
            />
            <button
              type="button"
              className="mt-2 min-h-[44px] rounded-xl border border-gray-300 px-4 text-sm font-bold"
              onClick={async () => {
                const r = await importCompatApi(csv);
                if (r.ok) {
                  setResult(r.data);
                  void load();
                } else toast("We couldn't read that CSV");
              }}
            >
              Import
            </button>
            {result && (
              <p className="mt-2 text-xs" aria-live="polite">
                {result.created} created · {result.updated} updated · {result.errors.length} problems
                {result.errors.slice(0, 5).map((e) => (
                  <span key={e.row} className="block text-red-700">
                    Row {e.row}: {e.error}
                  </span>
                ))}
              </p>
            )}
          </details>
        </>
      )}
    </section>
  );
}
