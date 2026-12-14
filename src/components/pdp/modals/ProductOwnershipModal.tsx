"use client";

import { useState } from "react";
import Image from "next/image";
import {
  X,
  ArrowLeft,
  ShieldCheck,
  FileText,
  Copy,
  Check,
  Download,
  ExternalLink,
  Wrench,
  CheckCircle2,
  Tv,
  Refrigerator,
  Laptop,
  Smartphone,
  Headphones,
  Zap,
  Info,
  Calendar,
  Building2,
  Receipt,
} from "lucide-react";
import type { Product } from "@/types";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { formatINR } from "@/lib/format";
import { brandName } from "@/lib/catalog";

interface ProductOwnershipModalProps {
  open: boolean;
  onClose: () => void;
  product: Product;
}

export function ProductOwnershipModal({
  open,
  onClose,
  product: p,
}: ProductOwnershipModalProps) {
  const [activeTab, setActiveTab] = useState<"identity" | "costs" | "warranty" | "gst">("identity");
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const a = p.attrs;
  const isElec = a.department === "electronics";
  const brand = brandName(p);

  // Generate realistic serial / IMEI based on product
  const serialNumber = isElec && a.serialTracked
    ? `HM-${p.id.toUpperCase()}-${p.brandId.replace("b-", "").toUpperCase()}-20268841`
    : "Non-serialised accessory item";

  const handleCopySerial = () => {
    navigator.clipboard.writeText(serialNumber);
    setCopied(true);
    toast(`Serial number copied: ${serialNumber}`);
    setTimeout(() => setCopied(false), 2000);
  };

  const imageSrc =
    p.images[0]?.src ?? "/products/electronics/hp-14-laptop-i5-16gb-1.jpg";

  const ownershipCosts = isElec && a.ownershipCosts ? a.ownershipCosts : [];

  const getDeviceIcon = () => {
    if (p.categoryId === "elec-tv") return <Tv className="h-5 w-5 text-[#085A2E]" />;
    if (p.categoryId === "elec-appliances")
      return <Refrigerator className="h-5 w-5 text-[#085A2E]" />;
    if (p.categoryId === "elec-mobiles" || p.categoryId === "elec-refurbished")
      return <Smartphone className="h-5 w-5 text-[#085A2E]" />;
    if (p.categoryId === "elec-audio")
      return <Headphones className="h-5 w-5 text-[#085A2E]" />;
    return <Laptop className="h-5 w-5 text-[#085A2E]" />;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="relative flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        {/* Top Navbar */}
        <div className="flex items-center justify-between border-b border-line px-4 py-3 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-muted hover:text-ink sm:text-sm cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4 text-[#085A2E]" /> Back to product
          </button>

          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex rounded-full bg-[#F0F8EC] border border-[#DCEDD2] px-2.5 py-0.5 text-xs font-bold text-[#085A2E]">
              HyperMart Certified Ownership
            </span>
            <button
              type="button"
              onClick={onClose}
              className="grid h-8 w-8 place-items-center rounded-full hover:bg-neutral-100 text-muted hover:text-ink cursor-pointer"
              aria-label="Close dialog"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {/* Header Product Card */}
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-line/60 pb-5">
            <div className="flex items-center gap-3">
              <div className="relative h-14 w-14 rounded-xl border border-line bg-[#F8FAF7] p-1 shrink-0 overflow-hidden">
                <Image src={imageSrc} alt={p.name} fill className="object-contain p-1" />
              </div>
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-[#085A2E] block">
                  {brand} &bull; {p.categoryId}
                </span>
                <h2 className="text-base font-extrabold text-ink sm:text-lg line-clamp-1">
                  {p.name}
                </h2>
                <p className="text-xs text-muted font-mono">
                  Model: {isElec && a.model ? a.model : "Standard Model"}
                </p>
              </div>
            </div>

            {/* Quick Badges */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => toast("Sample GST Tax Invoice downloaded")}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-bold text-ink hover:bg-neutral-50 shadow-2xs cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-[#085A2E]" />
                <span>GST Invoice</span>
              </button>
              <button
                type="button"
                onClick={() => toast("Ownership Certificate downloaded")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#085A2E] hover:bg-[#064825] text-white px-3.5 py-1.5 text-xs font-bold shadow-xs cursor-pointer"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Ownership Certificate</span>
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-2 border-b border-line pb-2 overflow-x-auto no-scrollbar">
            {[
              { id: "identity" as const, label: "Serial & Authenticity" },
              { id: "costs" as const, label: "Cost of Ownership" },
              { id: "warranty" as const, label: "Warranty Registration" },
              { id: "gst" as const, label: "GST & Tax Credit" },
            ].map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "rounded-xl px-4 py-2 text-xs font-bold transition whitespace-nowrap cursor-pointer",
                    active
                      ? "bg-[#085A2E] text-white shadow-xs"
                      : "bg-white text-muted hover:text-ink hover:bg-neutral-50 border border-line"
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Tab 1: Serial & Authenticity */}
          {activeTab === "identity" && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-[#DCEDD2] bg-[#F0F8EC]/50 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-extrabold text-[#085A2E]">
                      Serial Number &amp; IMEI Tracking
                    </h3>
                    <p className="text-xs text-[#14532D] mt-0.5">
                      Recorded at our fulfilment centre packing bay and linked to your digital invoice.
                    </p>
                  </div>
                  <span className="rounded-full bg-[#085A2E] text-white px-2.5 py-0.5 text-[10px] font-black uppercase">
                    Verified
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-xl bg-white border border-[#DCEDD2] p-3">
                  <div className="space-y-0.5">
                    <span className="text-[10px] text-muted font-bold block uppercase tracking-wider">
                      Unique Serial Number / IMEI
                    </span>
                    <span className="font-mono text-sm font-black text-ink">{serialNumber}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopySerial}
                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-neutral-50 px-2.5 py-1 text-xs font-bold text-ink hover:bg-neutral-100 transition cursor-pointer"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-[#085A2E]" /> : <Copy className="h-3.5 w-3.5 text-muted" />}
                    <span>{copied ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-2xl border border-line p-4 space-y-1.5 bg-white">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted">
                    Official Indian Retail Unit
                  </span>
                  <strong className="block text-sm font-extrabold text-ink">
                    BIS Certified
                  </strong>
                  <p className="text-[11px] text-muted leading-relaxed">
                    Complies with Bureau of Indian Standards (BIS) electronics safety regulations.
                  </p>
                </div>

                <div className="rounded-2xl border border-line p-4 space-y-1.5 bg-white">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted">
                    Procurement Source
                  </span>
                  <strong className="block text-sm font-extrabold text-ink">
                    Brand Authorised Direct
                  </strong>
                  <p className="text-[11px] text-muted leading-relaxed">
                    Sourced directly from {p.manufacturer.name} with sealed tamper-evident security tape.
                  </p>
                </div>

                <div className="rounded-2xl border border-line p-4 space-y-1.5 bg-white">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted">
                    Return &amp; Replacement
                  </span>
                  <strong className="block text-sm font-extrabold text-ink">
                    7-Day Doorstep Replacement
                  </strong>
                  <p className="text-[11px] text-muted leading-relaxed">
                    Defective on arrival units replaced seamlessly by HyperMart technicians.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Tab 2: True Cost of Ownership */}
          {activeTab === "costs" && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-line bg-white p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-ink">
                  Estimated 3-Year Ownership &amp; Maintenance Budget
                </h3>
                <p className="text-xs text-muted">
                  Transparent breakdown of all initial accessories, recurring care plans, and out-of-warranty spare costs.
                </p>

                {ownershipCosts.length > 0 ? (
                  <div className="divide-y divide-line/60 border-t border-line/60 pt-2">
                    {ownershipCosts.map((cost, idx) => (
                      <div key={idx} className="flex items-center justify-between py-2.5 text-xs">
                        <div>
                          <strong className="block text-ink font-bold">{cost.item}</strong>
                          <span className="text-[10px] text-muted">
                            Source: {cost.source} &bull; As of {cost.asOf}
                          </span>
                        </div>
                        <span className="font-display font-black text-sm text-ink tabular">
                          {cost.price === null ? "Variable (as per brand)" : cost.price === 0 ? "FREE (Included)" : formatINR(cost.price)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="py-6 text-center text-xs text-muted">
                    Standard brand accessories included in package. No mandatory recurring ownership fees.
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-[#DCEDD2] bg-[#F0F8EC]/50 p-4 text-xs space-y-1">
                <p className="font-bold text-[#085A2E]">
                  HyperMart Ownership Advantage:
                </p>
                <p className="text-[11px] text-[#14532D] leading-relaxed">
                  We guarantee original OEM parts availability through certified service centres for at least 5 years following your purchase date.
                </p>
              </div>
            </div>
          )}

          {/* Tab 3: Warranty Registration */}
          {activeTab === "warranty" && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-line bg-white p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-extrabold text-ink">
                      {isElec && a.warranty ? `${a.warranty.months} Months ${a.warranty.provider} Warranty` : "1 Year Warranty"}
                    </h3>
                    <p className="text-xs text-muted mt-0.5">
                      {isElec && a.warranty ? a.warranty.coverage : "Comprehensive manufacturer parts and labor warranty."}
                    </p>
                  </div>
                  <span className="rounded-full bg-[#F0F8EC] border border-[#DCEDD2] px-3 py-1 text-xs font-bold text-[#085A2E]">
                    Digital Card Available
                  </span>
                </div>

                <div className="rounded-xl bg-neutral-50 p-3 border border-line text-xs space-y-2">
                  <h4 className="font-bold text-ink">How to register with {brand}:</h4>
                  <ol className="list-decimal pl-4 space-y-1.5 text-muted text-[11px]">
                    <li>Open the official brand companion app or visit {brand.toLowerCase()}.com/support</li>
                    <li>Enter product serial number: <strong className="font-mono text-ink">{serialNumber}</strong></li>
                    <li>Upload your HyperMart GST Invoice (available anytime in your HyperMart account)</li>
                    <li>Instant confirmation will be sent to your registered mobile number</li>
                  </ol>
                </div>

                {isElec && a.warranty?.exclusions && a.warranty.exclusions.length > 0 && (
                  <div className="text-xs text-muted border-t border-line/60 pt-3">
                    <strong className="text-ink block mb-1">Standard Exclusions:</strong>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                      {a.warranty.exclusions.map((ex, i) => (
                        <li key={i}>{ex}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 4: GST & Tax Credit */}
          {activeTab === "gst" && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-line bg-white p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-extrabold text-ink">
                      GST Invoice &amp; Business ITC Claim
                    </h3>
                    <p className="text-xs text-muted mt-0.5">
                      100% compliant Goods &amp; Services Tax (GST) invoice issued by HyperMart Retail.
                    </p>
                  </div>
                  <span className="rounded-full bg-[#085A2E] text-white px-2.5 py-0.5 text-xs font-black">
                    {p.gstRatePct}% GST
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
                  <div className="rounded-xl border border-line p-3 bg-neutral-50">
                    <span className="text-[10px] font-bold text-muted block uppercase">HSN Code</span>
                    <span className="font-mono font-bold text-sm text-ink">{p.hsn || "8471"}</span>
                  </div>
                  <div className="rounded-xl border border-line p-3 bg-neutral-50">
                    <span className="text-[10px] font-bold text-muted block uppercase">GST Applicable</span>
                    <span className="font-mono font-bold text-sm text-ink">{p.gstRatePct}%</span>
                  </div>
                  <div className="rounded-xl border border-line p-3 bg-neutral-50 col-span-2 sm:col-span-1">
                    <span className="text-[10px] font-bold text-muted block uppercase">ITC Eligible</span>
                    <span className="font-bold text-sm text-[#085A2E]">Yes &bull; Full Credit</span>
                  </div>
                </div>

                <div className="rounded-xl bg-neutral-50 p-3 border border-line text-xs space-y-1">
                  <strong className="text-ink block">Input Tax Credit Instructions:</strong>
                  <p className="text-[11px] text-muted leading-relaxed">
                    To claim input tax credit, enter your company name and verified 15-digit GSTIN during checkout under Business Purchase details. The tax invoice will reflect your company credentials.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

