import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  Calendar,
  Check,
  Copy,
  Download,
  ExternalLink,
  HelpCircle,
  Loader2,
  MapPin,
  Share2,
  Truck,
  X,
} from "lucide-react";
import { btn, toast } from "@/components/ui/primitives";
import { addDays, formatDay, formatINR, isoDay } from "@/lib/format";
import { fetchDeliverySlotsApi } from "@/lib/api/catalogue";
import { fetchAddressesApi, type ApiSavedAddress } from "@/lib/api/customer";
import { createSupportCaseApi } from "@/lib/api/customerOrders";
import { uploadImageApi } from "@/lib/api/http";
import {
  cancelOrderV2Api,
  changeOrderAddressApi,
  changeOrderSlotApi,
  createOrderShareLinkApi,
  downloadOrderBlobApi,
  revokeOrderShareLinkApi,
  type OrderActionsMap,
} from "@/lib/api/orderActions";
import type { PlacedOrder } from "@/store";
import { EditOrderSheet } from "@/components/orders/EditOrderSheet";
import { formatCountdown, useSecondsLeft } from "@/lib/useCountdown";

const DEFAULT_ACTIONS: OrderActionsMap = {
  calendar: { allowed: false, reason: "Loading..." },
  share: { allowed: true },
  change: { allowed: false, reason: "Loading..." },
  cancel: { allowed: false, reason: "Loading..." },
  invoice: { allowed: false, reason: "Loading..." },
  help: { allowed: true },
};

const CANCEL_REASONS = [
  "Ordered by mistake",
  "Found cheaper elsewhere",
  "Delivery too late",
  "Want to change items",
  "Other",
];

const HELP_CHIPS: Array<{
  id: string;
  label: string;
  category?: string;
  direct?: "timeline" | "change" | "damage" | "freshness";
}> = [
  { id: "where", label: "Where is my order", direct: "timeline" },
  { id: "change", label: "Change slot / address", direct: "change" },
  { id: "cancel", label: "Cancel order", direct: "change" },
  { id: "payment", label: "Payment issue", category: "payment_issue" },
  { id: "missing", label: "Item missing", category: "missing_item" },
  { id: "damaged", label: "Damaged item", category: "damaged_item", direct: "damage" },
  { id: "wrong", label: "Wrong item", category: "wrong_item" },
  { id: "fresh", label: "Not fresh", category: "quality_complaint", direct: "freshness" },
  { id: "other", label: "Other", category: "other" },
];

