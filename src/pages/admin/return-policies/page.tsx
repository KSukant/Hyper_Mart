import { useCallback, useEffect, useState } from "react";
import { toast } from "@/components/ui/primitives";
import {
  createPolicyVersionApi,
  fetchPoliciesApi,
  fetchPolicyVersionsApi,
  summaryPreview,
  type PolicyRow,
  type PolicyRules,
  type PolicyVersion,
} from "@/lib/api/returnsV2";

const REQUIREMENTS = [
  { key: "tags_attached", label: "Tags attached" },
  { key: "unworn", label: "Unworn" },
  { key: "sealed", label: "Sealed" },
  { key: "box", label: "Original box" },
  { key: "all_accessories", label: "All accessories" },
  { key: "serial_match", label: "Serial matches" },
  { key: "invoice", label: "Invoice" },
];

function Editor({ row, onSaved }: { row: PolicyRow; onSaved: () => void }) {
  const base = row.currentVersion?.rules;
  const [rules, setRules] = useState<PolicyRules>(
    base ?? { type: "returnable", windowDays: 7, openedRule: "any", requirements: [], exchangeAllowed: false }
  );
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const r = await createPolicyVersionApi(row.id, rules);
    setBusy(false);
    toast(r.ok ? "New version saved. Existing orders keep their old rules." : "We couldn't save this version.");
    if (r.ok) onSaved();
  };
  return (
    <div className="space-y-3 rounded-2xl bg-gray-50 p-4 text-sm">
      <p className="text-xs font-bold text-gray-700">New version (existing orders are not affected)</p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="space-y-1">
          <span className="block text-xs font-semibold">Type</span>
          <select
            value={rules.type}
            onChange={(e) => setRules({ ...rules, type: e.target.value as PolicyRules["type"] })}
            className="h-11 rounded-xl border border-gray-300 px-2"
          >
            <option value="returnable">Returnable</option>
            <option value="exchange_only">Exchange only</option>
            <option value="not_returnable">Not returnable</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-semibold">{rules.type === "not_returnable" ? "Defect report window (hours)" : "Return window (days)"}</span>
          <input
            type="number"
            min={0}
            value={rules.type === "not_returnable" ? (rules.defectWindowHours ?? 48) : rules.windowDays}
            onChange={(e) =>
              setRules(
                rules.type === "not_returnable"
                  ? { ...rules, defectWindowHours: Number(e.target.value) }
                  : { ...rules, windowDays: Number(e.target.value) }
              )
            }
            className="h-11 w-24 rounded-xl border border-gray-300 px-2"
          />
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-semibold">Opened items</span>
          <select
            value={rules.openedRule}
            onChange={(e) => setRules({ ...rules, openedRule: e.target.value as PolicyRules["openedRule"] })}
            className="h-11 rounded-xl border border-gray-300 px-2"
          >
            <option value="any">Any condition</option>
            <option value="sealed_only">Sealed only</option>
            <option value="defective_only">Defective only</option>
          </select>
        </label>
      </div>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="mb-1 text-xs font-semibold">Requirements</legend>
        {REQUIREMENTS.map((q) => (
          <label key={q.key} className="flex min-h-[44px] items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={rules.requirements.includes(q.key)}
              onChange={(e) =>
                setRules({
                  ...rules,
                  requirements: e.target.checked ? [...rules.requirements, q.key] : rules.requirements.filter((x) => x !== q.key),
                })
              }
            />
            {q.label}
          </label>
        ))}
        <label className="flex min-h-[44px] items-center gap-2 text-xs font-semibold">
          <input type="checkbox" checked={rules.exchangeAllowed} onChange={(e) => setRules({ ...rules, exchangeAllowed: e.target.checked })} />
          Size exchange allowed
        </label>
      </fieldset>
      <p className="rounded-xl bg-white p-3 text-xs text-gray-800" aria-live="polite">
        Customers will see: <strong>{summaryPreview(rules)}</strong>
      </p>
      <button type="button" disabled={busy} className="min-h-[44px] rounded-xl bg-[#085A2E] px-5 text-sm font-bold text-white" onClick={() => void save()}>
        Save as new version
      </button>
    </div>
  );
}

function PolicyCard({ row, onSaved }: { row: PolicyRow; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<PolicyVersion[] | null>(null);
  useEffect(() => {
    if (open) void fetchPolicyVersionsApi(row.id).then((r) => setVersions(r.ok ? r.data : []));
  }, [open, row.id, row.currentVersion?.version]);
  return (
    <li className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
      <button type="button" onClick={() => setOpen(!open)} className="flex min-h-[44px] w-full items-center justify-between text-left" aria-expanded={open}>
        <span>
          <span className="block text-sm font-extrabold text-gray-900">{row.label}</span>
          <span className="block text-xs text-gray-600">
            v{row.currentVersion?.version ?? 1} · {row.currentVersion?.summaryText}
          </span>
        </span>
        <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <>
          <ul className="space-y-1 text-xs text-gray-700" aria-label="Version history">
            {versions?.map((v) => (
              <li key={v.id}>
                v{v.version} · {new Date(v.effectiveFrom).toLocaleDateString("en-IN")} · {v.summaryText}
              </li>
            ))}
          </ul>
          <Editor row={row} onSaved={onSaved} />
        </>
      )}
    </li>
  );
}

export default function AdminReturnPoliciesPage() {
  const [rows, setRows] = useState<PolicyRow[] | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(() => {
    void fetchPoliciesApi().then((r) => {
      setError(!r.ok);
      setRows(r.ok ? r.data : []);
    });
  }, []);
  useEffect(load, [load]);
  return (
    <div className="space-y-4" data-testid="admin-return-policies">
      <header>
        <h1 className="text-2xl font-black text-gray-900">Return policies</h1>
        <p className="text-xs text-gray-500">Each change creates a new version. Orders already placed keep the rules they were bought under.</p>
      </header>
      {error && <p className="text-sm text-amber-900">We couldn't load the policies. Please refresh.</p>}
      <ul className="space-y-3">
        {rows === null && <li className="h-20 animate-pulse rounded-2xl bg-gray-100" />}
        {rows?.map((r) => <PolicyCard key={r.id} row={r} onSaved={load} />)}
      </ul>
    </div>
  );
}
