import { useEffect, useState } from "react";
import { Link } from "react-router";
import {
  Building2,
  CheckCircle2,
  Clock,
  FileText,
  Landmark,
  AlertCircle,
  ArrowRight,
  ShieldCheck,
} from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { btn, Field, inputCls, Pill, toast } from "@/components/ui/primitives";
import { useAuth } from "@/store";
import {
  applyBusinessAccountApi,
  getMyBusinessAccountApi,
  validateGstinClient,
  type BusinessAccountDto,
} from "@/lib/api/b2b";
import { cn } from "@/lib/cn";

export default function BulkOrdersPage() {
  const customer = useAuth((s) => s.customer);
  const [loading, setLoading] = useState(true);
  const [account, setAccount] = useState<BusinessAccountDto | null>(null);
  const [editing, setEditing] = useState(false);

  const [gstin, setGstin] = useState("");
  const [legalName, setLegalName] = useState("");
  const [tradeName, setTradeName] = useState("");
  const [line1, setLine1] = useState("");
  const [city, setCity] = useState("Coimbatore");
  const [pincode, setPincode] = useState("641004");
  const [stateName, setStateName] = useState("Tamil Nadu");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formErr, setFormErr] = useState("");

  useEffect(() => {
    let active = true;
    if (!customer) {
      setLoading(false);
      return;
    }
    setLoading(true);
    getMyBusinessAccountApi().then((res) => {
      if (!active) return;
      if (res.ok && res.data.account) {
        const ba = res.data.account;
        setAccount(ba);
        setGstin(ba.gstin);
        setLegalName(ba.legalName);
        setTradeName(ba.tradeName || "");
        setLine1(ba.billingAddress?.line1 || "");
        setCity(ba.billingAddress?.city || "Coimbatore");
        setPincode(ba.billingAddress?.pincode || "641004");
        setStateName(ba.billingAddress?.state || "Tamil Nadu");
        setContactName(ba.contactName || "");
        setContactPhone(ba.contactPhone || "");
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [customer]);

  const gstinCheck = validateGstinClient(gstin);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormErr("");
    if (!gstinCheck.valid) {
      setFormErr(gstinCheck.error || "Please enter a valid 15-character GSTIN.");
      return;
    }
    if (legalName.trim().length < 2) {
      setFormErr("Enter the registered legal business name.");
      return;
    }
    if (line1.trim().length < 4 || !/^\d{6}$/.test(pincode.trim())) {
      setFormErr("Enter a complete billing address and 6-digit pincode.");
      return;
    }
    if (contactName.trim().length < 2 || contactPhone.trim().length < 8) {
      setFormErr("Enter a valid contact name and phone number.");
      return;
    }

    setSubmitting(true);
    const res = await applyBusinessAccountApi({
      gstin: gstinCheck.normalized,
      legalName: legalName.trim(),
      tradeName: tradeName.trim() || null,
      billingAddress: {
        line1: line1.trim(),
        city: city.trim() || "Coimbatore",
        pincode: pincode.trim(),
        state: stateName.trim() || "Tamil Nadu",
      },
      contactName: contactName.trim(),
      contactPhone: contactPhone.trim(),
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormErr(res.error.message);
      return;
    }
    setAccount(res.data);
    setEditing(false);
    toast("Business application submitted. We'll review it shortly.");
  }

  const showForm = customer && (!account || editing);

  return (
    <>
      <title>Business &amp; Bulk Orders | HyperMart</title>
      <TaskPage
        crumbs={[
          { label: "Home", href: "/" },
          { label: "Business Orders" },
        ]}
      >
        <div className="mb-5">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#111915]">
            HyperMart for Business
          </h1>
          <p className="text-sm text-[#54625a] mt-1">
            Quote-only bulk ordering, GST tax invoices, and bank transfer for Coimbatore businesses.
          </p>
        </div>
        {/* Hero / Value propositions */}
        <div className="rounded-3xl bg-[#073922] text-white p-6 sm:p-8 mb-6">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <Pill tone="lime" className="bg-[#f5b400] text-[#073922] font-bold">
              B2B Portal · Coimbatore
            </Pill>
            <span className="text-xs text-white/80 inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" /> Quotes priced within 4 business hours
            </span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight mb-2">
            Order in bulk with locked B2B quotes &amp; GST invoices
          </h2>
          <p className="text-sm text-white/85 max-w-2xl mb-6">
            Register once with your 15-character GSTIN. Request custom pricing for groceries,
            electronics, fashion, or personal care—valid for 48 hours once sent.
          </p>
          <div className="grid sm:grid-cols-3 gap-3">
            <div className="rounded-2xl bg-white/10 p-4">
              <FileText className="w-5 h-5 text-[#f5b400] mb-2" />
              <div className="font-bold text-sm">Quote-only bulk pricing</div>
              <div className="text-xs text-white/75 mt-1">
                Submit SKU quantities; our desk prices and locks them for 48h.
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-4">
              <ShieldCheck className="w-5 h-5 text-[#9ee86f] mb-2" />
              <div className="font-bold text-sm">GST Tax Invoice (CGST + SGST)</div>
              <div className="text-xs text-white/75 mt-1">
                Buyer GSTIN and legal name printed on every B2B order invoice.
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-4">
              <Landmark className="w-5 h-5 text-[#9ee86f] mb-2" />
              <div className="font-bold text-sm">Bank transfer &amp; online pay</div>
              <div className="text-xs text-white/75 mt-1">
                NEFT/RTGS/IMPS enabled for approved business accounts of any size.
              </div>
            </div>
          </div>
        </div>

        {!customer ? (
          <div className="rounded-3xl bg-white border border-black/10 p-6 sm:p-8 text-center">
            <Building2 className="w-10 h-10 text-[#073922] mx-auto mb-3" />
            <h3 className="text-lg font-extrabold text-[#111915]">
              Sign in to apply for a Business Account
            </h3>
            <p className="text-sm text-[#54625a] mt-1 mb-5 max-w-md mx-auto">
              Use your mobile number to sign in or create an account, then submit your GSTIN for
              verification.
            </p>
            <Link to="/account" className={btn("primary", "lg")}>
              Sign in with mobile OTP <ArrowRight className="w-4 h-4 ml-1.5" />
            </Link>
          </div>
        ) : loading ? (
          <div className="rounded-3xl bg-white border border-black/10 p-6 space-y-3 animate-pulse">
            <div className="h-5 w-48 bg-black/10 rounded" />
            <div className="h-4 w-72 bg-black/5 rounded" />
            <div className="h-24 w-full bg-black/5 rounded-2xl" />
          </div>
        ) : account && !editing ? (
          <div className="rounded-3xl bg-white border border-black/10 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-mono text-[#54625a]">{account.accountCode}</span>
                  <Pill
                    tone={
                      account.status === "approved"
                        ? "green"
                        : account.status === "pending"
                          ? "lime"
                          : "red"
                    }
                  >
                    {account.status.toUpperCase()}
                  </Pill>
                </div>
                <h3 className="text-xl font-extrabold text-[#111915]">{account.legalName}</h3>
                <p className="text-sm text-[#54625a] mt-0.5">
                  GSTIN: <span className="font-mono font-semibold">{account.gstin}</span> · State{" "}
                  {account.stateCode}
                </p>
                {account.rejectReason && (
                  <div className="mt-3 rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-800 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>Reason: {account.rejectReason}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {account.status === "approved" && (
                  <Link to="/account/business" className={btn("primary", "md")}>
                    Open Business Hub <ArrowRight className="w-4 h-4 ml-1" />
                  </Link>
                )}
                {(account.status === "rejected" || account.status === "pending") && (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className={btn("secondary", "md")}
                  >
                    Update application
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {showForm && (
          <form
            onSubmit={handleSubmit}
            className="rounded-3xl bg-white border border-black/10 p-6 sm:p-8 space-y-5"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-[#111915]">
                  {account ? "Update business application" : "Apply for a Business Account"}
                </h3>
                <p className="text-xs text-[#54625a]">
                  We validate your 15-character GSTIN format &amp; checksum in real time.
                </p>
              </div>
              {editing && (
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className={btn("ghost", "sm")}
                >
                  Cancel
                </button>
              )}
            </div>

            {formErr && (
              <div
                role="alert"
                className="rounded-2xl bg-red-50 border border-red-200 p-3 text-sm text-red-800 flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formErr}</span>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="15-character GSTIN *">
                <input
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  maxLength={15}
                  placeholder="33AABCU9603R1ZU"
                  className={cn(inputCls, "font-mono uppercase")}
                  required
                />
                {gstin.length > 0 && (
                  <p
                    className={cn(
                      "mt-1 text-xs flex items-center gap-1",
                      gstinCheck.valid ? "text-emerald-700" : "text-amber-700"
                    )}
                  >
                    {gstinCheck.valid ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" /> Valid GSTIN (State{" "}
                        {gstinCheck.stateCode})
                      </>
                    ) : (
                      gstinCheck.error
                    )}
                  </p>
                )}
              </Field>

              <Field label="Legal Business Name *">
                <input
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  placeholder="e.g., Kovai Fresh Hospitality Pvt Ltd"
                  className={inputCls}
                  required
                />
              </Field>

              <Field label="Trade Name (optional)">
                <input
                  value={tradeName}
                  onChange={(e) => setTradeName(e.target.value)}
                  placeholder="e.g., Kovai Fresh Kitchens"
                  className={inputCls}
                />
              </Field>

              <Field label="Billing Street Address *">
                <input
                  value={line1}
                  onChange={(e) => setLine1(e.target.value)}
                  placeholder="42 Avinashi Road, Peelamedu"
                  className={inputCls}
                  required
                />
              </Field>

              <div className="grid grid-cols-2 gap-3">
                <Field label="City *">
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className={inputCls}
                    required
                  />
                </Field>
                <Field label="Pincode *">
                  <input
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className={cn(inputCls, "font-mono")}
                    required
                  />
                </Field>
              </div>

              <Field label="State">
                <input
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  className={inputCls}
                />
              </Field>

              <Field label="Authorized Contact Name *">
                <input
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Procurement Manager name"
                  className={inputCls}
                  required
                />
              </Field>

              <Field label="Contact Phone *">
                <input
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="+919876543210"
                  className={cn(inputCls, "font-mono")}
                  required
                />
              </Field>
            </div>

            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="submit"
                disabled={submitting || !gstinCheck.valid}
                className={btn("primary", "lg")}
              >
                {submitting ? "Submitting…" : "Submit for verification"}
              </button>
            </div>
          </form>
        )}
      </TaskPage>
    </>
  );
}
