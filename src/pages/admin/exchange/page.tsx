import { useEffect, useState } from "react";
import { Repeat, Plus, Check } from "lucide-react";
import {
  adminListExchangeLogApi,
  adminUpsertRateCardApi,
  fetchExchangeRateCardsApi,
  type AdminExchangeLogItem,
  type ExchangeDeductionItem,
  type ExchangeRateCardItem,
} from "@/lib/api/exchange";
import { formatINR } from "@/lib/format";
import { toast } from "@/components/ui/primitives";

export default function AdminExchangePage() {
  const [rateCards, setRateCards] = useState<ExchangeRateCardItem[]>([]);
  const [deductions, setDeductions] = useState<ExchangeDeductionItem[]>([]);
  const [log, setLog] = useState<AdminExchangeLogItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [brand, setBrand] = useState("Apple");
  const [model, setModel] = useState("");
  const [storage, setStorage] = useState("128GB");
  const [baseRupees, setBaseRupees] = useState("15000");
  const [minRupees, setMinRupees] = useState("2000");
  const [saving, setSaving] = useState(false);

  async function load() {
    setLoading(true);
    const [rcRes, logRes] = await Promise.all([
      fetchExchangeRateCardsApi(),
      adminListExchangeLogApi(),
    ]);
    if (rcRes.ok) {
      setRateCards(rcRes.data.rateCards);
      setDeductions(rcRes.data.deductions);
    }
    if (logRes.ok) {
      setLog(logRes.data.items);
    }
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleSaveRateCard(e: React.FormEvent) {
    e.preventDefault();
    if (!brand.trim() || !model.trim()) return;
    setSaving(true);
    const r = await adminUpsertRateCardApi({
      brand: brand.trim(),
      model: model.trim(),
      storage: storage.trim() || "128GB",
      baseValuePaise: Math.max(0, Number(baseRupees) || 0) * 100,
      minValuePaise: Math.max(0, Number(minRupees) || 0) * 100,
      active: true,
    });
    setSaving(false);
    if (!r.ok) {
      toast(r.error.message);
      return;
    }
    toast("Exchange rate card saved");
    setModel("");
    void load();
  }

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-xl font-extrabold text-ink flex items-center gap-2">
          <Repeat className="h-5 w-5 text-[#085A2E]" />
          <span>Phone Exchange Rate Cards &amp; Log</span>
        </h1>
        <p className="text-xs text-muted mt-1">
          Manage trade-in valuations (7-day quote validity), condition deductions, and doorstep exchange quotes.
        </p>
      </div>

      {/* Add / Update Rate Card */}
      <form
        onSubmit={handleSaveRateCard}
        className="rounded-2xl border border-line bg-white p-4 grid gap-3 sm:grid-cols-6 items-end"
      >
        <label className="text-xs font-semibold text-ink">
          Brand
          <input
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-line px-2.5 text-xs"
            required
          />
        </label>
        <label className="text-xs font-semibold text-ink sm:col-span-2">
          Model
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="e.g. iPhone 13"
            className="mt-1 h-9 w-full rounded-lg border border-line px-2.5 text-xs"
            required
          />
        </label>
        <label className="text-xs font-semibold text-ink">
          Storage
          <input
            value={storage}
            onChange={(e) => setStorage(e.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-line px-2.5 text-xs"
          />
        </label>
        <label className="text-xs font-semibold text-ink">
          Base ₹
          <input
            type="number"
            value={baseRupees}
            onChange={(e) => setBaseRupees(e.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-line px-2.5 text-xs"
          />
        </label>
        <div className="flex gap-2">
          <label className="text-xs font-semibold text-ink flex-1">
            Min ₹
            <input
              type="number"
              value={minRupees}
              onChange={(e) => setMinRupees(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-line px-2.5 text-xs"
            />
          </label>
          <button
            type="submit"
            disabled={saving}
            className="h-9 self-end rounded-lg bg-[#085A2E] px-3 text-xs font-bold text-white flex items-center gap-1"
          >
            <Plus className="h-3.5 w-3.5" /> Save
          </button>
        </div>
      </form>

      {/* Rate cards & deductions */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-line bg-white p-4 space-y-3">
          <h2 className="text-sm font-bold text-ink">Rate Cards ({rateCards.length})</h2>
          {loading ? (
            <p className="text-xs text-muted">Loading…</p>
          ) : (
            <div className="max-h-72 overflow-y-auto divide-y divide-stone-100 text-xs">
              {rateCards.map((c) => (
                <div key={c.id} className="flex items-center justify-between py-2">
                  <span className="font-semibold text-ink">
                    {c.brand} {c.model} ({c.storage})
                  </span>
                  <span className="tabular font-bold text-[#085A2E]">
                    {formatINR(Math.round(c.minValuePaise / 100))} –{" "}
                    {formatINR(Math.round(c.baseValuePaise / 100))}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-line bg-white p-4 space-y-3">
          <h2 className="text-sm font-bold text-ink">Condition Deductions ({deductions.length})</h2>
          <div className="max-h-72 overflow-y-auto divide-y divide-stone-100 text-xs">
            {deductions.map((d) => (
              <div key={d.code} className="flex items-center justify-between py-2">
                <div>
                  <span className="font-semibold text-ink">{d.label}</span>
                  <span className="ml-2 text-[10px] font-mono text-muted">
                    {d.questionKey}={d.optionKey}
                  </span>
                </div>
                <span className="font-bold text-rose-700">
                  {d.rejectTradeIn
                    ? "Reject trade-in"
                    : `${d.deductionPct}% + ${formatINR(Math.round(d.deductionPaise / 100))}`}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Exchange Quote Log */}
      <div className="rounded-2xl border border-line bg-white p-4 space-y-3">
        <h2 className="text-sm font-bold text-ink">Recent Exchange Quotes ({log.length})</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="py-2 pr-3">Quote</th>
                <th className="py-2 pr-3">Device</th>
                <th className="py-2 pr-3">Quoted</th>
                <th className="py-2 pr-3">Revised</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2">Expires</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {log.map((item) => (
                <tr key={item.quoteCode}>
                  <td className="py-2 pr-3 font-mono font-bold">{item.quoteCode}</td>
                  <td className="py-2 pr-3">
                    {item.brand} {item.model} ({item.storage})
                  </td>
                  <td className="py-2 pr-3 tabular">
                    {formatINR(Math.round(item.quotedPaise / 100))}
                  </td>
                  <td className="py-2 pr-3 tabular">
                    {item.revisedPaise != null
                      ? formatINR(Math.round(item.revisedPaise / 100))
                      : "—"}
                  </td>
                  <td className="py-2 pr-3">
                    <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-bold uppercase">
                      <Check className="h-3 w-3 text-[#085A2E]" />
                      {item.status.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td className="py-2 text-muted">{item.expiresAt.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
