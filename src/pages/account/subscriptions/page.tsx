import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Lock,
  Minus,
  PauseCircle,
  Plus,
  Search,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { btn, toast } from "@/components/ui/primitives";
import { formatINR } from "@/lib/format";
import { loadRazorpayCheckoutScript } from "@/lib/api/checkout";
import {
  createSubscriptionPauseApi,
  createWalletTopupApi,
  deleteSubscriptionItemApi,
  deleteSubscriptionPauseApi,
  fetchMySubscriptionsApi,
  fetchMyWalletApi,
  fetchSubscriptionCalendarApi,
  fetchTomorrowBasketApi,
  putSubscriptionDayOverridesApi,
  verifyWalletTopupApi,
  type CalendarDayData,
  type SubscriptionData,
  type TomorrowBasketData,
  type WalletSummaryData,
} from "@/lib/api/subscriptions";
import { productsInCity } from "@/lib/catalog";
import { skuCodeForProduct } from "@/data/catalog";
import { useAuth } from "@/store";

function currentMonthIst(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date())
    .slice(0, 7);
}

export default function AccountSubscriptionsPage() {
  const customerId = useAuth((s) => s.customerId);
  const [subs, setSubs] = useState<SubscriptionData[]>([]);
  const [tomorrow, setTomorrow] = useState<TomorrowBasketData | null>(null);
  const [wallet, setWallet] = useState<WalletSummaryData | null>(null);
  const [month, setMonth] = useState(currentMonthIst);
  const [calendarDays, setCalendarDays] = useState<CalendarDayData[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedDay, setSelectedDay] = useState<CalendarDayData | null>(null);
  const [addSearch, setAddSearch] = useState("");
  const [vacFrom, setVacFrom] = useState("");
  const [vacTo, setVacTo] = useState("");
  const [topupOpen, setTopupOpen] = useState(false);
  const [topupRs, setTopupRs] = useState(500);
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    if (!customerId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [sRes, tRes, wRes, cRes] = await Promise.all([
      fetchMySubscriptionsApi(),
      fetchTomorrowBasketApi(),
      fetchMyWalletApi(),
      fetchSubscriptionCalendarApi(month),
    ]);
    if (sRes.ok) setSubs(sRes.data.subscriptions);
    if (tRes.ok) setTomorrow(tRes.data);
    if (wRes.ok) setWallet(wRes.data);
    if (cRes.ok) setCalendarDays(cRes.data.days);
    setLoading(false);
  }, [customerId, month]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeSub = subs.find((s) => s.status === "active") ?? subs[0] ?? null;
  const walletRs = Math.round((wallet?.balancePaise ?? 0) / 100);
  const tomorrowRs = Math.round((tomorrow?.totalPaise ?? 0) / 100);
  const coversDays = tomorrowRs > 0 ? Math.floor(walletRs / tomorrowRs) : null;
  const lowBalance = tomorrowRs > 0 && walletRs < tomorrowRs;

  const catalogMatches = useMemo(() => {
    const q = addSearch.trim().toLowerCase();
    if (!q) return [];
    return productsInCity("cbe")
      .filter((p) => p.department === "food" && p.name.toLowerCase().includes(q))
      .slice(0, 5);
  }, [addSearch]);

  const handleDayOverride = async (
    targetDate: string,
    overrides: Parameters<typeof putSubscriptionDayOverridesApi>[1]
  ) => {
    setBusy(true);
    const res = await putSubscriptionDayOverridesApi(targetDate, overrides);
    setBusy(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast("Basket updated");
    setSelectedDay(null);
    await loadAll();
  };

  const handleAddVacation = async () => {
    if (!vacFrom || !vacTo) {
      toast("Select both start and end dates");
      return;
    }
    setBusy(true);
    const res = await createSubscriptionPauseApi({
      fromDate: vacFrom,
      toDate: vacTo,
      reason: "vacation",
    });
    setBusy(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`Paused ${vacFrom} to ${vacTo}`);
    setVacFrom("");
    setVacTo("");
    await loadAll();
  };

  const handleTopup = async () => {
    setBusy(true);
    const res = await createWalletTopupApi(topupRs * 100, `topup-${Date.now()}`);
    if (!res.ok) {
      setBusy(false);
      toast(res.error.message);
      return;
    }
    const { topupCode, gatewayOrderId, keyId, amountPaise } = res.data;
    if (keyId.startsWith("rzp_mock") && import.meta.env.VITE_DEV_PAYMENT_SIM === "true") {
      const vr = await verifyWalletTopupApi(
        topupCode,
        { gatewayOrderId, gatewayPaymentId: `pay_mock_${topupCode}`, signature: "mock" },
        `verify-${topupCode}`
      );
      setBusy(false);
      if (vr.ok) {
        toast(`Added ${formatINR(topupRs)} to wallet`);
        setTopupOpen(false);
        await loadAll();
      } else {
        toast(vr.error.message);
      }
      return;
    }
    const loaded = await loadRazorpayCheckoutScript();
    const RzpCtor = (window as unknown as { Razorpay?: new (opts: Record<string, unknown>) => { open: () => void } }).Razorpay;
    setBusy(false);
    if (!loaded || typeof RzpCtor !== "function") {
      toast("Unable to open Razorpay checkout");
      return;
    }
    const rzp = new RzpCtor({
      key: keyId,
      amount: amountPaise,
      currency: "INR",
      name: "HyperMart Morning Basket",
      description: `Wallet top-up ${topupCode}`,
      order_id: gatewayOrderId,
      handler: async (resp: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }) => {
        const vr = await verifyWalletTopupApi(
          topupCode,
          {
            gatewayOrderId: resp.razorpay_order_id,
            gatewayPaymentId: resp.razorpay_payment_id,
            signature: resp.razorpay_signature,
          },
          `verify-${topupCode}`
        );
        if (vr.ok) {
          toast(`Added ${formatINR(topupRs)} to wallet`);
          setTopupOpen(false);
          await loadAll();
        } else {
          toast(vr.error.message);
        }
      },
    });
    rzp.open();
  };

  if (!customerId) {
    return (
      <TaskPage crumbs={[{ label: "Home", href: "/" }, { label: "Account", href: "/account" }, { label: "Morning Basket" }]}>
        <div className="mx-auto max-w-lg rounded-3xl border border-stone-200 bg-white p-8 text-center">
          <h1 className="text-xl font-extrabold text-ink">Morning Basket (5–7 AM)</h1>
          <p className="mt-2 text-sm text-muted">
            Sign in to manage your daily milk, curd, bread, eggs, and fresh produce basket.
          </p>
          <Link to="/account" className={`${btn("primary")} mt-4 inline-flex min-h-[44px]`}>
            Sign in
          </Link>
        </div>
      </TaskPage>
    );
  }

  return (
    <TaskPage crumbs={[{ label: "Home", href: "/" }, { label: "Account", href: "/account" }, { label: "Morning Basket" }]}>
      <div className="mx-auto max-w-5xl space-y-6 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-emerald-700">
              Morning Basket · 5–7 AM Drop
            </p>
            <h1 className="text-2xl font-extrabold text-ink">My Morning Subscriptions</h1>
          </div>
          <a
            href={`/api/v1/me/subscriptions/statement?month=${encodeURIComponent(month)}&format=pdf`}
            className={`${btn("secondary", "sm")} min-h-[44px]`}
          >
            <Download className="h-4 w-4" /> Statement PDF
          </a>
        </div>

        {/* Wallet Strip */}
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-stone-200 bg-white p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
              <Wallet className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs text-muted">Prepaid Morning Wallet (charged only on delivered days)</p>
              <p className="text-xl font-extrabold text-ink">
                {formatINR(walletRs)}
                {coversDays !== null && (
                  <span className="ml-2 text-xs font-semibold text-muted">
                    · covers ~{coversDays} {coversDays === 1 ? "day" : "days"}
                  </span>
                )}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {lowBalance && (
              <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
                Low balance for tomorrow
              </span>
            )}
            <button
              type="button"
              onClick={() => setTopupOpen(true)}
              className={`${btn("primary", "sm")} min-h-[44px]`}
            >
              <Plus className="h-4 w-4" /> Top up wallet
            </button>
          </div>
        </section>

        {loading && (
          <div className="space-y-4">
            <div className="h-40 animate-pulse rounded-3xl bg-stone-100" />
            <div className="h-64 animate-pulse rounded-3xl bg-stone-100" />
          </div>
        )}

        {!loading && subs.length === 0 && (
          <div className="rounded-3xl border border-stone-200 bg-white p-8 text-center">
            <h2 className="text-lg font-bold text-ink">No Morning Basket items yet</h2>
            <p className="mt-1 text-sm text-muted">
              Open any milk, curd, bread, eggs, paneer, or fresh produce product and tap &ldquo;Subscribe · Morning Basket&rdquo;.
            </p>
            <Link to="/category/food" className={`${btn("primary")} mt-4 inline-flex min-h-[44px]`}>
              Browse daily essentials
            </Link>
          </div>
        )}

        {!loading && tomorrow && subs.length > 0 && (
          <>
            {/* Tomorrow's Basket Card */}
            <section className="rounded-3xl border border-stone-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-ink">
                    Tomorrow&apos;s basket ({tomorrow.date})
                  </h2>
                  <p className="flex items-center gap-1.5 text-xs text-muted">
                    {tomorrow.locked ? (
                      <>
                        <Lock className="h-3.5 w-3.5 text-amber-700" />
                        Locked after {tomorrow.cutoffTime} IST · already being packed
                      </>
                    ) : (
                      <>
                        <Clock className="h-3.5 w-3.5 text-emerald-700" />
                        Edit until {tomorrow.cutoffTime} IST · Drop {tomorrow.slotWindow}
                      </>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-lg font-extrabold text-ink">
                    {formatINR(tomorrowRs)}
                  </span>
                  {!tomorrow.locked && tomorrow.skipReason !== "paused" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        handleDayOverride(tomorrow.date, [{ action: "skip_day" }])
                      }
                      className={`${btn("secondary", "sm")} min-h-[44px]`}
                    >
                      Skip tomorrow
                    </button>
                  )}
                </div>
              </div>

              {tomorrow.skipReason === "paused" ? (
                <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
                  Skipped for {tomorrow.date} — no wallet charge.
                </p>
              ) : tomorrow.lines.length === 0 ? (
                <p className="text-sm text-muted">No items scheduled for tomorrow.</p>
              ) : (
                <div className="divide-y divide-stone-100">
                  {tomorrow.lines.map((ln) => (
                    <div
                      key={ln.skuCode}
                      className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                    >
                      <div>
                        <p className="text-sm font-bold text-ink">{ln.name}</p>
                        <p className="text-xs text-muted">
                          {ln.variantLabel} · {formatINR(Math.round(ln.unitPricePaise / 100))} each
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        {!tomorrow.locked && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label={`Decrease ${ln.name}`}
                              disabled={busy}
                              onClick={() =>
                                handleDayOverride(tomorrow.date, [
                                  {
                                    action: ln.qty <= 1 ? "skip_item" : "set_qty",
                                    skuCode: ln.skuCode,
                                    qty: Math.max(0, ln.qty - 1),
                                  },
                                ])
                              }
                              className="flex h-10 w-10 items-center justify-center rounded-full border border-stone-200"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="w-6 text-center text-sm font-bold">{ln.qty}</span>
                            <button
                              type="button"
                              aria-label={`Increase ${ln.name}`}
                              disabled={busy || ln.qty >= 5}
                              onClick={() =>
                                handleDayOverride(tomorrow.date, [
                                  { action: "set_qty", skuCode: ln.skuCode, qty: ln.qty + 1 },
                                ])
                              }
                              className="flex h-10 w-10 items-center justify-center rounded-full border border-stone-200"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                        <span className="w-16 text-right text-sm font-bold text-ink">
                          {formatINR(Math.round(ln.lineTotalPaise / 100))}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Add something for tomorrow */}
              {!tomorrow.locked && (
                <div className="border-t border-stone-100 pt-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted" />
                    <input
                      type="text"
                      value={addSearch}
                      onChange={(e) => setAddSearch(e.target.value)}
                      placeholder="Add something once for tomorrow (e.g. Curd, Eggs)…"
                      className="h-11 w-full rounded-xl border border-stone-200 pl-9 pr-3 text-sm"
                    />
                  </div>
                  {catalogMatches.length > 0 && (
                    <div className="mt-2 space-y-1 rounded-2xl border border-stone-200 bg-stone-50 p-2">
                      {catalogMatches.map((p) => {
                        const skuCode = skuCodeForProduct(p.id) ?? `${p.id}-DEF`;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setAddSearch("");
                              void handleDayOverride(tomorrow.date, [
                                { action: "add_once", skuCode, qty: 1 },
                              ]);
                            }}
                            className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-left text-sm hover:bg-white"
                          >
                            <span>{p.name}</span>
                            <span className="text-xs font-bold text-emerald-700">+ Add once</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Month Calendar */}
            <section className="rounded-3xl border border-stone-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base font-bold text-ink">
                  <Calendar className="h-4 w-4 text-emerald-700" />
                  Basket calendar ({month})
                </h2>
                <input
                  type="month"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                  className="h-11 rounded-xl border border-stone-200 px-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                {calendarDays.map((d) => {
                  const dayNum = d.date.slice(-2);
                  const isSkipped = d.status.startsWith("skipped");
                  const isDone = d.status === "delivered" || d.status === "partially_delivered";
                  return (
                    <button
                      key={d.date}
                      type="button"
                      onClick={() => setSelectedDay(d)}
                      className={`flex min-h-[72px] flex-col justify-between rounded-2xl border p-2 text-left text-xs transition ${
                        isDone
                          ? "border-emerald-200 bg-emerald-50"
                          : isSkipped
                          ? "border-amber-200 bg-amber-50/70"
                          : "border-stone-200 hover:border-emerald-500"
                      }`}
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span>{dayNum}</span>
                        {isDone && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />}
                        {isSkipped && <PauseCircle className="h-3.5 w-3.5 text-amber-700" />}
                      </div>
                      <span className="font-semibold text-ink">
                        {isSkipped
                          ? "Skipped"
                          : formatINR(
                              Math.round((d.chargedPaise || d.basketValuePaise) / 100)
                            )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Vacation Mode */}
            <section className="rounded-3xl border border-stone-200 bg-white p-5 space-y-3">
              <h2 className="text-base font-bold text-ink">Vacation mode</h2>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-xs text-muted">From</label>
                  <input
                    type="date"
                    value={vacFrom}
                    onChange={(e) => setVacFrom(e.target.value)}
                    className="mt-1 h-11 rounded-xl border border-stone-200 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-muted">To</label>
                  <input
                    type="date"
                    value={vacTo}
                    onChange={(e) => setVacTo(e.target.value)}
                    className="mt-1 h-11 rounded-xl border border-stone-200 px-3 text-sm"
                  />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleAddVacation}
                  className={`${btn("secondary", "sm")} min-h-[44px]`}
                >
                  Pause dates
                </button>
              </div>
              {activeSub && activeSub.pauses.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {activeSub.pauses.map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900"
                    >
                      Paused {p.fromDate} – {p.toDate}
                      <button
                        type="button"
                        aria-label="Remove pause"
                        onClick={async () => {
                          await deleteSubscriptionPauseApi(p.id);
                          await loadAll();
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </section>

            {/* My Items */}
            {activeSub && (
              <section className="rounded-3xl border border-stone-200 bg-white p-5 space-y-3">
                <h2 className="text-base font-bold text-ink">My subscribed items</h2>
                <div className="divide-y divide-stone-100">
                  {activeSub.items.map((it) => (
                    <div
                      key={it.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-bold text-ink">{it.productName}</p>
                        <p className="text-xs text-muted">
                          {Object.entries(it.qtyByWeekday)
                            .filter(([, q]) => q > 0)
                            .map(([d, q]) => `${d}:${q}`)
                            .join(" · ")}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteSubscriptionItemApi(activeSub.subscriptionCode, it.id);
                          toast("Removed item");
                          await loadAll();
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1 px-2 text-xs font-bold text-rose-700"
                      >
                        <Trash2 className="h-4 w-4" /> Remove
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>

      {/* Day Bottom Sheet */}
      {selectedDay && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
          onClick={() => setSelectedDay(null)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <h3 className="text-base font-bold text-ink">Basket for {selectedDay.date}</h3>
              <button
                type="button"
                onClick={() => setSelectedDay(null)}
                className="flex h-11 w-11 items-center justify-center rounded-full"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <p className="text-xs text-muted">
                Status: <strong>{selectedDay.status}</strong>{" "}
                {selectedDay.notes ? `· ${selectedDay.notes}` : ""}
              </p>
              {selectedDay.lines.map((ln) => (
                <div key={ln.skuCode} className="flex items-center justify-between">
                  <span>
                    {ln.name} × {ln.qty}
                  </span>
                  {selectedDay.status === "upcoming" && (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          handleDayOverride(selectedDay.date, [
                            { action: "set_qty", skuCode: ln.skuCode, qty: Math.min(5, ln.qty * 2) },
                          ])
                        }
                        className="rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-bold"
                      >
                        ×2
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleDayOverride(selectedDay.date, [
                            { action: "skip_item", skuCode: ln.skuCode },
                          ])
                        }
                        className="rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-bold text-rose-700"
                      >
                        Skip item
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {selectedDay.status === "upcoming" && (
                <button
                  type="button"
                  onClick={() =>
                    handleDayOverride(selectedDay.date, [{ action: "skip_day" }])
                  }
                  className={`${btn("secondary", "sm", "w-full justify-center")} min-h-[44px]`}
                >
                  Skip entire day
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Top-up Modal */}
      {topupOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
          onClick={() => setTopupOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-ink">Top up Morning Wallet</h3>
            <div className="mt-3 flex gap-2">
              {[200, 500, 1000, 2000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setTopupRs(amt)}
                  className={`min-h-[44px] flex-1 rounded-xl border text-xs font-bold ${
                    topupRs === amt
                      ? "border-emerald-700 bg-emerald-50 text-emerald-800"
                      : "border-stone-200"
                  }`}
                >
                  ₹{amt}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleTopup}
              className={`${btn("primary", "md", "mt-4 w-full justify-center")} min-h-[44px]`}
            >
              {busy ? "Processing…" : `Pay ${formatINR(topupRs)}`}
            </button>
          </div>
        </div>
      )}
    </TaskPage>
  );
}
