import { useEffect, useState } from "react";
import { Sparkles, Eye } from "lucide-react";
import {
  adminBulkToggleTryOnApi,
  adminListIncompleteTryOnApi,
  type IncompleteTryOnSku,
} from "@/lib/api/beautyTryon";
import { VirtualMirrorModal } from "@/features/tryon/VirtualMirrorModal";
import { toast } from "@/components/ui/primitives";

export default function AdminBeautyTryOnPage() {
  const [items, setItems] = useState<IncompleteTryOnSku[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [previewSku, setPreviewSku] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    const res = await adminListIncompleteTryOnApi();
    if (res.ok) setItems(res.data.items);
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleBulk = async (enabled: boolean) => {
    if (selected.length === 0) return;
    const res = await adminBulkToggleTryOnApi(selected, enabled);
    if (res.ok) {
      toast(`Updated ${res.data.updated} SKUs`);
      setSelected([]);
      void load();
    }
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-[#9C2F55]" /> Virtual Try-On Setup
          </h1>
          <p className="text-xs text-muted">
            Beauty SKUs missing try-on area, shade hex, finish, or coverage % — and bulk enable/disable.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={() => void handleBulk(true)}
            className="min-h-[40px] rounded-xl bg-primary px-4 text-xs font-bold text-white disabled:opacity-40"
          >
            Enable selected ({selected.length})
          </button>
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={() => void handleBulk(false)}
            className="min-h-[40px] rounded-xl border border-line bg-white px-4 text-xs font-bold text-ink disabled:opacity-40"
          >
            Disable selected
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-40 rounded-2xl bg-bg animate-pulse" />
      ) : (
        <div className="rounded-2xl border border-line bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-bg/50 text-muted">
              <tr>
                <th className="p-3">Select</th>
                <th className="p-3">Product / SKU</th>
                <th className="p-3">Shade</th>
                <th className="p-3">Area</th>
                <th className="p-3">Missing fields</th>
                <th className="p-3">Status</th>
                <th className="p-3">Preview</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((row) => {
                const checked = selected.includes(row.skuCode);
                return (
                  <tr key={row.skuCode}>
                    <td className="p-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelected((prev) =>
                            e.target.checked
                              ? [...prev, row.skuCode]
                              : prev.filter((x) => x !== row.skuCode)
                          )
                        }
                      />
                    </td>
                    <td className="p-3">
                      <p className="font-bold text-ink">{row.productName}</p>
                      <p className="text-[11px] text-muted">{row.skuCode}</p>
                    </td>
                    <td className="p-3">{row.shadeName}</td>
                    <td className="p-3">{row.tryOnArea ?? "—"}</td>
                    <td className="p-3">
                      {row.missingFields.length === 0 ? (
                        <span className="text-emerald-700 font-bold">Complete</span>
                      ) : (
                        <span className="text-amber-700 font-semibold">
                          {row.missingFields.join(", ")}
                        </span>
                      )}
                    </td>
                    <td className="p-3">
                      {row.tryOnEnabled ? "Enabled" : "Disabled"}
                    </td>
                    <td className="p-3">
                      {row.missingFields.length === 0 && (
                        <button
                          type="button"
                          onClick={() => setPreviewSku(row.skuCode)}
                          className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 font-bold hover:bg-bg"
                        >
                          <Eye className="h-3.5 w-3.5" /> Preview
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {previewSku && (
        <VirtualMirrorModal
          open
          initialSkuCode={previewSku}
          onClose={() => setPreviewSku(null)}
        />
      )}
    </main>
  );
}
