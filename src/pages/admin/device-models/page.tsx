import { useCallback, useEffect, useState } from "react";
import { toast } from "@/components/ui/primitives";
import {
  createAdminModelApi,
  fetchAdminModelsApi,
  importModelsApi,
  patchAdminModelApi,
  type AdminModel,
  type ImportResult,
} from "@/lib/api/adminFit";

const TYPES = ["phone", "tablet", "laptop", "watch", "earbuds"];

export default function AdminDeviceModelsPage() {
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [rows, setRows] = useState<AdminModel[] | null>(null);
  const [total, setTotal] = useState(0);
  const [form, setForm] = useState({ type: "phone", brand: "", model: "", variant: "", year: "", aliases: "" });
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    void fetchAdminModelsApi({ q: q || undefined, type: type || undefined }).then((r) => {
      setError(!r.ok);
      if (r.ok) {
        setRows(r.data.items);
        setTotal(r.data.total);
      } else setRows([]);
    });
  }, [q, type]);
  useEffect(() => {
    const t = window.setTimeout(load, 250);
    return () => window.clearTimeout(t);
  }, [load]);

  const add = async () => {
    const r = await createAdminModelApi({
      type: form.type,
      brand: form.brand,
      model: form.model,
      variant: form.variant || undefined,
      releaseYear: form.year ? Number(form.year) : undefined,
      aliases: form.aliases.split(",").map((a) => a.trim()).filter(Boolean),
    });
    toast(r.ok ? "Model added" : r.error.code === "DUPLICATE" ? "That model already exists" : "We couldn't add that model");
    if (r.ok) {
      setForm({ ...form, model: "", variant: "", year: "", aliases: "" });
      load();
    }
  };

  return (
    <div className="space-y-5" data-testid="admin-device-models">
      <header>
        <h1 className="text-2xl font-black text-gray-900">Device models</h1>
        <p className="text-xs text-gray-500">The phones, laptops and other devices customers can pick for fit checks.</p>
      </header>

      <div className="flex flex-wrap gap-2">
        <input aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search brand, model, alias" className="h-11 w-64 rounded-xl border border-gray-300 px-3" />
        <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} className="h-11 rounded-xl border border-gray-300 px-2">
          <option value="">All types</option>
          {TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>
      {error && <p className="text-sm text-amber-900">We couldn't load the list. Please refresh.</p>}
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="text-xs text-gray-500">
            <th className="py-2">Code</th>
            <th>Type</th>
            <th>Brand</th>
            <th>Model</th>
            <th>Year</th>
            <th>Aliases</th>
            <th>Active</th>
          </tr>
        </thead>
        <tbody>
          {rows === null && (
            <tr>
              <td colSpan={7}>
                <div className="h-10 animate-pulse rounded bg-gray-100" />
              </td>
            </tr>
          )}
          {rows?.map((m) => (
            <tr key={m.id} className="border-t border-gray-100">
              <td className="py-2 text-xs text-gray-500">{m.id}</td>
              <td>{m.type}</td>
              <td>{m.brand}</td>
              <td className="font-semibold">{m.label}</td>
              <td>{m.releaseYear ?? "—"}</td>
              <td className="text-xs text-gray-600">{m.aliases.join(", ")}</td>
              <td>
                <input
                  type="checkbox"
                  aria-label={`${m.label} active`}
                  className="h-5 w-5"
                  checked={m.active}
                  onChange={async (e) => {
                    const r = await patchAdminModelApi(m.id, { active: e.target.checked });
                    toast(r.ok ? "Saved" : "We couldn't save that");
                    load();
                  }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-gray-500">{total} models</p>

      <section className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4">
        <h2 className="text-sm font-extrabold">Add a model</h2>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Type for new model" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="h-11 rounded-xl border border-gray-300 px-2">
            {TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          {(["brand", "model", "variant", "year", "aliases"] as const).map((k) => (
            <input
              key={k}
              aria-label={k}
              placeholder={k === "aliases" ? "aliases, comma separated" : k}
              value={form[k]}
              onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              className="h-11 w-40 rounded-xl border border-gray-300 px-3"
            />
          ))}
          <button type="button" disabled={!form.brand || !form.model} className="min-h-[44px] rounded-xl bg-[#085A2E] px-5 text-sm font-bold text-white disabled:opacity-50" onClick={() => void add()}>
            Add
          </button>
        </div>
      </section>

      <section className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4">
        <h2 className="text-sm font-extrabold">Import CSV</h2>
        <p className="text-xs text-gray-500">Columns: type, brand, model, variant, release_year, aliases</p>
        <textarea aria-label="CSV" value={csv} onChange={(e) => setCsv(e.target.value)} rows={5} className="w-full rounded-xl border border-gray-300 p-2 font-mono text-xs" />
        <button
          type="button"
          className="min-h-[44px] rounded-xl border border-gray-300 px-4 text-sm font-bold"
          onClick={async () => {
            const r = await importModelsApi(csv);
            if (r.ok) {
              setResult(r.data);
              load();
            } else toast("We couldn't read that CSV");
          }}
        >
          Import
        </button>
        {result && (
          <p className="text-xs" aria-live="polite">
            {result.created} created · {result.updated} updated · {result.errors.length} problems
            {result.errors.slice(0, 5).map((e) => (
              <span key={e.row} className="block text-red-700">
                Row {e.row}: {e.error}
              </span>
            ))}
          </p>
        )}
      </section>
    </div>
  );
}
