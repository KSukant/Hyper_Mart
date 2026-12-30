import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Lock,
  MessageSquarePlus,
  RotateCcw,
} from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { btn, Field, inputCls } from "@/components/ui/primitives";
import {
  createCustomerComplaintApi,
  DEFAULT_HELP_FACTS,
  fetchHelpFactsApi,
  type ComplaintCategory,
  type CustomerComplaintSummary,
  type HelpFacts,
} from "@/lib/api/help";
import { fetchMyOrdersApi } from "@/lib/api/customerOrders";
import { uploadImageApi } from "@/lib/api/http";
import { getProductById } from "@/lib/catalog";
import { formatDay, formatINR } from "@/lib/format";
import { useAuth, useOrders, type PlacedOrder } from "@/store";
import { useSignInModal } from "@/store/signInModal";

const ALL_ISSUE_TYPES: Array<{
  id: ComplaintCategory;
  label: string;
  hint: string;
}> = [
  { id: "damaged_item", label: "Damaged item", hint: "Item arrived broken, dented, or leaking" },
  { id: "missing_item", label: "Missing item", hint: "One or more items were missing from the package" },
  { id: "wrong_item", label: "Wrong item received", hint: "Different product, size, or variant delivered" },
  { id: "quality_complaint", label: "Quality complaint (fresh produce / food)", hint: "Freshness, ripeness, or spoilage concern" },
  { id: "late_delivery", label: "Late delivery", hint: "Order missed its promised delivery slot" },
  { id: "payment_issue", label: "Payment or refund issue", hint: "Double charge, failed payment, or delayed refund" },
  { id: "other", label: "Other", hint: "Any other order or store question" },
];

const POST_DISPATCH_STATUSES = new Set([
  "assigned_to_partner",
  "handed_over",
  "out_for_delivery",
  "delivery_failed",
  "delivered",
  "returned_to_warehouse",
]);

