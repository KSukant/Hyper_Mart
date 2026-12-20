import { Link, useLocation, useParams } from "react-router";
import { AlertTriangle } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";

interface LegalDoc {
  title: string;
  updated: string;
  sections: { heading: string; body: string }[];
}

const LEGAL_DOCS: Record<string, LegalDoc> = {
  terms: {
    title: "Terms of Use",
    updated: "December 2026",
    sections: [
      {
        heading: "1. Service Scope",
        body: "HyperMart Retail Pvt. Ltd. operates direct-to-customer retail delivery within serviceable Coimbatore pincodes from our Coimbatore Distribution Centre.",
      },
      {
        heading: "2. Pricing & GST",
        body: "All displayed product prices in INR are inclusive of applicable GST (CGST + SGST). Variable-weight produce is billed at estimated weight at checkout and reconciled to exact packed weight before dispatch.",
      },
      {
        heading: "3. Orders & Cancellations",
        body: "Customers may cancel orders directly prior to warehouse packing. Post-pack cancellations and returns are governed by department return policies and handled through our Support team.",
      },
    ],
  },
  privacy: {
    title: "Privacy Policy",
    updated: "December 2026",
    sections: [
      {
        heading: "1. Information We Collect",
        body: "We collect your name, mobile number or email address for OTP authentication, delivery addresses in Coimbatore, and order/support history required to fulfil your orders.",
      },
      {
        heading: "2. Security & Sessions",
        body: "Authentication uses HttpOnly secure session cookies and CSRF protection. Payment card/UPI credentials are handled directly by Razorpay and never stored on HyperMart servers.",
      },
      {
        heading: "3. Account Deletion",
        body: "You can request deletion of your customer account at any time from your Account page ('Delete my account'), which creates a tracked Support request for verification and compliance retention checks.",
      },
    ],
  },
  returns: {
    title: "Refund & Return Policy",
    updated: "December 2026",
    sections: [
      {
        heading: "1. Department Return Windows",
        body: "Fresh groceries and perishables are eligible for quality/damage complaints within 24 hours of delivery. Packaged goods, fashion, beauty, and electronics follow the return window displayed on each product page.",
      },
      {
        heading: "2. Refund Processing",
        body: "Approved refunds are reviewed by Finance and credited back to the original online payment method (or settled via verified payout for Cash on Delivery orders).",
      },
    ],
  },
  "refund-policy": {
    title: "Refund & Return Policy",
    updated: "December 2026",
    sections: [
      {
        heading: "1. Department Return Windows",
        body: "Fresh groceries and perishables are eligible for quality/damage complaints within 24 hours of delivery. Packaged goods, fashion, beauty, and electronics follow the return window displayed on each product page.",
      },
      {
        heading: "2. Refund Processing",
        body: "Approved refunds are reviewed by Finance and credited back to the original online payment method (or settled via verified payout for Cash on Delivery orders).",
      },
    ],
  },
  "shipping-policy": {
    title: "Shipping & Delivery Policy",
    updated: "December 2026",
    sections: [
      {
        heading: "1. Serviceable Area",
        body: "All deliveries are fulfilled from Coimbatore DC to serviceable Coimbatore pincodes. Enter your pincode in the header to check slot availability and Cash on Delivery eligibility.",
      },
      {
        heading: "2. Delivery Slots & Verification",
        body: "Choose an available delivery slot at checkout. For handover security, share the 4-digit delivery verification code with your delivery partner upon arrival.",
      },
    ],
  },
  grievance: {
    title: "Grievance Officer",
    updated: "December 2026",
    sections: [
      {
        heading: "1. Contact & Escalation",
        body: "For unresolved order or privacy concerns, please raise a case via our Help Center (/help) or contact the Grievance Officer (Draft Placeholder: grievance@hypermart.local, Coimbatore, Tamil Nadu).",
      },
    ],
  },
};

export default function LegalDraftPage() {
  const { "*": splat = "" } = useParams();
  const { pathname } = useLocation();
  const slugFromPath = pathname.replace(/^\/(legal\/)?/, "").split("/").filter(Boolean)[0] ?? "";
  const primary = splat.split("/").filter(Boolean)[0] ?? slugFromPath;
  const doc = LEGAL_DOCS[primary] ?? LEGAL_DOCS.terms;

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
          <div>
            <strong>DRAFT — Pending Legal Review.</strong> This document is a placeholder policy draft prepared for review and must be approved by legal counsel before production launch.
          </div>
        </div>

        <h1 className="text-3xl font-black tracking-tight text-ink">{doc.title}</h1>
        <p className="mt-1 text-xs text-muted">Last updated: {doc.updated}</p>

        <div className="mt-6 space-y-6 rounded-3xl bg-white p-6 shadow-card ring-1 ring-line/60">
          {doc.sections.map((s) => (
            <section key={s.heading} className="space-y-1.5">
              <h2 className="text-base font-extrabold text-ink">{s.heading}</h2>
              <p className="text-sm leading-relaxed text-ink-soft">{s.body}</p>
            </section>
          ))}
        </div>

        <div className="mt-6 flex flex-wrap gap-4 text-xs font-semibold text-primary">
          <Link to="/terms" className="hover:underline">Terms</Link>
          <Link to="/privacy" className="hover:underline">Privacy</Link>
          <Link to="/refund-policy" className="hover:underline">Refund Policy</Link>
          <Link to="/shipping-policy" className="hover:underline">Shipping Policy</Link>
          <Link to="/help" className="hover:underline">Help Center</Link>
        </div>
      </div>
    </AppShell>
  );
}
