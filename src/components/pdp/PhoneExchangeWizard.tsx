import { useEffect, useMemo, useState } from "react";
import { Check, Search, Smartphone, Sparkles, Clock, AlertTriangle } from "lucide-react";
import {
  createExchangeQuoteApi,
  fetchExchangeRateCardsApi,
  type ExchangeDeductionItem,
  type ExchangeRateCardItem,
} from "@/lib/api/exchange";
import { formatINR } from "@/lib/format";
import { cn } from "@/lib/cn";
import { toast } from "@/components/ui/primitives";

function luhnCheck15(imei: string): boolean {
  const digits = imei.replace(/\D/g, "");
  if (digits.length !== 15) return false;
  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    let d = Number(digits[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const QUESTIONS: Array<{
  key: string;
  label: string;
  options: Array<{ key: string; label: string }>;
}> = [
  {
    key: "powers_on",
    label: "1. Does the phone power on & hold charge?",
    options: [
      { key: "yes", label: "Yes, works normally" },
      { key: "no", label: "No / won't turn on" },
    ],
  },
  {
    key: "screen",
    label: "2. Screen & display condition",
    options: [
      { key: "flawless", label: "Flawless" },
      { key: "scratches", label: "Minor scratches" },
      { key: "cracked", label: "Cracked / dead spots" },
    ],
  },
  {
    key: "body",
    label: "3. Body & frame condition",
    options: [
      { key: "flawless", label: "Flawless" },
      { key: "scratches", label: "Minor scratches" },
      { key: "dented", label: "Dents / bent frame" },
    ],
  },
  {
    key: "functional",
    label: "4. Camera, speakers & biometrics",
    options: [
      { key: "all_ok", label: "All working" },
      { key: "minor_issue", label: "Minor issue" },
    ],
  },
  {
    key: "accessories",
    label: "5. Original box & charger included?",
    options: [
      { key: "yes", label: "Yes, both included" },
      { key: "no", label: "Phone only" },
    ],
  },
];

interface PhoneExchangeWizardProps {
  onApplied?: (quoteCode: string, quotedPaise: number) => void;
  compact?: boolean;
}

export function PhoneExchangeWizard({ onApplied, compact = false }: PhoneExchangeWizardProps) {
  const [rateCards, setRateCards] = useState<ExchangeRateCardItem[]>([]);
  const [deductions, setDeductions] = useState<ExchangeDeductionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedCard, setSelectedCard] = useState<ExchangeRateCardItem | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({
    powers_on: "yes",
    screen: "flawless",
    body: "flawless",
    functional: "all_ok",
    accessories: "yes",
  });
  const [imei, setImei] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [quote, setQuote] = useState<{
    quoteCode: string;
    quotedPaise: number;
    expiresAt: string;
    model: string;
    storage: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetchExchangeRateCardsApi().then((res) => {
      if (!active) return;
      if (res.ok) {
        setRateCards(res.data.rateCards);
        setDeductions(res.data.deductions);
        if (res.data.rateCards.length > 0) {
          setSelectedCard(res.data.rateCards[0]);
        }
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rateCards;
    return rateCards.filter(
      (c) =>
        c.brand.toLowerCase().includes(q) ||
        c.model.toLowerCase().includes(q) ||
        c.storage.toLowerCase().includes(q)
    );
  }, [rateCards, search]);

  const estimate = useMemo(() => {
    if (!selectedCard) return { paise: 0, rejected: false };
    let val = selectedCard.baseValuePaise;
    let rejected = false;
    for (const [qKey, oKey] of Object.entries(answers)) {
      const rule = deductions.find(
        (d) => d.questionKey === qKey && d.optionKey === oKey
      );
      if (rule) {
        if (rule.rejectTradeIn) rejected = true;
        val -= Math.round((selectedCard.baseValuePaise * rule.deductionPct) / 100);
        val -= rule.deductionPaise;
      }
    }
    return {
      paise: rejected ? 0 : Math.max(selectedCard.minValuePaise, val),
      rejected,
    };
  }, [selectedCard, answers, deductions]);

  const daysRemaining = useMemo(() => {
    if (!quote?.expiresAt) return 7;
    const ms = new Date(quote.expiresAt).getTime() - Date.now();
    return Math.max(1, Math.ceil(ms / 86_400_000));
  }, [quote]);

  async function handleGenerateQuote() {
    if (!selectedCard) return;
    const digits = imei.replace(/\D/g, "");
    if (!luhnCheck15(digits)) {
      toast("Enter a valid 15-digit IMEI number");
      return;
    }
    setSubmitting(true);
    const res = await createExchangeQuoteApi({
      brand: selectedCard.brand,
      model: selectedCard.model,
      storage: selectedCard.storage,
      imei: digits,
      answers,
    });
    setSubmitting(false);
    if (!res.ok) {
      toast(res.error.message || "Could not lock exchange quote");
      return;
    }
    setQuote({
      quoteCode: res.data.quoteCode,
      quotedPaise: res.data.quotedPaise,
      expiresAt: res.data.expiresAt,
      model: `${res.data.brand} ${res.data.model}`,
      storage: res.data.storage,
    });
    toast("Exchange quote locked for 7 days");
  }

  function handleApply() {
    if (!quote) return;
    try {
      sessionStorage.setItem("hm_exchange_quote", quote.quoteCode);
      sessionStorage.setItem("hm_exchange_quote_amount", String(quote.quotedPaise));
    } catch {
      // ignore storage failures
    }
    toast(`Applied ${formatINR(Math.round(quote.quotedPaise / 100))} exchange credit`);
    onApplied?.(quote.quoteCode, quote.quotedPaise);
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-line bg-bg p-4 text-xs text-muted">
        Loading live exchange rate cards…
      </div>
    );
  }

  if (rateCards.length === 0) {
    return (
      <div className="rounded-2xl border border-line bg-bg p-4 text-xs text-muted">
        No exchange rate cards configured yet.
      </div>
    );
  }

  return (
    <div className={cn("space-y-4", compact ? "text-xs" : "text-sm")}>
      {/* Model search & select */}
      <div className="space-y-2">
        <label className="block text-xs font-bold text-ink">Search your old phone model</label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="e.g. iPhone 13, Galaxy S22, OnePlus 11..."
            className="w-full rounded-xl border border-line bg-white py-2 pl-9 pr-3 text-xs text-ink focus:border-[#085A2E] focus:outline-none"
          />
        </div>
        <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
          {filteredCards.map((card) => {
            const active = selectedCard?.id === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => {
                  setSelectedCard(card);
                  setQuote(null);
                }}
                className={cn(
                  "flex items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition cursor-pointer",
                  active
                    ? "border-[#085A2E] bg-[#F0F8EC] text-[#085A2E] font-bold"
                    : "border-line bg-white text-ink hover:border-neutral-400"
                )}
              >
                <span className="flex items-center gap-1.5 truncate">
                  <Smartphone className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {card.brand} {card.model} ({card.storage})
                  </span>
                </span>
                <span className="ml-2 shrink-0 tabular font-bold text-[#085A2E]">
                  Up to {formatINR(Math.round(card.baseValuePaise / 100))}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 5 Visual Questions */}
      <div className="space-y-2.5">
        {QUESTIONS.map((q) => (
          <div key={q.key} className="rounded-xl border border-line bg-white p-3 space-y-1.5">
            <div className="text-xs font-bold text-ink">{q.label}</div>
            <div className="flex flex-wrap gap-1.5">
              {q.options.map((opt) => {
                const selected = answers[q.key] === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      setAnswers((prev) => ({ ...prev, [q.key]: opt.key }));
                      setQuote(null);
                    }}
                    className={cn(
                      "rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer",
                      selected
                        ? "border-[#085A2E] bg-[#085A2E] text-white"
                        : "border-line bg-bg text-ink hover:border-neutral-400"
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Estimated Value + IMEI */}
      <div className="rounded-2xl border border-[#DCEDD2] bg-[#F8FAF6] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-muted">Estimated exchange value</span>
          {estimate.rejected ? (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-700">
              <AlertTriangle className="h-3.5 w-3.5" /> Not eligible for exchange
            </span>
          ) : (
            <span className="text-lg font-black text-[#085A2E] tabular">
              {formatINR(Math.round(estimate.paise / 100))}
            </span>
          )}
        </div>

        {!estimate.rejected && (
          <div className="space-y-2">
            <label className="block text-[11px] font-semibold text-ink">
              Enter 15-digit IMEI (dial *#06# on your old phone)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={15}
                value={imei}
                onChange={(e) => setImei(e.target.value.replace(/\D/g, ""))}
                placeholder="15-digit IMEI"
                className="flex-1 rounded-xl border border-line bg-white px-3 py-2 text-xs font-mono text-ink focus:border-[#085A2E] focus:outline-none"
              />
              <button
                type="button"
                disabled={submitting || !selectedCard}
                onClick={handleGenerateQuote}
                className="rounded-xl bg-[#085A2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#064825] disabled:opacity-50 cursor-pointer"
              >
                {submitting ? "Locking..." : "Lock 7-Day Quote"}
              </button>
            </div>
          </div>
        )}

        {quote && (
          <div className="rounded-xl border border-[#085A2E] bg-white p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-xs font-extrabold text-[#085A2E]">
                <Sparkles className="h-3.5 w-3.5" /> Quote {quote.quoteCode} locked
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                <Clock className="h-3 w-3" /> Valid for {daysRemaining} days
              </span>
            </div>
            <div className="text-xs text-muted">
              {quote.model} ({quote.storage}) &bull; Credit:{" "}
              <strong className="text-ink">
                {formatINR(Math.round(quote.quotedPaise / 100))}
              </strong>
            </div>
            <button
              type="button"
              onClick={handleApply}
              className="w-full rounded-xl bg-[#085A2E] py-2 text-xs font-black text-white hover:bg-[#064825] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" /> Apply {formatINR(Math.round(quote.quotedPaise / 100))} to Checkout
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