export default function HelpComplaintPage() {
  const [searchParams] = useSearchParams();
  const preselectedOrder = searchParams.get("order") ?? "";

  const customerId = useAuth((s) => s.customerId);
  const sessionRestored = useAuth((s) => s.sessionRestored);
  const openSignInModal = useSignInModal((s) => s.openSignInModal);
  const localOrders = useOrders((s) => s.orders);

  const [apiOrders, setApiOrders] = useState<PlacedOrder[]>([]);
  const [facts, setFacts] = useState<HelpFacts>(DEFAULT_HELP_FACTS);

  const [selectedOrderCode, setSelectedOrderCode] = useState<string>(preselectedOrder);
  const [category, setCategory] = useState<ComplaintCategory>("other");
  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  const [description, setDescription] = useState("");
  const [photoRef, setPhotoRef] = useState("");
  const [photoThumb, setPhotoThumb] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [preferredResolution, setPreferredResolution] = useState<"refund" | "replacement" | "call_me">("refund");
  const [contactPreference, setContactPreference] = useState<"in_app" | "phone" | "email">("in_app");

  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [createdCase, setCreatedCase] = useState<CustomerComplaintSummary | null>(null);

  useEffect(() => {
    void fetchHelpFactsApi().then((res) => {
      if (res.ok) setFacts(res.data);
    });
  }, []);

  useEffect(() => {
    
    if (sessionRestored && !customerId) {
      openSignInModal({ reason: "Sign in to raise a complaint" });
      return;
    }
    if (customerId) {
      void fetchMyOrdersApi(customerId).then((res) => {
        if (res.ok) setApiOrders(res.data.legacy);
      });
    }
  }, [sessionRestored, customerId, openSignInModal]);

  const orders = useMemo(() => {
    return apiOrders.length > 0 ? apiOrders : localOrders;
  }, [apiOrders, localOrders]);

  const activeOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderCode) ?? null,
    [orders, selectedOrderCode]
  );

  const availableIssueTypes = useMemo(() => {
    if (!activeOrder) return ALL_ISSUE_TYPES;
    const hasFood = activeOrder.lines.some((l) => getProductById(l.productId)?.department === "food");
    const postDispatch = POST_DISPATCH_STATUSES.has(activeOrder.status);
    return ALL_ISSUE_TYPES.filter((t) => {
      if (t.id === "quality_complaint") return hasFood;
      if (t.id === "damaged_item" || t.id === "missing_item" || t.id === "wrong_item") {
        return postDispatch;
      }
      return true;
    });
  }, [activeOrder]);

  useEffect(() => {
    if (!availableIssueTypes.some((t) => t.id === category)) {
      setCategory(availableIssueTypes[0]?.id ?? "other");
    }
  }, [availableIssueTypes, category]);

  const returnEligibleSuggestion = useMemo(() => {
    if (!activeOrder || activeOrder.status !== "delivered") return false;
    return activeOrder.lines.some((l) => {
      const p = getProductById(l.productId);
      return p && p.department !== "food";
    });
  }, [activeOrder]);

  const toggleItem = (key: string) => {
    setSelectedItems((prev) =>
      prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmed = description.trim();
    if (trimmed.length < 10) {
      setFormError("Please describe the problem in at least 10 characters.");
      return;
    }
    if (category === "quality_complaint" && !photoRef.trim()) {
      setFormError("Please upload at least one photo for a fresh produce quality complaint.");
      return;
    }

    setSubmitting(true);
    const res = await createCustomerComplaintApi({
      orderCode: selectedOrderCode || null,
      category,
      message: trimmed,
      photoObjectKey: photoRef.trim() || null,
      preferredResolution,
      contactPreference,
      itemCodes: selectedItems.length > 0 ? selectedItems : undefined,
      customerId: customerId ?? undefined,
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormError(res.error.message || "Could not submit your complaint. Please try again.");
      return;
    }
    setCreatedCase(res.data);
  };

  if ((sessionRestored) && !customerId) {
    return (
      <TaskPage
        crumbs={[
          { label: "Home", href: "/" },
          { label: "Help Center", href: "/help" },
          { label: "Raise a complaint" },
        ]}
      >
        <div className="mx-auto max-w-lg rounded-3xl border border-line bg-white p-8 text-center shadow-card">
          <Lock className="mx-auto h-8 w-8 text-primary" />
          <h1 className="mt-3 text-xl font-extrabold text-ink">Sign in to raise a complaint</h1>
          <p className="mt-1 text-sm text-muted">
            Sign in with your mobile OTP so we can link your complaint to your orders and send live Support replies.
          </p>
          <button
            type="button"
            onClick={() => openSignInModal({ reason: "Sign in to raise a complaint" })}
            className={`${btn("primary", "md")} mt-5`}
          >
            Sign in to continue
          </button>
        </div>
      </TaskPage>
    );
  }

  if (createdCase) {
    const slaHours = createdCase.priority === "high" ? facts.supportSlaHours.high : facts.supportSlaHours.normal;
    return (
      <TaskPage
        crumbs={[
          { label: "Home", href: "/" },
          { label: "Help Center", href: "/help" },
          { label: "Complaint submitted" },
        ]}
      >
        <title>Complaint Submitted | HyperMart</title>
        <div className="mx-auto max-w-xl rounded-3xl border border-emerald-200 bg-white p-6 sm:p-8 shadow-card space-y-4">
          <div className="flex items-center gap-3 text-emerald-700">
            <CheckCircle2 className="h-7 w-7 shrink-0" />
            <div>
              <h1 className="text-xl font-extrabold text-ink">
                {createdCase.duplicate
                  ? "Existing open complaint found"
                  : "Complaint sent to Support"}
              </h1>
              <p className="text-xs text-muted">
                {createdCase.duplicate
                  ? "You already have an open case for this order and issue type. Continue in the existing thread below."
                  : "Our Support team has received your complaint in their live queue."}
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-bg p-4 text-sm space-y-1.5">
            <p>
              <strong>Case Code:</strong>{" "}
              <span data-testid="complaint-case-code" className="font-mono font-extrabold text-primary">
                {createdCase.caseCode}
              </span>
            </p>
            {createdCase.orderCode && (
              <p>
                <strong>Order:</strong> <span className="font-mono">{createdCase.orderCode}</span>
              </p>
            )}
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <Clock className="h-3.5 w-3.5 text-primary" />
              Expected response within <strong>{slaHours} hours</strong> ({createdCase.priority} priority)
            </p>
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              to={`/help/complaints?case=${encodeURIComponent(createdCase.caseCode)}`}
              className={btn("primary", "md")}
            >
              View in My Complaints
            </Link>
            <Link to="/help" className={btn("secondary", "md")}>
              Back to Help Center
            </Link>
          </div>
        </div>
      </TaskPage>
    );
  }

  return (
    <TaskPage
      crumbs={[
        { label: "Home", href: "/" },
        { label: "Help Center", href: "/help" },
        { label: "Raise a complaint" },
      ]}
    >
      <title>Raise a Complaint | HyperMart</title>

      <div className="mx-auto max-w-3xl space-y-6">
        <div className="rounded-3xl bg-primary p-6 text-white shadow-card">
          <h1 className="text-2xl font-extrabold flex items-center gap-2">
            <MessageSquarePlus className="h-6 w-6 text-accent" />
            Raise a complaint
          </h1>
          <p className="mt-1 text-sm text-white/80">
            Tell us what went wrong. Your case goes straight to HyperMart Support.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="rounded-3xl border border-line bg-white p-6 shadow-card space-y-6">
          {formError && (
            <div role="alert" className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {/* 1. Order */}
          <Field label="1. Choose order">
            <select
              aria-label="Choose order"
              value={selectedOrderCode}
              onChange={(e) => {
                setSelectedOrderCode(e.target.value);
                setSelectedItems([]);
              }}
              className={inputCls}
            >
              <option value="">Not about an order</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.id} · {formatDay(o.placedAt)} · {formatINR(o.charges.total)} ({o.status.replace(/_/g, " ")})
                </option>
              ))}
            </select>
          </Field>

          {/* Return-eligible suggestion */}
          {returnEligibleSuggestion && activeOrder && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-xs text-blue-950">
              <div className="flex items-start gap-2">
                <RotateCcw className="h-4 w-4 shrink-0 text-blue-700 mt-0.5" />
                <div>
                  <strong className="block">This delivered order may be eligible for a direct return</strong>
                  <span>For size/fit or standard returns, you can start a return from your order page or continue filing a complaint below.</span>
                </div>
              </div>
              <Link to={`/orders/${encodeURIComponent(activeOrder.id)}`} className={btn("secondary", "sm")}>
                Start a return
              </Link>
            </div>
          )}

          {/* 2. Issue type */}
          <Field label="2. Issue type">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {availableIssueTypes.map((t) => (
                <label
                  key={t.id}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-2xl border p-3 text-xs transition ${
                    category === t.id
                      ? "border-primary bg-primary-tint/50"
                      : "border-line hover:bg-bg/50"
                  }`}
                >
                  <input
                    type="radio"
                    name="issueCategory"
                    value={t.id}
                    checked={category === t.id}
                    onChange={() => setCategory(t.id)}
                    className="mt-0.5 accent-primary"
                  />
                  <span>
                    <strong className="block text-ink">{t.label}</strong>
                    <span className="text-muted">{t.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </Field>

          {/* 3. Affected items (optional) */}
          {activeOrder && activeOrder.lines.length > 0 && (
            <Field label="3. Select affected items (optional)">
              <div className="space-y-2 rounded-2xl border border-line/80 bg-bg/40 p-3">
                {activeOrder.lines.map((ln, idx) => {
                  const p = getProductById(ln.productId);
                  const key = `${ln.productId}:${ln.variantKey}:${idx}`;
                  const label = `${p?.name ?? ln.productId} (${ln.qty} × ${formatINR(ln.unitPrice)})`;
                  return (
                    <label key={key} className="flex items-center gap-2.5 text-xs text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedItems.includes(label)}
                        onChange={() => toggleItem(label)}
                        className="accent-primary"
                      />
                      <span>{label}</span>
                    </label>
                  );
                })}
              </div>
            </Field>
          )}

          {/* 4. Description */}
          <Field label="4. Describe the problem (minimum 10 characters)">
            <textarea
              aria-label="Describe the problem"
              rows={4}
              maxLength={2000}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setFormError(null);
              }}
              placeholder="Explain what happened so Support can resolve it quickly..."
              className={`${inputCls} h-auto py-2.5`}
            />
            <div className="mt-1 flex justify-between text-[11px] text-muted">
              <span>{description.trim().length < 10 ? `${10 - description.trim().length} more characters required` : "Looks good"}</span>
              <span>{description.length} / 2000</span>
            </div>
          </Field>

          {/* 5. Photos (optional upload) */}
          <Field label="5. Photo evidence (optional — helpful for quality or damage claims)">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-bold text-ink hover:bg-gray-50">
                  <Camera className="h-4 w-4 text-primary" />
                  <span>{photoUploading ? "Uploading photo…" : "Attach photo"}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      setPhotoError(null);
                      setPhotoUploading(true);
                      const res = await uploadImageApi("support-photo", file);
                      setPhotoUploading(false);
                      if (!res.ok) {
                        setPhotoError(res.error.message);
                        return;
                      }
                      setPhotoRef(res.data.objectKey);
                      setPhotoThumb(res.data.thumbUrl);
                    }}
                  />
                </label>
                {photoRef && (
                  <div className="flex items-center gap-2">
                    {photoThumb && (
                      <img src={photoThumb} alt="Complaint evidence preview" className="h-12 w-12 rounded-lg object-cover border border-line" />
                    )}
                    <span className="font-mono text-[11px] text-muted">{photoRef}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoRef("");
                        setPhotoThumb("");
                        setPhotoError(null);
                      }}
                      className="text-xs font-bold text-rose-700 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
              {photoError && (
                <p role="alert" className="text-xs font-semibold text-rose-700">
                  {photoError}
                </p>
              )}
            </div>
          </Field>

          {/* 6. Preferred resolution & contact preference */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="6. Preferred resolution">
              <select
                aria-label="Preferred resolution"
                value={preferredResolution}
                onChange={(e) =>
                  setPreferredResolution(e.target.value as "refund" | "replacement" | "call_me")
                }
                className={inputCls}
              >
                <option value="refund">Refund</option>
                <option value="replacement">Replacement</option>
                <option value="call_me">Call me</option>
              </select>
            </Field>
            <Field label="Contact preference">
              <select
                aria-label="Contact preference"
                value={contactPreference}
                onChange={(e) =>
                  setContactPreference(e.target.value as "in_app" | "phone" | "email")
                }
                className={inputCls}
              >
                <option value="in_app">In-app updates</option>
                <option value="phone">Phone call</option>
                <option value="email">Email</option>
              </select>
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <Link to="/help" className="text-xs font-bold text-muted hover:text-ink">
              Cancel
            </Link>
            <button type="submit" disabled={submitting} className={btn("primary", "md")}>
              {submitting ? "Submitting..." : "Submit complaint"}
            </button>
          </div>
        </form>
      </div>
    </TaskPage>
  );
}
