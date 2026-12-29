import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Sparkles,
} from "lucide-react";
import {
  getMyBankTransferApi,
  submitMyBankTransferUtrApi,
  type CustomerBankTransferInfo,
} from "@/lib/api/bankTransfer";
import { formatINR } from "@/lib/format";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

export function BankTransferCard({
  orderCode,
  onMatched,
}: {
  orderCode: string;
  onMatched?: () => void;
}) {
  const [info, setInfo] = useState<CustomerBankTransferInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [utrInput, setUtrInput] = useState("");
  const [savingUtr, setSavingUtr] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await getMyBankTransferApi(orderCode);
    setLoading(false);
    if (res.ok) {
      setInfo(res.data);
      if (res.data.customerUtr) setUtrInput(res.data.customerUtr);
      if (res.data.status === "paid" || res.data.status === "overpaid") {
        onMatched?.();
      }
    }
  }, [orderCode, onMatched]);

  useEffect(() => {
    void load();
  }, [load]);

  const copyText = async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast(`${label} copied`, "success");
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      toast("Could not copy to clipboard", "error");
    }
  };

  const handleUtrSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!utrInput.trim()) return;
    setSavingUtr(true);
    const res = await submitMyBankTransferUtrApi(orderCode, utrInput.trim());
    setSavingUtr(false);
    if (!res.ok) {
      toast(res.error.message || "Invalid UTR", "error");
      return;
    }
    toast("UTR saved — we're checking your transfer", "success");
    void load();
  };

  if (loading) {
    return <div className="h-44 rounded-3xl bg-white border border-line animate-pulse mb-6" />;
  }
  if (!info) return null;

  const isPaid = info.status === "paid" || info.status === "overpaid";
  const isPartial = info.status === "partially_paid";
  const stepIdx = isPaid ? 3 : info.customerUtr || isPartial ? 2 : 1;

  const holdTimeStr = new Date(info.holdExpiresAt).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

  const allDetails = [
    `HyperMart Bank Transfer`,
    `Amount: ${formatINR(info.duePaise / 100)}`,
    `Reference: ${info.reference}`,
    `Account Name: ${info.bankDetails.accountName || "HyperMart Retail Pvt Ltd"}`,
    `Account Number: ${info.bankDetails.accountNumber || "Configured in Admin Settings"}`,
    `IFSC: ${info.bankDetails.ifsc || "Configured in Admin Settings"}`,
    `Bank: ${info.bankDetails.bankName || "HyperMart Bank"}`,
  ].join("\n");

  return (
    <section
      aria-label="Bank transfer payment"
      className="mb-6 rounded-3xl border border-[#0B5132]/25 bg-white p-5 sm:p-6 shadow-sm space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#EAF7EF] text-[#073922] grid place-items-center shrink-0">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-[#073922]">
              {isPaid ? "Bank transfer received" : "Complete your bank transfer"}
            </h2>
            <p className="text-xs text-muted flex items-center gap-1.5 mt-0.5">
              <Clock className="w-3.5 h-3.5 text-[#0B5132]" />
              {isPaid
                ? "Payment confirmed — order released for preparation."
                : `Items held until ${holdTimeStr} IST`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => copyText("ref", info.reference, "Reference")}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-2xl border border-[#0B5132]/30 bg-[#EAF7EF] px-3.5 py-2 text-xs font-extrabold text-[#073922] hover:bg-[#DDF2E5] cursor-pointer"
          >
            <span>Ref: {info.reference}</span>
            {copiedKey === "ref" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => copyText("all", allDetails, "All bank details")}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-2xl bg-[#073922] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B5132] cursor-pointer"
          >
            {copiedKey === "all" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            Copy all details
          </button>
        </div>
      </div>

      {/* Big amount + bank details */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-2xl bg-[#FAF8F2] border border-[#E5E7EB] p-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted">
            {isPartial ? "Amount still due" : "Transfer amount"}
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-2xl font-extrabold text-[#073922]">
              {formatINR((isPartial ? info.duePaise : info.expectedPaise) / 100)}
            </span>
            <button
              type="button"
              aria-label="Copy transfer amount"
              onClick={() =>
                copyText("amt", String((isPartial ? info.duePaise : info.expectedPaise) / 100), "Amount")
              }
              className="p-2 rounded-lg hover:bg-white text-muted hover:text-[#073922] cursor-pointer"
            >
              <Copy className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="text-xs space-y-1 text-[#374151]">
          <div>
            <span className="text-muted">Account name:</span>{" "}
            <strong>{info.bankDetails.accountName || "HyperMart Retail Pvt Ltd"}</strong>
          </div>
          <div>
            <span className="text-muted">Account no:</span>{" "}
            <strong>{info.bankDetails.accountNumber || "—"}</strong>
          </div>
          <div>
            <span className="text-muted">IFSC / Bank:</span>{" "}
            <strong>
              {info.bankDetails.ifsc || "—"} {info.bankDetails.bankName ? `· ${info.bankDetails.bankName}` : ""}
            </strong>
          </div>
        </div>
      </div>

      {/* 3-step tracker */}
      <div className="grid grid-cols-3 gap-2 text-xs">
        {[
          { n: 1, label: "Transfer sent" },
          { n: 2, label: "We're matching it" },
          { n: 3, label: "Payment received" },
        ].map((s) => (
          <div
            key={s.n}
            className={cn(
              "rounded-xl px-3 py-2.5 font-bold flex items-center gap-2 border",
              stepIdx >= s.n
                ? "bg-[#EAF7EF] border-[#0B5132]/30 text-[#073922]"
                : "bg-stone-50 border-stone-200 text-muted"
            )}
          >
            <CheckCircle2
              className={cn("w-4 h-4 shrink-0", stepIdx >= s.n ? "text-[#0B5132]" : "text-stone-300")}
            />
            <span className="truncate">{s.label}</span>
          </div>
        ))}
      </div>

      {/* Shortfall / Overpaid notices */}
      {isPartial && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-950">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{formatINR(info.duePaise / 100)} still due</span>
          </div>
          {info.shortfallPayPath && (
            <Link
              to={info.shortfallPayPath}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-[#073922] text-white text-xs font-bold"
            >
              <CreditCard className="w-4 h-4" />
              Pay now
            </Link>
          )}
        </div>
      )}

      {info.overpaidPaise > 0 && (
        <div className="p-3.5 rounded-2xl bg-[#EAF7EF] border border-[#0B5132]/30 text-xs font-bold text-[#073922] flex items-center gap-2">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>{formatINR(info.overpaidPaise / 100)} extra added to your wallet.</span>
        </div>
      )}

      {/* Inline UTR form */}
      {!isPaid && info.status !== "cancelled" && info.status !== "expired" && (
        <form onSubmit={handleUtrSubmit} className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <input
            type="text"
            value={utrInput}
            onChange={(e) => setUtrInput(e.target.value)}
            placeholder="I've paid — enter 12-22 char UTR / reference"
            aria-label="Bank transfer UTR"
            className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-[#D1D5DB] text-sm font-semibold"
          />
          <button
            type="submit"
            disabled={savingUtr || !utrInput.trim()}
            className="min-h-[44px] px-5 rounded-xl bg-[#0B5132] text-white text-xs font-bold hover:bg-[#073922] disabled:opacity-40 cursor-pointer"
          >
            {savingUtr ? "Saving..." : "Submit UTR"}
          </button>
        </form>
      )}
    </section>
  );
}
