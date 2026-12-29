import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Clock,
  FileText,
  Percent,
  RefreshCw,
  Send,
  Save,
  XCircle,
} from "lucide-react";
import {
  staffCancelQuoteApi,
  staffListQuotesApi,
  staffPriceQuoteApi,
  staffSendQuoteApi,
  type B2bQuoteDto,
} from "@/lib/api/b2b";
import { btn, Pill, toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

const FILTERS = [
  { key: "requested", label: "Needs pricing" },
  { key: "priced", label: "Drafts" },
  { key: "sent", label: "Sent" },
  { key: "accepted", label: "Accepted" },
  { key: "", label: "All" },
];

function fmtRs(paise: number): string {
  const rs = paise / 100;
  return `₹${rs.toLocaleString("en-IN", { maximumFractionDigits: paise % 100 === 0 ? 0 : 2 })}`;
}

function ageHours(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000));
}

export default function B2bQuoteDeskPage() {
  const [filter, setFilter] = useState("requested");
  const [quotes, setQuotes] = useState<B2bQuoteDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCode, setSelectedCode] = useState<string | null>(null);

  // Editable pricing state for the selected quote
  const [unitPricesRs, setUnitPricesRs] = useState<Record<string, string>>({});
  const [deliveryFeeRs, setDeliveryFeeRs] = useState("0");
  const [staffNote, setStaffNote] = useState("");
  const [bulkPct, setBulkPct] = useState("10");
  const [busy, setBusy] = useState(false);

  const selected = quotes.find((q) => q.quoteCode === selectedCode) ?? null;

  const initEditor = useCallback((q: B2bQuoteDto | null) => {
    if (!q) return;
    const map: Record<string, string> = {};
    const pricedMap = new Map((q.pricedLines ?? []).map((pl) => [pl.skuId, pl.unitPricePaise]));
    q.requestedLines.forEach((rl) => {
      const p = pricedMap.get(rl.skuId) ?? rl.normalUnitPricePaise;
      map[rl.skuId] = (p / 100).toFixed(p % 100 === 0 ? 0 : 2);
    });
    setUnitPricesRs(map);
    setDeliveryFeeRs(((q.deliveryFeePaise || 0) / 100).toFixed(0));
    setStaffNote(q.staffNote || "");
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await staffListQuotesApi(filter || undefined);
    setLoading(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    setQuotes(res.data.items);
    const target =
      res.data.items.find((q) => q.quoteCode === selectedCode) ?? res.data.items[0] ?? null;
    setSelectedCode(target?.quoteCode ?? null);
    initEditor(target);
  }, [filter, selectedCode, initEditor]);

  useEffect(() => {
    load();
  }, [filter]);

  function selectQuote(q: B2bQuoteDto) {
    setSelectedCode(q.quoteCode);
    initEditor(q);
  }

  function applyBulkDiscount() {
    if (!selected) return;
    const pct = Math.min(90, Math.max(0, parseFloat(bulkPct) || 0));
    const next: Record<string, string> = {};
    selected.requestedLines.forEach((rl) => {
      const discountedPaise = Math.round(rl.normalUnitPricePaise * (1 - pct / 100));
      next[rl.skuId] = (discountedPaise / 100).toFixed(discountedPaise % 100 === 0 ? 0 : 2);
    });
    setUnitPricesRs(next);
  }

  function buildPayload() {
    if (!selected) return null;
    const pricedLines = selected.requestedLines.map((rl) => {
      const val = parseFloat(unitPricesRs[rl.skuId] || "0");
      const unitPricePaise = Math.max(0, Math.round(val * 100));
      return {
        skuId: rl.skuId,
        qty: rl.qty,
        unitPricePaise,
        normalUnitPricePaise: rl.normalUnitPricePaise,
      };
    });
    const over25 = pricedLines.some(
      (pl) =>
        pl.normalUnitPricePaise > 0 &&
        (pl.normalUnitPricePaise - pl.unitPricePaise) / pl.normalUnitPricePaise > 0.25
    );
    if (over25 && staffNote.trim().length < 3) {
      toast("Discounts over 25% require a reason in Staff Note.");
      return null;
    }
    const overList = pricedLines.some(
      (pl) => pl.normalUnitPricePaise > 0 && pl.unitPricePaise > pl.normalUnitPricePaise
    );
    if (overList) {
      toast("Quoted unit price cannot exceed list price.");
      return null;
    }
    return {
      pricedLines: pricedLines.map(({ skuId, qty, unitPricePaise }) => ({
        skuId,
        qty,
        unitPricePaise,
      })),
      deliveryFeePaise: Math.max(0, Math.round((parseFloat(deliveryFeeRs) || 0) * 100)),
      staffNote: staffNote.trim() || null,
    };
  }

  async function handleSave(sendAfter: boolean) {
    if (!selected) return;
    const payload = buildPayload();
    if (!payload) return;
    setBusy(true);
    const saveRes = await staffPriceQuoteApi(selected.quoteCode, payload);
    if (!saveRes.ok) {
      setBusy(false);
      toast(saveRes.error.message);
      return;
    }
    if (sendAfter) {
      const sendRes = await staffSendQuoteApi(selected.quoteCode);
      setBusy(false);
      if (!sendRes.ok) {
        toast(sendRes.error.message);
        return;
      }
      toast(`Quote ${selected.quoteCode} sent (valid 48h)!`);
    } else {
      setBusy(false);
      toast(`Draft saved for ${selected.quoteCode}`);
    }
    await load();
  }

  async function handleCancel() {
    if (!selected) return;
    const reason = window.prompt("Reason for cancelling this quote:");
    if (!reason || reason.trim().length < 3) return;
    setBusy(true);
    const res = await staffCancelQuoteApi(selected.quoteCode, reason.trim());
    setBusy(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`Quote ${selected.quoteCode} cancelled`);
    await load();
  }

  const totals = selected
    ? selected.requestedLines.reduce(
        (acc, rl) => {
          const unitP = Math.max(0, Math.round((parseFloat(unitPricesRs[rl.skuId] || "0") || 0) * 100));
          acc.list += rl.normalUnitPricePaise * rl.qty;
          acc.quoted += unitP * rl.qty;
          return acc;
        },
        { list: 0, quoted: 0 }
      )
    : { list: 0, quoted: 0 };
  const delP = Math.max(0, Math.round((parseFloat(deliveryFeeRs) || 0) * 100));
  const grandTotal = totals.quoted + delP;
  const totalSaving = Math.max(0, totals.list - totals.quoted);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#111915] flex items-center gap-2">
            <FileText className="w-6 h-6 text-[#073922]" />
            B2B Quote Desk
          </h1>
          <p className="text-sm text-[#54625a] mt-0.5">
            Price bulk requests and send locked 48-hour quotes to verified businesses.
          </p>
        </div>
        <button type="button" onClick={load} className={btn("secondary", "sm")}>
          <RefreshCw className="w-4 h-4 mr-1.5" /> Refresh
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={cn(
              "px-3.5 py-2 rounded-xl text-xs font-bold min-h-[40px]",
              filter === f.key
                ? "bg-[#073922] text-white"
                : "bg-white border border-black/10 text-[#111915] hover:bg-[#f6f6f2]"
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Split Screen */}
      <div className="grid lg:grid-cols-12 gap-5">
        {/* Left Queue */}
        <div className="lg:col-span-4 space-y-2.5">
          {loading ? (
            <div className="rounded-2xl bg-white border border-black/10 p-5 animate-pulse h-48" />
          ) : quotes.length === 0 ? (
            <div className="rounded-2xl bg-white border border-black/10 p-8 text-center text-sm text-[#54625a]">
              No quotes in this view.
            </div>
          ) : (
            quotes.map((q) => {
              const hrs = ageHours(q.createdAt);
              const slaWarn = q.status === "requested" && hrs >= 4;
              return (
                <button
                  key={q.quoteCode}
                  type="button"
                  onClick={() => selectQuote(q)}
                  className={cn(
                    "w-full text-left rounded-2xl border p-4 transition-colors",
                    selectedCode === q.quoteCode
                      ? "bg-[#eef7ed] border-[#073922]"
                      : "bg-white border-black/10 hover:border-black/25"
                  )}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-mono font-bold text-sm text-[#111915]">
                      {q.quoteCode}
                    </span>
                    <Pill
                      tone={
                        q.status === "sent" || q.status === "accepted"
                          ? "green"
                          : q.status === "requested" || q.status === "priced"
                            ? "lime"
                            : "red"
                      }
                    >
                      {q.status.toUpperCase()}
                    </Pill>
                  </div>
                  <div className="text-sm font-semibold text-[#111915] truncate">
                    {q.businessName || "Business Account"}
                  </div>
                  <div className="text-xs font-mono text-[#54625a]">{q.gstinMasked}</div>
                  <div className="mt-2 flex items-center justify-between text-xs text-[#54625a]">
                    <span>{q.requestedLines.length} SKU(s)</span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 font-medium",
                        slaWarn ? "text-amber-700 font-bold" : ""
                      )}
                    >
                      <Clock className="w-3 h-3" /> {hrs}h ago
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right Pricing Grid */}
        <div className="lg:col-span-8">
          {!selected ? (
            <div className="rounded-2xl bg-white border border-black/10 p-10 text-center text-sm text-[#54625a]">
              Select a quote from the queue to price it.
            </div>
          ) : (
            <div className="rounded-2xl bg-white border border-black/10 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/10 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-extrabold text-lg text-[#111915]">
                      {selected.quoteCode}
                    </span>
                    <Pill tone="grey">{selected.status.toUpperCase()}</Pill>
                  </div>
                  <div className="text-sm font-semibold text-[#111915] mt-0.5">
                    {selected.businessName}{" "}
                    <span className="font-mono text-xs text-[#54625a]">
                      ({selected.gstinMasked})
                    </span>
                  </div>
                  {selected.customerNote && (
                    <div className="mt-2 text-xs bg-[#f6f6f2] rounded-xl px-3 py-2 text-[#111915]">
                      <span className="font-bold">Customer note:</span> {selected.customerNote}
                    </div>
                  )}
                </div>

                {/* Bulk % discount */}
                {["requested", "priced"].includes(selected.status) && (
                  <div className="flex items-center gap-2 bg-[#f6f6f2] px-3 py-2 rounded-xl">
                    <Percent className="w-4 h-4 text-[#073922]" />
                    <input
                      type="number"
                      min={0}
                      max={90}
                      value={bulkPct}
                      onChange={(e) => setBulkPct(e.target.value)}
                      className="w-16 rounded-lg border border-black/15 bg-white px-2 py-1 text-xs font-mono text-right"
                      aria-label="Bulk discount percentage"
                    />
                    <span className="text-xs text-[#54625a]">% off all</span>
                    <button
                      type="button"
                      onClick={applyBulkDiscount}
                      className={btn("secondary", "sm")}
                    >
                      Apply
                    </button>
                  </div>
                )}
              </div>

              {/* Pricing table */}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-[#54625a] border-b border-black/10">
                      <th className="py-2 pr-3">Product</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-right">List ₹</th>
                      <th className="py-2 px-2 text-right">Quote ₹ / unit</th>
                      <th className="py-2 pl-2 text-right">Discount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5">
                    {selected.requestedLines.map((rl) => {
                      const val = parseFloat(unitPricesRs[rl.skuId] || "0") || 0;
                      const unitPaise = Math.round(val * 100);
                      const pctOff =
                        rl.normalUnitPricePaise > 0
                          ? Math.round(
                              ((rl.normalUnitPricePaise - unitPaise) / rl.normalUnitPricePaise) * 100
                            )
                          : 0;
                      const deep = pctOff > 25;
                      return (
                        <tr key={rl.skuId}>
                          <td className="py-2.5 pr-3">
                            <div className="font-semibold text-[#111915]">{rl.name}</div>
                            <div className="text-xs font-mono text-[#54625a]">{rl.skuCode}</div>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono">{rl.qty}</td>
                          <td className="py-2.5 px-2 text-right font-mono text-[#54625a]">
                            {fmtRs(rl.normalUnitPricePaise)}
                          </td>
                          <td className="py-2.5 px-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              min={0}
                              disabled={!["requested", "priced"].includes(selected.status)}
                              value={unitPricesRs[rl.skuId] ?? ""}
                              onChange={(e) =>
                                setUnitPricesRs((prev) => ({
                                  ...prev,
                                  [rl.skuId]: e.target.value,
                                }))
                              }
                              aria-label={`Quoted unit price for ${rl.name}`}
                              className="w-24 rounded-xl border border-black/15 px-2.5 py-1.5 text-right font-mono text-sm"
                            />
                          </td>
                          <td className="py-2.5 pl-2 text-right">
                            <span
                              className={cn(
                                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold",
                                deep
                                  ? "bg-amber-100 text-amber-900"
                                  : "bg-[#eaf7ef] text-[#073922]"
                              )}
                            >
                              {deep && <AlertTriangle className="w-3 h-3" />}
                              {pctOff}% off
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Delivery fee + Staff note + Summary */}
              <div className="grid sm:grid-cols-2 gap-4 pt-2">
                <div>
                  <label className="block text-xs font-bold text-[#111915] mb-1">
                    Delivery fee (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={!["requested", "priced"].includes(selected.status)}
                    value={deliveryFeeRs}
                    onChange={(e) => setDeliveryFeeRs(e.target.value)}
                    className="w-full rounded-xl border border-black/15 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#111915] mb-1">
                    Staff note (required if &gt;25% off)
                  </label>
                  <input
                    disabled={!["requested", "priced"].includes(selected.status)}
                    value={staffNote}
                    onChange={(e) => setStaffNote(e.target.value)}
                    placeholder="Reason for bulk discount or delivery note"
                    className="w-full rounded-xl border border-black/15 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="rounded-2xl bg-[#f6f6f2] p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <div className="text-xs text-[#54625a]">
                    List total {fmtRs(totals.list)} · Saving {fmtRs(totalSaving)}
                  </div>
                  <div className="text-xl font-extrabold text-[#073922] font-mono">
                    Quote Total: {fmtRs(grandTotal)}
                  </div>
                </div>

                {["requested", "priced"].includes(selected.status) && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleCancel}
                      className={btn("ghost", "sm")}
                    >
                      <XCircle className="w-4 h-4 mr-1" /> Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSave(false)}
                      className={btn("secondary", "md")}
                    >
                      <Save className="w-4 h-4 mr-1.5" /> Save draft
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSave(true)}
                      className={btn("primary", "md")}
                    >
                      <Send className="w-4 h-4 mr-1.5" /> Save &amp; Send quote
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
