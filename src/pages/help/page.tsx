import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  Ban,
  ChevronRight,
  Clock,
  Headphones,
  Mail,
  MapPin,
  MessageSquarePlus,
  Package,
  Phone,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Truck,
  UserCheck,
  Wallet,
} from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { OrderOnCallBadge } from "@/components/layout/OrderOnCallBadge";
import { btn } from "@/components/ui/primitives";
import { HELP_TOPICS, type HelpTopic } from "@/data/helpCenter";
import { DEFAULT_HELP_FACTS, fetchHelpFactsApi, type HelpFacts } from "@/lib/api/help";
import { paiseToRupees } from "@/lib/api/mappers";
import { formatDay, formatINR } from "@/lib/format";
import { useAuth, useOrders } from "@/store";

function topicIcon(name: HelpTopic["iconName"]) {
  switch (name) {
    case "truck":
      return Truck;
    case "wallet":
      return Wallet;
    case "rotate":
      return RotateCcw;
    case "ban":
      return Ban;
    case "user":
      return UserCheck;
    case "shield":
      return ShieldCheck;
    case "map":
      return MapPin;
    case "sparkles":
      return Sparkles;
  }
}

export default function Help() {
  const [facts, setFacts] = useState<HelpFacts>(DEFAULT_HELP_FACTS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const customerId = useAuth((s) => s.customerId);
  const orders = useOrders((s) => s.orders);
  const myRecentOrders = useMemo(
    () =>
      customerId
        ? orders.filter((o) => !o.customerId || o.customerId === customerId).slice(0, 4)
        : [],
    [orders, customerId]
  );

  const loadFacts = async () => {
    setLoading(true);
    setLoadError(null);
    const res = await fetchHelpFactsApi();
    if (res.ok) {
      setFacts(res.data);
    } else {
      setLoadError(res.error.message || "Could not load live Help Center rules.");
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadFacts();
  }, []);

  const allArticles = useMemo(() => {
    return HELP_TOPICS.flatMap((topic) =>
      topic.articles(facts).map((article) => ({
        topicId: topic.id,
        topicTitle: topic.title,
        ...article,
      }))
    );
  }, [facts]);

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return allArticles.filter(
      (a) =>
        a.question.toLowerCase().includes(q) ||
        a.answer.toLowerCase().includes(q) ||
        a.topicTitle.toLowerCase().includes(q)
    );
  }, [allArticles, query]);

  const freeRs = formatINR(paiseToRupees(facts.deliveryRules.freeDeliveryThresholdPaise));
  const memberRs = formatINR(paiseToRupees(facts.deliveryRules.memberFreeDeliveryThresholdPaise));

  return (
    <TaskPage crumbs={[{ label: "Home", href: "/" }, { label: "Help Center" }]}>
      <title>Help Center | HyperMart</title>

      {/* Hero + Instant Search */}
      <section className="mb-8 rounded-4xl bg-primary p-6 sm:p-8 text-white shadow-pop">
        <div className="max-w-2xl">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-bold text-white/95 mb-3">
            <Headphones className="h-3.5 w-3.5 text-accent" />
            <span>HyperMart Customer Help Center</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
            How can we <span className="text-accent">help?</span>
          </h1>
          <p className="mt-2 text-sm text-white/80">
            Search delivery fees, {facts.paymentWindowMinutes}-minute payment holds, return windows, or raise a complaint directly with Support.
          </p>

          <div className="mt-5 relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search help articles"
              placeholder="Search delivery fees, COD, return windows, delivery code..."
              className="w-full rounded-2xl bg-white py-3.5 pl-11 pr-4 text-sm font-medium text-ink shadow-sm placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>
        </div>
      </section>

      {/* Instant Search Results */}
      {query.trim().length > 0 && (
        <section aria-label="Search results" className="mb-8 rounded-3xl border border-line bg-white p-5 sm:p-6 shadow-card">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="text-base font-extrabold text-ink">
              Search results ({searchResults.length})
            </h2>
            <button
              type="button"
              onClick={() => setQuery("")}
              className="text-xs font-bold text-primary hover:underline"
            >
              Clear search
            </button>
          </div>
          {searchResults.length === 0 ? (
            <div className="rounded-2xl bg-bg p-5 text-sm text-muted">
              No help articles matched &ldquo;{query}&rdquo;. Try another keyword or{" "}
              <Link to="/help/complaint" className="font-bold text-primary underline">
                raise a complaint
              </Link>
              .
            </div>
          ) : (
            <div className="space-y-3">
              {searchResults.map((item) => (
                <details
                  key={`${item.topicId}-${item.id}`}
                  className="rounded-2xl border border-line/80 bg-bg/40 p-4"
                  open
                >
                  <summary className="cursor-pointer font-bold text-sm text-ink flex items-center justify-between gap-3">
                    <span>{item.question}</span>
                    <span className="shrink-0 rounded-full bg-primary-tint px-2.5 py-0.5 text-[11px] font-bold text-primary">
                      {item.topicTitle}
                    </span>
                  </summary>
                  <p className="mt-2 text-sm text-muted leading-relaxed">{item.answer}</p>
                  <div className="mt-3 flex flex-wrap gap-3">
                    <Link
                      to={`/help/${item.topicId}`}
                      className="text-xs font-bold text-primary hover:underline inline-flex items-center gap-1"
                    >
                      Open {item.topicTitle} <ChevronRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </details>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Signed-in Recent Orders Strip */}
      {customerId && myRecentOrders.length > 0 && (
        <section aria-label="Your recent orders" className="mb-8 rounded-3xl border border-line bg-white p-5 sm:p-6 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-lg font-extrabold text-ink flex items-center gap-2">
                <Package className="h-5 w-5 text-primary" />
                Your recent orders
              </h2>
              <p className="text-xs text-muted">
                Pick an order for instant help or to raise a complaint.
              </p>
            </div>
            <Link to="/orders" className="text-xs font-bold text-primary hover:underline">
              View all orders
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {myRecentOrders.map((o) => (
              <div
                key={o.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line/80 bg-bg/40 p-4"
              >
                <div>
                  <p className="font-mono text-sm font-extrabold text-ink">{o.id}</p>
                  <p className="text-xs text-muted">
                    {formatDay(o.placedAt)} · {formatINR(o.charges.total)} ·{" "}
                    <span className="capitalize">{o.status.replace(/_/g, " ")}</span>
                  </p>
                </div>
                <Link
                  to={`/help/complaint?order=${encodeURIComponent(o.id)}`}
                  className={btn("secondary", "sm")}
                >
                  Get help with this order
                </Link>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Topic Cards Grid */}
      <section aria-label="Help topics" className="mb-8">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-extrabold text-ink">Browse by topic</h2>
          <Link to="/help/complaints" className="text-xs font-bold text-primary hover:underline">
            My complaints
          </Link>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {HELP_TOPICS.map((topic) => {
            const Icon = topicIcon(topic.iconName);
            return (
              <Link
                key={topic.id}
                to={`/help/${topic.id}`}
                className="group flex flex-col justify-between rounded-3xl border border-line/80 bg-white p-5 shadow-card transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lift"
              >
                <div>
                  <span className="grid h-11 w-11 place-items-center rounded-2xl bg-primary-tint text-primary group-hover:bg-primary group-hover:text-white transition">
                    <Icon className="h-5 w-5" />
                  </span>
                  <h3 className="mt-4 text-base font-extrabold text-ink">{topic.title}</h3>
                  <p className="mt-1 text-xs text-muted leading-relaxed">{topic.summary}</p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-primary">
                  Read articles <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Live Rules Snapshot */}
      <section aria-label="Key store policies" className="mb-8 rounded-3xl border border-line bg-white p-5 sm:p-6 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="text-lg font-extrabold text-ink">Live HyperMart Rules</h2>
          {loadError && (
            <button
              type="button"
              onClick={() => void loadFacts()}
              className="text-xs font-bold text-red-700 underline"
            >
              Retry loading live rules
            </button>
          )}
        </div>
        {loading ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl bg-bg" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="rounded-2xl bg-bg/70 p-4">
              <strong className="block text-ink">Service Area</strong>
              <p className="mt-1 text-muted">
                {facts.launchCities.join(", ")} ({facts.serviceablePincodes.length} active pincodes)
              </p>
            </div>
            <div className="rounded-2xl bg-bg/70 p-4">
              <strong className="block text-ink">Free Delivery</strong>
              <p className="mt-1 text-muted">
                Above {freeRs} ({memberRs} for Rewards members)
              </p>
            </div>
            <div className="rounded-2xl bg-bg/70 p-4">
              <strong className="block text-ink">Payment &amp; Delivery Code</strong>
              <p className="mt-1 text-muted">
                {facts.paymentWindowMinutes}-min online pay hold · {facts.deliveryCodeDigits}-digit delivery code
              </p>
            </div>
            <div className="rounded-2xl bg-bg/70 p-4">
              <strong className="block text-ink">Return Windows</strong>
              <p className="mt-1 text-muted">
                Produce: complaint only · Packed food: {facts.returnWindowsDays.food_packed}d · Beauty/Fashion: {facts.returnWindowsDays.fashion}d · Electronics: {facts.returnWindowsDays.electronics}d
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Still need help? */}
      <section aria-label="Still need help" className="rounded-3xl border border-primary/25 bg-primary-tint/50 p-6 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2 max-w-xl">
            <h2 className="text-xl font-extrabold text-ink">Still need help?</h2>
            <p className="text-sm text-muted">
              Raise a complaint for damaged, missing, wrong, or quality-issue items—your ticket goes straight to our Coimbatore Support queue (high-priority SLA: {facts.supportSlaHours.high}h, standard: {facts.supportSlaHours.normal}h).
            </p>
            <div className="flex flex-wrap gap-4 pt-2 text-xs text-ink">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <Clock className="h-4 w-4 text-primary" />
                {facts.supportHours}
              </span>
              <span className="inline-flex items-center gap-1.5 text-muted">
                <Phone className="h-4 w-4 text-primary" />
                {facts.supportContact.phone}
              </span>
              <span className="inline-flex items-center gap-1.5 text-muted">
                <Mail className="h-4 w-4 text-primary" />
                {facts.supportContact.email}
              </span>
              <OrderOnCallBadge variant="pill" />
            </div>
          </div>

          <div className="flex flex-wrap gap-3 shrink-0">
            <Link to="/help/complaint" className={btn("primary", "md")}>
              <MessageSquarePlus className="h-4 w-4" />
              Raise a complaint
            </Link>
            <Link to="/help/complaints" className={btn("secondary", "md")}>
              My complaints
            </Link>
          </div>
        </div>
      </section>
    </TaskPage>
  );
}
