import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import {
  listUseCaseRulesApi,
  updateUseCaseRuleApi,
  type UseCaseRuleItem,
} from "@/lib/api/batch4";
import { toast } from "@/components/ui/primitives";

export default function AdminUseCaseRulesPage() {
  const [rules, setRules] = useState<UseCaseRuleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    void listUseCaseRulesApi().then((res) => {
      setLoading(false);
      if (res.ok) setRules(res.data.items);
    });
  }, []);

  const updateField = <K extends keyof UseCaseRuleItem>(
    useCase: string,
    key: K,
    value: UseCaseRuleItem[K]
  ) => {
    setRules((prev) => prev.map((r) => (r.useCase === useCase ? { ...r, [key]: value } : r)));
  };

  const handleSave = async (r: UseCaseRuleItem) => {
    setSaving(r.useCase);
    const res = await updateUseCaseRuleApi(r.useCase, {
      label: r.label,
      minRamGb: r.minRamGb,
      minBatteryHours: r.minBatteryHours,
      requiresDedicatedGpu: r.requiresDedicatedGpu,
      minRefreshHz: r.minRefreshHz,
      notes: r.notes,
    });
    setSaving(null);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`Saved ${res.data.label} rule.`);
  };

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-extrabold text-neutral-900">Electronics Use-Case Rules</h1>
        <p className="text-sm text-neutral-600">
          Thresholds powering &ldquo;Made for your day&rdquo; device fit badges for customers.
        </p>
      </div>

      {loading ? (
        <p className="text-sm text-neutral-500">Loading rules...</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {rules.map((r) => (
            <div
              key={r.useCase}
              className="rounded-2xl border border-neutral-200 bg-white p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-mono uppercase text-neutral-500">
                    {r.useCase}
                  </span>
                  <input
                    value={r.label}
                    onChange={(e) => updateField(r.useCase, "label", e.target.value)}
                    className="block w-full font-bold text-neutral-900 border-b border-transparent focus:border-emerald-700 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={saving === r.useCase}
                  onClick={() => void handleSave(r)}
                  className="inline-flex items-center gap-1 rounded-xl bg-emerald-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving === r.useCase ? "Saving..." : "Save"}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs">
                <label className="space-y-1">
                  <span className="text-neutral-600 font-semibold">Min RAM (GB)</span>
                  <input
                    type="number"
                    value={r.minRamGb ?? ""}
                    onChange={(e) =>
                      updateField(
                        r.useCase,
                        "minRamGb",
                        e.target.value ? Number(e.target.value) : null
                      )
                    }
                    className="w-full rounded-lg border border-neutral-300 px-2 py-1"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-neutral-600 font-semibold">Min Battery (h)</span>
                  <input
                    type="number"
                    value={r.minBatteryHours ?? ""}
                    onChange={(e) =>
                      updateField(
                        r.useCase,
                        "minBatteryHours",
                        e.target.value ? Number(e.target.value) : null
                      )
                    }
                    className="w-full rounded-lg border border-neutral-300 px-2 py-1"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-neutral-600 font-semibold">Min Hz</span>
                  <input
                    type="number"
                    value={r.minRefreshHz ?? ""}
                    onChange={(e) =>
                      updateField(
                        r.useCase,
                        "minRefreshHz",
                        e.target.value ? Number(e.target.value) : null
                      )
                    }
                    className="w-full rounded-lg border border-neutral-300 px-2 py-1"
                  />
                </label>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-700">
                <input
                  type="checkbox"
                  checked={r.requiresDedicatedGpu}
                  onChange={(e) =>
                    updateField(r.useCase, "requiresDedicatedGpu", e.target.checked)
                  }
                  className="rounded border-neutral-300 text-emerald-700"
                />
                Requires dedicated GPU
              </label>

              <input
                value={r.notes}
                onChange={(e) => updateField(r.useCase, "notes", e.target.value)}
                placeholder="Notes..."
                className="w-full rounded-lg border border-neutral-200 px-2.5 py-1.5 text-xs"
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