function buildGoogleCalendarUrl(order: PlacedOrder): string {
  const dateStr = (order.slot?.date || isoDay(new Date())).replace(/-/g, "");
  // Derive IST -> UTC window from slotLabel or default 09:00-11:00 IST (03:30-05:30 UTC)
  const label = order.slot?.slotLabel ?? "";
  let startHourIst = 9;
  let endHourIst = 11;
  const m = label.match(/(\d{1,2})\s*(AM|PM)\s*[–-]\s*(\d{1,2})\s*(AM|PM)/i);
  if (m) {
    startHourIst = (Number(m[1]) % 12) + (m[2].toUpperCase() === "PM" ? 12 : 0);
    endHourIst = (Number(m[3]) % 12) + (m[4].toUpperCase() === "PM" ? 12 : 0);
  }
  const baseDate = new Date(`${order.slot?.date || isoDay(new Date())}T00:00:00+05:30`);
  const startUtc = new Date(baseDate.getTime() + startHourIst * 3600_000)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  const endUtc = new Date(baseDate.getTime() + endHourIst * 3600_000)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  const loc = [order.address.area, order.address.city, order.address.pincode]
    .filter(Boolean)
    .join(", ");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `HyperMart delivery · ${order.id}`,
    dates: `${startUtc || `${dateStr}T033000Z`}/${endUtc || `${dateStr}T053000Z`}`,
    location: loc || "Coimbatore",
    details: `${order.lines.length} item(s) · Track: ${window.location.origin}/orders/${order.id}`,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

interface OrderActionsBarProps {
  orderId: string;
  order?: PlacedOrder | null;
  actions?: OrderActionsMap | null;
  onUpdated?: () => void;
  onScrollToTimeline?: () => void;
}

export function OrderActionsBar({
  orderId,
  order,
  actions: actionsProp,
  onUpdated,
  onScrollToTimeline,
}: OrderActionsBarProps) {
  const navigate = useNavigate();
  const actions = actionsProp ?? DEFAULT_ACTIONS;

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [calendarMenuOpen, setCalendarMenuOpen] = useState(false);

  // Share sheet
  const [shareSheet, setShareSheet] = useState<{ url: string; expiresAt: string } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Change / cancel sheet
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeTab, setChangeTab] = useState<"slot" | "address" | "cancel">("slot");
  const [slotsByDay, setSlotsByDay] = useState<
    Array<{ date: string; slots: Array<{ id: string; label: string }> }>
  >([]);
  const [selectedSlotDate, setSelectedSlotDate] = useState("");
  const [selectedSlotCode, setSelectedSlotCode] = useState("");
  const [addresses, setAddresses] = useState<ApiSavedAddress[]>([]);
  const [selectedAddrId, setSelectedAddrId] = useState("");
  const [addrSupportHint, setAddrSupportHint] = useState(false);
  const [cancelReason, setCancelReason] = useState(CANCEL_REASONS[0]);
  const [cancelNote, setCancelNote] = useState("");

  // Need help sheet
  const [helpOpen, setHelpOpen] = useState(false);
  const [helpChipId, setHelpChipId] = useState("other");
  const [helpMessage, setHelpMessage] = useState("");
  const [helpPhotoKey, setHelpPhotoKey] = useState<string | undefined>(undefined);
  const [helpPhotoUploading, setHelpPhotoUploading] = useState(false);

  const changeAllowed = actions.change.allowed || actions.cancel.allowed;
  const [editOpen, setEditOpen] = useState(false);
  const editAction = actions.edit;
  const editSecondsLeft = useSecondsLeft(editAction?.allowed ? editAction.until : null);

  useEffect(() => {
    if (!changeOpen || !order) return;
    if (actions.change.allowed) {
      setChangeTab("slot");
      const pin = order.address.pincode || "641004";
      const days = [0, 1, 2].map((d) => isoDay(addDays(new Date(), d)));
      void Promise.all(days.map((d) => fetchDeliverySlotsApi(pin, d))).then((resList) => {
        const mapped = days.map((d, idx) => ({
          date: d,
          slots: resList[idx]?.ok ? resList[idx].data.map((s) => ({ id: s.id, label: s.label })) : [],
        }));
        setSlotsByDay(mapped);
        setSelectedSlotDate(order.slot?.date || mapped[0]?.date || "");
        setSelectedSlotCode(order.slot?.slotId || mapped[0]?.slots[0]?.id || "");
      });
      void fetchAddressesApi().then((res) => {
        if (res.ok) {
          setAddresses(res.data);
          if (res.data[0]) setSelectedAddrId(res.data[0].id);
        }
      });
    } else if (actions.cancel.allowed) {
      setChangeTab("cancel");
    }
  }, [changeOpen, order, actions.change.allowed, actions.cancel.allowed]);

  async function handleIcsDownload() {
    setCalendarMenuOpen(false);
    setBusyKey("calendar");
    const res = await downloadOrderBlobApi(
      `/api/v1/orders/${encodeURIComponent(orderId)}/calendar.ics`,
      `${orderId}-delivery.ics`
    );
    setBusyKey(null);
    if (res.ok) toast("Calendar invite downloaded");
    else toast(res.message);
  }

  async function handleShareClick() {
    setBusyKey("share");
    const res = await createOrderShareLinkApi(orderId);
    setBusyKey(null);
    if (!res.ok) {
      toast(res.error.message || "Could not create tracking link");
      return;
    }
    const url = `${window.location.origin}/track/${res.data.token}`;
    if (typeof navigator.share === "function" && window.innerWidth < 768) {
      try {
        await navigator.share({
          title: `Track HyperMart Order ${orderId}`,
          text: `Live delivery tracking for order ${orderId}`,
          url,
        });
        toast("Tracking link shared");
        return;
      } catch {
        // Fall through to sheet if user cancelled or unsupported
      }
    }
    setShareSheet({ url, expiresAt: res.data.expiresAt });
  }

  async function handleInvoiceClick() {
    setBusyKey("invoice");
    const res = await downloadOrderBlobApi(
      `/api/v1/orders/${encodeURIComponent(orderId)}/invoice.pdf`,
      `${orderId}-invoice.pdf`
    );
    setBusyKey(null);
    if (res.ok) toast("Invoice PDF downloaded");
    else toast(res.message);
  }

  function handleChangeClick() {
    if (actions.change.isSubscription || actions.cancel.isSubscription) {
      navigate("/account/subscriptions");
      return;
    }
    setAddrSupportHint(false);
    setChangeOpen(true);
  }

  const cancelOutcomeText = (() => {
    if (!order) return "";
    const total = formatINR(order.charges.total);
    if (order.payment.method === "cod") return "Nothing to pay.";
    if (order.payment.method === "wallet") return `${total} back to your wallet now.`;
    return `${total} refunded to your original payment method in 5–7 days.`;
  })();

  const visibleHelpChips = HELP_CHIPS.filter((c) => {
    if (c.id === "fresh") {
      return Boolean(order?.lines.some((l) => l.productId?.includes("FOOD") || true));
    }
    if (c.id === "change" || c.id === "cancel") {
      return changeAllowed;
    }
    return true;
  });

  async function handleHelpSubmit() {
    const chip = HELP_CHIPS.find((c) => c.id === helpChipId);
    if (!chip) return;
    if (chip.direct === "timeline") {
      setHelpOpen(false);
      onScrollToTimeline?.();
      toast("Showing live timeline");
      return;
    }
    if (chip.direct === "change" && changeAllowed) {
      setHelpOpen(false);
      handleChangeClick();
      return;
    }
    if (!helpMessage.trim() || helpMessage.trim().length < 2) {
      toast("Please add a short note describing the issue");
      return;
    }
    setBusyKey("help");
    const res = await createSupportCaseApi({
      orderCode: orderId,
      category: chip.category ?? "other",
      message: `${chip.label}: ${helpMessage.trim()}`,
      photoObjectKey: helpPhotoKey,
    });
    setBusyKey(null);
    if (!res.ok) {
      toast(res.error.message || "Could not submit complaint");
      return;
    }
    setHelpOpen(false);
    setHelpMessage("");
    setHelpPhotoKey(undefined);
    if (res.data.duplicate) {
      toast(`Opened existing complaint ${res.data.caseCode}`);
    } else {
      toast(`Complaint ${res.data.caseCode} submitted`);
    }
  }

  return (
    <>
      <section
        aria-label="Order actions"
        className="grid grid-cols-2 gap-2.5 lg:grid-cols-6"
        data-testid="order-actions-bar"
      >
        {/* 0. Edit order (5-minute window) */}
        {editAction && (
          <div className="flex flex-col">
            <button
              type="button"
              disabled={!editAction.allowed}
              aria-label="Edit your order"
              onClick={() => setEditOpen(true)}
              className={`${btn("primary", "sm", "w-full justify-center text-xs")} min-h-[44px] disabled:opacity-50`}
            >
              <span>Edit order</span>
              {editAction.allowed && editAction.until && (
                <span
                  aria-live="off"
                  className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] font-bold"
                >
                  {formatCountdown(editAction.until, editSecondsLeft)}
                  {editSecondsLeft !== null && editSecondsLeft < 600 ? " left" : ""}
                </span>
              )}
            </button>
            {!editAction.allowed && editAction.reason && (
              <span className="mt-1 text-center text-[10px] text-muted">
                {editAction.reason}{" "}
                <button
                  type="button"
                  onClick={() => setHelpOpen(true)}
                  className="font-bold text-[#085A2E] underline"
                >
                  Need help
                </button>
              </span>
            )}
          </div>
        )}

        {/* 1. Add to calendar */}
        <div className="relative flex flex-col">
          <button
            type="button"
            disabled={!actions.calendar.allowed || busyKey === "calendar"}
            aria-label="Add delivery to calendar"
            onClick={() => setCalendarMenuOpen((v) => !v)}
            className={`${btn("secondary", "sm", "w-full justify-center text-xs")} min-h-[44px] disabled:opacity-50`}
          >
            {busyKey === "calendar" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Calendar className="h-4 w-4" />
            )}
            <span>Add to calendar</span>
          </button>
          {!actions.calendar.allowed && actions.calendar.reason && (
            <span className="mt-1 text-center text-[10px] text-muted">{actions.calendar.reason}</span>
          )}
          {calendarMenuOpen && actions.calendar.allowed && (
            <div className="absolute left-0 right-0 top-12 z-20 rounded-2xl border border-stone-200 bg-white p-1.5 shadow-lg space-y-1">
              {order && (
                <a
                  href={buildGoogleCalendarUrl(order)}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setCalendarMenuOpen(false)}
                  className="flex min-h-[40px] items-center justify-between rounded-xl px-3 text-xs font-semibold text-ink hover:bg-stone-50"
                >
                  <span>Google Calendar</span>
                  <ExternalLink className="h-3.5 w-3.5 text-muted" />
                </a>
              )}
              <button
                type="button"
                onClick={() => void handleIcsDownload()}
                className="flex min-h-[40px] w-full items-center justify-between rounded-xl px-3 text-left text-xs font-semibold text-ink hover:bg-stone-50"
              >
                <span>Apple / Outlook (.ics)</span>
                <Download className="h-3.5 w-3.5 text-muted" />
              </button>
            </div>
          )}
        </div>

        {/* 2. Share tracking */}
        <div className="flex flex-col">
          <button
            type="button"
            disabled={!actions.share.allowed || busyKey === "share"}
            aria-label="Share live tracking link"
            onClick={() => void handleShareClick()}
            className={`${btn("secondary", "sm", "w-full justify-center text-xs")} min-h-[44px] disabled:opacity-50`}
          >
            {busyKey === "share" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Share2 className="h-4 w-4" />
            )}
            <span>Share tracking</span>
          </button>
          {!actions.share.allowed && actions.share.reason && (
            <span className="mt-1 text-center text-[10px] text-muted">{actions.share.reason}</span>
          )}
        </div>

        {/* 3. Change / cancel */}
        <div className="flex flex-col">
          <button
            type="button"
            disabled={!changeAllowed}
            aria-label="Change slot, address, or cancel order"
            onClick={handleChangeClick}
            className={`${btn("secondary", "sm", "w-full justify-center text-xs")} min-h-[44px] disabled:opacity-50`}
          >
            <Truck className="h-4 w-4" />
            <span>Change / cancel</span>
          </button>
          {!changeAllowed && (actions.change.reason || actions.cancel.reason) && (
            <span className="mt-1 text-center text-[10px] text-muted">
              {actions.change.reason ?? actions.cancel.reason}
              {actions.change.reason?.includes("contact us") && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={() => setHelpOpen(true)}
                    className="font-bold text-[#085A2E] underline"
                  >
                    Need help
                  </button>
                </>
              )}
            </span>
          )}
        </div>

        {/* 4. Invoice PDF */}
        <div className="flex flex-col">
          <button
            type="button"
            disabled={!actions.invoice.allowed || busyKey === "invoice"}
            aria-label="Download GST invoice PDF"
            onClick={() => void handleInvoiceClick()}
            className={`${btn("secondary", "sm", "w-full justify-center text-xs")} min-h-[44px] disabled:opacity-50`}
          >
            {busyKey === "invoice" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            <span>Invoice PDF</span>
          </button>
          {!actions.invoice.allowed && actions.invoice.reason && (
            <span className="mt-1 text-center text-[10px] text-muted">{actions.invoice.reason}</span>
          )}
        </div>

        {/* 5. Need help */}
        <div className="col-span-2 flex flex-col lg:col-span-1">
          <button
            type="button"
            disabled={!actions.help.allowed}
            aria-label="Get help with this order"
            onClick={() => setHelpOpen(true)}
            className={`${btn("secondary", "sm", "w-full justify-center text-xs")} min-h-[44px] disabled:opacity-50`}
          >
            <HelpCircle className="h-4 w-4" />
            <span>Need help</span>
          </button>
        </div>
      </section>

      <EditOrderSheet
        orderId={orderId}
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onUpdated={onUpdated}
        onHelp={() => setHelpOpen(true)}
      />

      {/* Share Tracking Sheet */}
      {shareSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-label="Share tracking link"
        >
          <div className="w-full max-w-md rounded-3xl bg-white p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-ink">Share live tracking</h3>
              <button type="button" onClick={() => setShareSheet(null)} aria-label="Close">
                <X className="h-5 w-5 text-muted" />
              </button>
            </div>
            <p className="text-xs text-muted">
              Anyone with this link can see live status and ETA for <strong>{orderId}</strong>. Address, phone, and prices are hidden.
            </p>
            <div className="flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2">
              <input
                readOnly
                value={shareSheet.url}
                aria-label="Tracking URL"
                className="flex-1 bg-transparent font-mono text-xs text-ink outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard?.writeText(shareSheet.url);
                  setCopiedUrl(true);
                  toast("Tracking link copied");
                  window.setTimeout(() => setCopiedUrl(false), 2000);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[#085A2E] px-2.5 py-1.5 text-xs font-bold text-white"
              >
                {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedUrl ? "Copied" : "Copy"}</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`Track my HyperMart order ${orderId}: ${shareSheet.url}`)}`}
                target="_blank"
                rel="noreferrer"
                className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-center text-xs font-bold text-white hover:bg-emerald-700"
              >
                Share on WhatsApp
              </a>
              <button
                type="button"
                onClick={async () => {
                  const r = await revokeOrderShareLinkApi(orderId);
                  if (r.ok) {
                    toast("Tracking link stopped");
                    setShareSheet(null);
                  } else {
                    toast(r.error.message);
                  }
                }}
                className="rounded-xl border border-rose-300 px-3 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-50"
              >
                Stop sharing
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Change / Cancel Bottom Sheet */}
      {changeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-label="Change or cancel order"
        >
          <div className="w-full max-w-lg rounded-3xl bg-white p-5 space-y-4 shadow-xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-ink">Manage order {orderId}</h3>
              <button type="button" onClick={() => setChangeOpen(false)} aria-label="Close">
                <X className="h-5 w-5 text-muted" />
              </button>
            </div>

            <div className="flex gap-2 border-b border-stone-100 pb-2">
              {actions.change.allowed && (
                <>
                  <button
                    type="button"
                    onClick={() => setChangeTab("slot")}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                      changeTab === "slot" ? "bg-[#085A2E] text-white" : "bg-stone-100 text-ink"
                    }`}
                  >
                    Change slot
                  </button>
                  <button
                    type="button"
                    onClick={() => setChangeTab("address")}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                      changeTab === "address" ? "bg-[#085A2E] text-white" : "bg-stone-100 text-ink"
                    }`}
                  >
                    Change address
                  </button>
                </>
              )}
              {actions.cancel.allowed && (
                <button
                  type="button"
                  onClick={() => setChangeTab("cancel")}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                    changeTab === "cancel" ? "bg-rose-700 text-white" : "bg-stone-100 text-rose-700"
                  }`}
                >
                  Cancel order
                </button>
              )}
            </div>

            {changeTab === "slot" && actions.change.allowed && (
              <div className="space-y-3">
                <div className="flex gap-2 overflow-x-auto">
                  {slotsByDay.map((d, idx) => (
                    <button
                      key={d.date}
                      type="button"
                      onClick={() => {
                        setSelectedSlotDate(d.date);
                        if (d.slots[0]) setSelectedSlotCode(d.slots[0].id);
                      }}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-bold shrink-0 ${
                        selectedSlotDate === d.date
                          ? "border-[#085A2E] bg-[#F0F8EC] text-[#085A2E]"
                          : "border-stone-200 text-muted"
                      }`}
                    >
                      {idx === 0 ? "Today" : idx === 1 ? "Tomorrow" : formatDay(d.date)}
                    </button>
                  ))}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(slotsByDay.find((d) => d.date === selectedSlotDate)?.slots ?? []).map((sl) => (
                    <button
                      key={sl.id}
                      type="button"
                      onClick={() => setSelectedSlotCode(sl.id)}
                      className={`rounded-xl border px-3 py-2 text-left text-xs font-semibold ${
                        selectedSlotCode === sl.id
                          ? "border-[#085A2E] bg-[#F0F8EC] text-[#085A2E]"
                          : "border-stone-200 text-ink"
                      }`}
                    >
                      {sl.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={!selectedSlotDate || !selectedSlotCode || busyKey === "slot"}
                  onClick={async () => {
                    setBusyKey("slot");
                    const res = await changeOrderSlotApi(orderId, {
                      slotDate: selectedSlotDate,
                      slotCode: selectedSlotCode,
                    });
                    setBusyKey(null);
                    if (!res.ok) {
                      toast(res.error.message || "Could not update slot");
                      return;
                    }
                    toast(`Slot updated to ${res.data.slotLabel}`);
                    setChangeOpen(false);
                    onUpdated?.();
                  }}
                  className="w-full rounded-xl bg-[#085A2E] py-2.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  {busyKey === "slot" ? "Updating slot..." : "Confirm new slot"}
                </button>
              </div>
            )}

            {changeTab === "address" && actions.change.allowed && (
              <div className="space-y-3">
                {addresses.map((a) => (
                  <label
                    key={a.id}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs cursor-pointer ${
                      selectedAddrId === a.id
                        ? "border-[#085A2E] bg-[#F0F8EC]"
                        : "border-stone-200"
                    }`}
                  >
                    <input
                      type="radio"
                      name="change-addr"
                      checked={selectedAddrId === a.id}
                      onChange={() => setSelectedAddrId(a.id)}
                      className="mt-0.5"
                    />
                    <div>
                      <strong className="text-ink flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-[#085A2E]" />
                        {a.label} ({a.pincode})
                      </strong>
                      <div className="text-muted">
                        {a.line1}, {a.area}, {a.city}
                      </div>
                    </div>
                  </label>
                ))}
                {addrSupportHint && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-center justify-between gap-2">
                    <span>Please contact support to change to this address.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setChangeOpen(false);
                        setHelpOpen(true);
                      }}
                      className="font-bold text-[#085A2E] underline shrink-0"
                    >
                      Need help
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  disabled={!selectedAddrId || busyKey === "addr"}
                  onClick={async () => {
                    setBusyKey("addr");
                    setAddrSupportHint(false);
                    const res = await changeOrderAddressApi(orderId, selectedAddrId);
                    setBusyKey(null);
                    if (!res.ok) {
                      if (res.error.code === "ADDRESS_CHANGE_REQUIRES_SUPPORT") {
                        setAddrSupportHint(true);
                      }
                      toast(res.error.message || "Could not change address");
                      return;
                    }
                    toast("Delivery address updated");
                    setChangeOpen(false);
                    onUpdated?.();
                  }}
                  className="w-full rounded-xl bg-[#085A2E] py-2.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  {busyKey === "addr" ? "Updating address..." : "Confirm new address"}
                </button>
              </div>
            )}

            {changeTab === "cancel" && actions.cancel.allowed && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {CANCEL_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setCancelReason(r)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                        cancelReason === r
                          ? "border-rose-700 bg-rose-50 text-rose-800"
                          : "border-stone-200 text-ink"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <input
                  value={cancelNote}
                  onChange={(e) => setCancelNote(e.target.value)}
                  placeholder="Optional note..."
                  className="h-9 w-full rounded-xl border border-stone-200 px-3 text-xs"
                />
                {cancelOutcomeText && (
                  <div className="rounded-xl bg-stone-50 p-3 text-xs text-ink">
                    <strong>Money outcome:</strong> {cancelOutcomeText}
                  </div>
                )}
                <button
                  type="button"
                  disabled={busyKey === "cancel"}
                  onClick={async () => {
                    setBusyKey("cancel");
                    const fullReason = cancelNote.trim()
                      ? `${cancelReason}: ${cancelNote.trim()}`
                      : cancelReason;
                    const res = await cancelOrderV2Api(orderId, fullReason);
                    setBusyKey(null);
                    if (!res.ok) {
                      toast(res.error.message || "Could not cancel order");
                      return;
                    }
                    toast("Order cancelled");
                    setChangeOpen(false);
                    onUpdated?.();
                  }}
                  className="w-full rounded-xl bg-rose-700 py-2.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  {busyKey === "cancel" ? "Cancelling..." : "Confirm cancellation"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Need Help Sheet */}
      {helpOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-label="Need help with order"
        >
          <div className="w-full max-w-lg rounded-3xl bg-white p-5 space-y-4 shadow-xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-ink">Need help with {orderId}?</h3>
                <p className="text-[11px] text-muted">Usually replies in 15 min</p>
              </div>
              <button type="button" onClick={() => setHelpOpen(false)} aria-label="Close">
                <X className="h-5 w-5 text-muted" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {visibleHelpChips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setHelpChipId(chip.id)}
                  className={`rounded-xl border px-2.5 py-1.5 text-xs font-semibold ${
                    helpChipId === chip.id
                      ? "border-[#085A2E] bg-[#F0F8EC] text-[#085A2E]"
                      : "border-stone-200 text-ink"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {HELP_CHIPS.find((c) => c.id === helpChipId)?.direct !== "timeline" && (
              <>
                <textarea
                  rows={3}
                  value={helpMessage}
                  onChange={(e) => setHelpMessage(e.target.value)}
                  placeholder="Tell us what happened..."
                  className="w-full rounded-xl border border-stone-200 p-3 text-xs"
                />
                <label className="block text-xs font-semibold text-muted">
                  Optional photo
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setHelpPhotoUploading(true);
                      const up = await uploadImageApi("support-photo", f);
                      setHelpPhotoUploading(false);
                      if (up.ok) setHelpPhotoKey(up.data.objectKey);
                      else toast(up.error.message);
                    }}
                    className="mt-1 block text-xs"
                  />
                </label>
              </>
            )}

            <div className="flex items-center justify-between gap-2">
              <Link to="/help" className="text-xs font-bold text-[#085A2E] underline">
                My complaints
              </Link>
              <button
                type="button"
                disabled={busyKey === "help" || helpPhotoUploading}
                onClick={() => void handleHelpSubmit()}
                className="rounded-xl bg-[#085A2E] px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50"
              >
                {busyKey === "help" ? "Submitting..." : "Continue"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
