import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  Building2,
  Clock,
  FileText,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  CheckCircle2,
  XCircle,
  ArrowRight,
} from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { btn, Field, inputCls, Pill, toast } from "@/components/ui/primitives";
import {
  acceptMyQuoteApi,
  declineMyQuoteApi,
  getMyBusinessAccountApi,
  getMyQuoteApi,
  listMyQuotesApi,
  reorderMyQuoteApi,
  requestQuoteApi,
  type B2bQuoteDto,
  type BusinessAccountDto,
} from "@/lib/api/b2b";
import { fetchProductsApi, type BackendProductSummary } from "@/lib/api/catalogue";
import { useAuth } from "@/store";
import { cn } from "@/lib/cn";

function fmtRs(paise: number | null | undefined): string {
  const p = paise ?? 0;
  const rs = p / 100;
  return `₹${rs.toLocaleString("en-IN", { maximumFractionDigits: p % 100 === 0 ? 0 : 2 })}`;
}

function fmtIst(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function statusTone(status: string): "green" | "lime" | "red" | "grey" {
  if (status === "approved" || status === "accepted") return "green";
  if (status === "requested" || status === "priced" || status === "pending") return "lime";
  if (status === "expired" || status === "cancelled" || status === "rejected") return "red";
  return "grey";
}

export default function BusinessHubPage() {
  const navigate = useNavigate();
  const customer = useAuth((s) => s.customer);

  const [loading, setLoading] = useState(true);
  const [account, setAccount] = useState<BusinessAccountDto | null>(null);
  const [quotes, setQuotes] = useState<B2bQuoteDto[]>([]);
  const [selected, setSelected] = useState<B2bQuoteDto | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // Quote builder state
  const [builderOpen, setBuilderOpen] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [searchResults, setSearchResults] = useState<BackendProductSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [draftLines, setDraftLines] = useState<
    Array<{ skuCode: string; name: string; qty: number; normalPaise: number }>
  >([]);
  const [preferredDate, setPreferredDate] = useState("");
  const [customerNote, setCustomerNote] = useState("");

  const loadHub = useCallback(async () => {
    setLoading(true);
    const [accRes, qRes] = await Promise.all([getMyBusinessAccountApi(), listMyQuotesApi()]);
    if (accRes.ok) setAccount(accRes.data.account);
    if (qRes.ok) {
      setQuotes(qRes.data.items);
      if (qRes.data.items.length > 0 && !selected) {
        const det = await getMyQuoteApi(qRes.data.items[0].quoteCode);
        if (det.ok) setSelected(det.data);
      }
    }
    setLoading(false);
  }, [selected]);

  useEffect(() => {
    if (!customer) {
      setLoading(false);
      return;
    }
    loadHub();
  }, [customer]);

  useEffect(() => {
    if (!builderOpen) return;
    const t = setTimeout(async () => {
      setSearching(true);
      const res = await fetchProductsApi({ q: searchQ.trim() || undefined, limit: 12 });
      setSearching(false);
      if (res.ok) setSearchResults(res.data.items);
    }, 220);
    return () => clearTimeout(t);
  }, [builderOpen, searchQ]);

  async function selectQuote(quoteCode: string) {
    const res = await getMyQuoteApi(quoteCode);
    if (res.ok) setSelected(res.data);
  }

  function addDraftProduct(p: BackendProductSummary) {
    setDraftLines((prev) => {
      const existing = prev.find((l) => l.skuCode === p.defaultSkuCode);
      if (existing) {
        return prev.map((l) =>
          l.skuCode === p.defaultSkuCode ? { ...l, qty: l.qty + 10 } : l
        );
      }
      return [
        ...prev,
        {
          skuCode: p.defaultSkuCode,
          name: p.name,
          qty: 10,
          normalPaise: p.priceInfo.finalPricePaise,
        },
      ];
    });
  }

  async function submitQuoteRequest(e: React.FormEvent) {
    e.preventDefault();
    if (draftLines.length === 0) {
      toast("Add at least one product to request a quote.");
      return;
    }
    setBusyAction(true);
    const res = await requestQuoteApi({
      lines: draftLines.map((l) => ({ skuCode: l.skuCode, qty: l.qty })),
      preferredDate: preferredDate || null,
      customerNote: customerNote.trim() || null,
    });
    setBusyAction(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`Quote ${res.data.quoteCode} requested!`);
    setBuilderOpen(false);
    setDraftLines([]);
    setCustomerNote("");
    await loadHub();
    const det = await getMyQuoteApi(res.data.quoteCode);
    if (det.ok) setSelected(det.data);
  }

  async function handleAccept(quoteCode: string) {
    setBusyAction(true);
    const res = await acceptMyQuoteApi(quoteCode);
    setBusyAction(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast("Quote accepted! Proceeding to checkout…");
    navigate(`/checkout/${encodeURIComponent(res.data.sessionCode)}`);
  }

  async function handleDecline(quoteCode: string) {
    setBusyAction(true);
    const res = await declineMyQuoteApi(quoteCode);
    setBusyAction(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast("Quote declined.");
    await loadHub();
    await selectQuote(quoteCode);
  }

  async function handleReorder(quoteCode: string) {
    setBusyAction(true);
    const res = await reorderMyQuoteApi(quoteCode);
    setBusyAction(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`New quote ${res.data.quoteCode} created!`);
    await loadHub();
    await selectQuote(res.data.quoteCode);
  }

  return (
    <>
      <title>Business Hub | HyperMart</title>
      <TaskPage
        crumbs={[
          { label: "Home", href: "/" },
          { label: "Account", href: "/account" },
          { label: "Business Hub" },
        ]}
      >
        <div className="mb-5">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#111915]">Business Hub</h1>
          <p className="text-sm text-[#54625a] mt-1">
            Manage your GSTIN account, request bulk quotes, and check out locked B2B pricing.
          </p>
        </div>
        {!customer ? (
          <div className="rounded-3xl bg-white border border-black/10 p-6 text-center">
            <p className="text-sm text-[#54625a] mb-4">Sign in to view your Business Hub.</p>
            <Link to="/account" className={btn("primary", "md")}>
              Sign in
            </Link>
          </div>
        ) : loading ? (
          <div className="space-y-4 animate-pulse">
            <div className="h-28 rounded-3xl bg-white border border-black/10" />
            <div className="h-64 rounded-3xl bg-white border border-black/10" />
          </div>
        ) : !account || account.status !== "approved" ? (
          <div className="rounded-3xl bg-white border border-black/10 p-6 sm:p-8 text-center">
            <Building2 className="w-10 h-10 text-[#073922] mx-auto mb-3" />
            <h2 className="text-lg font-extrabold text-[#111915]">
              {account
                ? `Business account is ${account.status}`
                : "No approved business account yet"}
            </h2>
            <p className="text-sm text-[#54625a] mt-1 mb-5">
              {account
                ? "Once approved by our team, you can request and accept bulk quotes here."
                : "Register your 15-character GSTIN to unlock quote-only bulk orders and GST invoices."}
            </p>
            <Link to="/bulk" className={btn("primary", "md")}>
              {account ? "View application" : "Apply on Business Orders"}
            </Link>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Approved Account Card */}
            <div className="rounded-3xl bg-[#073922] text-white p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-mono text-white/70">{account.accountCode}</span>
                  <Pill tone="green" className="bg-[#9ee86f] text-[#073922] font-bold">
                    APPROVED B2B
                  </Pill>
                </div>
                <h2 className="text-xl font-extrabold">{account.legalName}</h2>
                <p className="text-xs text-white/80 mt-0.5 font-mono">
                  GSTIN: {account.gstin} · {account.billingAddress?.city || "Coimbatore"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBuilderOpen((v) => !v)}
                className={cn(btn("secondary", "md"), "bg-[#9ee86f] text-[#073922] border-transparent hover:bg-[#8cd95d]")}
              >
                <Plus className="w-4 h-4 mr-1.5" />
                {builderOpen ? "Close quote builder" : "Request a quote"}
              </button>
            </div>

            {/* Quote Builder */}
            {builderOpen && (
              <form
                onSubmit={submitQuoteRequest}
                className="rounded-3xl bg-white border border-black/10 p-5 sm:p-6 space-y-5"
              >
                <div>
                  <h3 className="text-base font-extrabold text-[#111915]">New bulk quote request</h3>
                  <p className="text-xs text-[#54625a]">
                    Search products and set quantities. Our B2B desk will price and lock them for 48 hours.
                  </p>
                </div>

                <div className="grid lg:grid-cols-2 gap-5">
                  {/* Search products */}
                  <div className="space-y-3">
                    <div className="relative">
                      <Search className="w-4 h-4 text-[#54625a] absolute left-3 top-3" />
                      <input
                        value={searchQ}
                        onChange={(e) => setSearchQ(e.target.value)}
                        placeholder="Search rice, oil, electronics, apparel…"
                        className={cn(inputCls, "pl-9")}
                      />
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-black/5 border border-black/10 rounded-2xl">
                      {searching ? (
                        <div className="p-4 text-xs text-[#54625a]">Searching…</div>
                      ) : searchResults.length === 0 ? (
                        <div className="p-4 text-xs text-[#54625a]">No products found.</div>
                      ) : (
                        searchResults.map((p) => (
                          <div
                            key={p.productCode}
                            className="p-3 flex items-center justify-between gap-3 hover:bg-[#f6f6f2]"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-[#111915] truncate">
                                {p.name}
                              </div>
                              <div className="text-xs text-[#54625a] font-mono">
                                {p.defaultSkuCode} · Normal {fmtRs(p.priceInfo.finalPricePaise)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => addDraftProduct(p)}
                              className={btn("secondary", "sm")}
                            >
                              + Add
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Draft lines */}
                  <div className="space-y-4">
                    <div className="border border-black/10 rounded-2xl p-3 space-y-2 min-h-[140px]">
                      {draftLines.length === 0 ? (
                        <div className="text-xs text-[#54625a] py-8 text-center">
                          Select products on the left to build your quote list.
                        </div>
                      ) : (
                        draftLines.map((ln) => (
                          <div
                            key={ln.skuCode}
                            className="flex items-center justify-between gap-2 text-sm py-1.5 border-b border-black/5 last:border-none"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-[#111915] truncate">{ln.name}</div>
                              <div className="text-xs text-[#54625a] font-mono">
                                {ln.skuCode} · {fmtRs(ln.normalPaise)} list
                              </div>
                            </div>
                            <input
                              type="number"
                              min={1}
                              value={ln.qty}
                              onChange={(e) => {
                                const q = Math.max(1, parseInt(e.target.value || "1", 10));
                                setDraftLines((prev) =>
                                  prev.map((x) =>
                                    x.skuCode === ln.skuCode ? { ...x, qty: q } : x
                                  )
                                );
                              }}
                              aria-label={`Quantity for ${ln.name}`}
                              className="w-20 rounded-xl border border-black/15 px-2.5 py-1.5 text-sm font-mono text-right"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setDraftLines((prev) =>
                                  prev.filter((x) => x.skuCode !== ln.skuCode)
                                )
                              }
                              aria-label={`Remove ${ln.name}`}
                              className="p-2 text-red-600 hover:bg-red-50 rounded-xl"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                      <Field label="Preferred delivery date">
                        <input
                          type="date"
                          value={preferredDate}
                          onChange={(e) => setPreferredDate(e.target.value)}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="Note for our B2B desk">
                        <input
                          value={customerNote}
                          onChange={(e) => setCustomerNote(e.target.value)}
                          placeholder="e.g., Need delivery before 10 AM"
                          className={inputCls}
                        />
                      </Field>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={busyAction || draftLines.length === 0}
                        className={btn("primary", "md")}
                      >
                        {busyAction ? "Submitting…" : "Submit quote request"}
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            )}

            {/* Quotes Inbox + Document View */}
            <div className="grid lg:grid-cols-12 gap-5">
              {/* Inbox List */}
              <div className="lg:col-span-5 space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-sm font-extrabold text-[#111915]">
                    Your quotes ({quotes.length})
                  </h3>
                </div>
                {quotes.length === 0 ? (
                  <div className="rounded-3xl bg-white border border-black/10 p-6 text-center text-sm text-[#54625a]">
                    No quotes yet. Click &ldquo;Request a quote&rdquo; above to start.
                  </div>
                ) : (
                  quotes.map((q) => (
                    <button
                      key={q.quoteCode}
                      type="button"
                      onClick={() => selectQuote(q.quoteCode)}
                      className={cn(
                        "w-full text-left rounded-2xl border p-4 transition-colors",
                        selected?.quoteCode === q.quoteCode
                          ? "bg-[#eef7ed] border-[#073922]"
                          : "bg-white border-black/10 hover:border-black/25"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-mono font-bold text-sm text-[#111915]">
                          {q.quoteCode}
                        </span>
                        <Pill tone={statusTone(q.status)}>{q.status.toUpperCase()}</Pill>
                      </div>
                      <div className="text-xs text-[#54625a]">
                        {q.requestedLines.length} line(s) · Requested {fmtIst(q.createdAt)}
                      </div>
                      {q.pricedTotalPaise != null && (
                        <div className="mt-2 flex items-center justify-between text-sm font-bold text-[#073922]">
                          <span>Quoted: {fmtRs(q.pricedTotalPaise)}</span>
                          {q.totalSavingPaise > 0 && (
                            <span className="text-xs text-emerald-700">
                              Save {fmtRs(q.totalSavingPaise)}
                            </span>
                          )}
                        </div>
                      )}
                    </button>
                  ))
                )}
              </div>

              {/* Quote Document View */}
              <div className="lg:col-span-7">
                {selected ? (
                  <div className="rounded-3xl bg-white border border-black/10 p-5 sm:p-6 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/10 pb-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <FileText className="w-4 h-4 text-[#073922]" />
                          <span className="font-mono font-extrabold text-lg text-[#111915]">
                            {selected.quoteCode}
                          </span>
                          <Pill tone={statusTone(selected.status)}>
                            {selected.status.toUpperCase()}
                          </Pill>
                        </div>
                        {selected.validUntil && (
                          <div className="text-xs text-[#54625a] mt-1 flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            Valid until {fmtIst(selected.validUntil)}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {selected.status === "priced" && selected.validUntil && (
                          <>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => handleAccept(selected.quoteCode)}
                              className={btn("primary", "md")}
                            >
                              <CheckCircle2 className="w-4 h-4 mr-1.5" />
                              Accept &amp; pay
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => handleDecline(selected.quoteCode)}
                              className={btn("secondary", "md")}
                            >
                              <XCircle className="w-4 h-4 mr-1.5" />
                              Decline
                            </button>
                          </>
                        )}
                        {["accepted", "expired", "cancelled"].includes(selected.status) && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handleReorder(selected.quoteCode)}
                            className={btn("secondary", "md")}
                          >
                            <RefreshCw className="w-4 h-4 mr-1.5" />
                            Reorder this quote
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Lines table */}
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-left text-xs text-[#54625a] border-b border-black/10">
                            <th className="py-2 pr-3">Item</th>
                            <th className="py-2 px-2 text-right">Qty</th>
                            <th className="py-2 px-2 text-right">List</th>
                            <th className="py-2 pl-2 text-right">Quoted</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/5">
                          {(selected.pricedLines ?? selected.requestedLines).map((ln) => {
                            const priced = "unitPricePaise" in ln ? ln.unitPricePaise : null;
                            return (
                              <tr key={ln.skuId}>
                                <td className="py-2.5 pr-3">
                                  <div className="font-semibold text-[#111915]">{ln.name}</div>
                                  <div className="text-xs font-mono text-[#54625a]">
                                    {ln.skuCode}
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 text-right font-mono">{ln.qty}</td>
                                <td className="py-2.5 px-2 text-right font-mono text-[#54625a]">
                                  {fmtRs(ln.normalUnitPricePaise)}
                                </td>
                                <td className="py-2.5 pl-2 text-right font-mono font-bold text-[#073922]">
                                  {priced != null ? fmtRs(priced * ln.qty) : "Pending"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {selected.pricedTotalPaise != null && (
                      <div className="rounded-2xl bg-[#f6f6f2] p-4 space-y-1.5 text-sm">
                        <div className="flex justify-between text-[#54625a]">
                          <span>Delivery fee</span>
                          <span className="font-mono">{fmtRs(selected.deliveryFeePaise)}</span>
                        </div>
                        {selected.totalSavingPaise > 0 && (
                          <div className="flex justify-between text-emerald-700 font-semibold">
                            <span>Your bulk savings</span>
                            <span className="font-mono">-{fmtRs(selected.totalSavingPaise)}</span>
                          </div>
                        )}
                        <div className="flex justify-between text-base font-extrabold text-[#111915] pt-1.5 border-t border-black/10">
                          <span>Total quoted (incl. GST)</span>
                          <span className="font-mono">{fmtRs(selected.pricedTotalPaise)}</span>
                        </div>
                      </div>
                    )}

                    {selected.staffNote && (
                      <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
                        <span className="font-bold">Desk note:</span> {selected.staffNote}
                      </div>
                    )}

                    {/* Timeline */}
                    {selected.events && selected.events.length > 0 && (
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-[#54625a] mb-2">
                          Timeline
                        </h4>
                        <div className="space-y-2">
                          {selected.events.map((ev, idx) => (
                            <div key={idx} className="flex items-start gap-2.5 text-xs">
                              <ArrowRight className="w-3.5 h-3.5 text-[#073922] mt-0.5 shrink-0" />
                              <div>
                                <span className="font-semibold text-[#111915] uppercase">
                                  {ev.event}
                                </span>{" "}
                                <span className="text-[#54625a]">({fmtIst(ev.at)})</span>
                                {ev.note && <div className="text-[#54625a]">{ev.note}</div>}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-3xl bg-white border border-black/10 p-8 text-center text-sm text-[#54625a]">
                    Select a quote on the left to inspect pricing and accept.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </TaskPage>
    </>
  );
}
