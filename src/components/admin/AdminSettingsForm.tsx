import { useState, type ReactNode } from "react";
import { Save } from "lucide-react";
import { saveSettingApi } from "@/lib/api/adminSettings";
import { describeApiError, useAdminResource, type AdminSettings } from "@/lib/api/adminSync";
import { AdminLoadState } from "./AdminLoadState";

const INPUT = "w-full p-2.5 rounded-xl bg-[#F7F7F0] border border-[#E1E8E1] text-xs font-mono font-bold text-[#202A25] focus:outline-none focus:border-[#07563B]";
const toRupees = (paise: unknown) => (typeof paise === "number" ? String(paise / 100) : "");
const toPaise = (rupees: string) => Math.round(Number(rupees) * 100);

/** One settings group: its fields, a reason (audited by the backend) and its own Save. */
function Group({
  settingKey,
  title,
  hint,
  build,
  children,
}: {
  settingKey: string;
  title: string;
  hint: string;
  /** The full value to store for this key. */
  build: () => unknown;
  children: ReactNode;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async () => {
    setMsg(null);
    if (reason.trim().length < 3) return setMsg({ ok: false, text: "Enter a reason (at least 3 characters)." });
    setBusy(true);
    const res = await saveSettingApi(settingKey, build(), reason.trim());
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: "Saved. It applies to the storefront right away." } : { ok: false, text: describeApiError(res.error) });
    if (res.ok) setReason("");
  };
  return (
    <section className="space-y-3 rounded-xl border border-[#E1E8E1] p-4" data-testid={`setting-${settingKey}`}>
      <div>
        <h4 className="text-sm font-bold text-[#202A25]">{title}</h4>
        <p className="text-[11px] text-[#6B756F]">{hint}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
      <div className="flex flex-wrap items-end gap-2 border-t border-[#E1E8E1] pt-3">
        <label className="min-w-[12rem] flex-1">
          <span className="mb-1 block font-bold text-[#202A25]">Reason for this change</span>
          <input aria-label={`Reason for ${title}`} value={reason} onChange={(e) => setReason(e.target.value)} className={INPUT} />
        </label>
        <button
          type="button"
          disabled={busy}
          onClick={() => void save()}
          className="px-4 py-2.5 rounded-xl bg-[#07563B] text-white font-bold text-xs hover:bg-[#06452F] flex items-center gap-1.5 shadow-xs transition-colors disabled:opacity-60"
        >
          <Save className="w-3.5 h-3.5" />
          Save {title}
        </button>
      </div>
      {msg && (
        <p role={msg.ok ? "status" : "alert"} data-testid={`setting-msg-${settingKey}`} className={msg.ok ? "font-semibold text-emerald-800" : "font-semibold text-rose-700"}>
          {msg.text}
        </p>
      )}
    </section>
  );
}

function Num({ label, value, onChange, suffix }: { label: string; value: string; onChange: (v: string) => void; suffix?: string }) {
  return (
    <label className="block space-y-1">
      <span className="font-bold text-[#202A25]">{label}{suffix ? ` (${suffix})` : ""}</span>
      <input aria-label={label} type="number" value={value} onChange={(e) => onChange(e.target.value)} className={INPUT} />
    </label>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between rounded-xl border border-[#E1E8E1] bg-[#F7F7F0] p-3">
      <span className="font-bold text-[#202A25]">{label}</span>
      <input aria-label={label} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 rounded border-[#E1E8E1]" />
    </label>
  );
}

function DeliveryGroup({ s }: { s: AdminSettings }) {
  const r = s.deliveryRules;
  const [free, setFree] = useState(toRupees(r.freeDeliveryThresholdPaise));
  const [member, setMember] = useState(toRupees(r.memberFreeDeliveryThresholdPaise));
  const [small, setSmall] = useState(toRupees(r.smallOrderMinimumPaise));
  return (
    <Group
      settingKey="deliveryRules"
      title="Delivery fees"
      hint="Free-delivery thresholds and the smallest order we deliver."
      build={() => ({ ...r, freeDeliveryThresholdPaise: toPaise(free), memberFreeDeliveryThresholdPaise: toPaise(member), smallOrderMinimumPaise: toPaise(small) })}
    >
      <Num label="Free delivery threshold" suffix="₹" value={free} onChange={setFree} />
      <Num label="Member free delivery threshold" suffix="₹" value={member} onChange={setMember} />
      <Num label="Small order minimum" suffix="₹" value={small} onChange={setSmall} />
    </Group>
  );
}

function CodGroup({ s }: { s: AdminSettings }) {
  const r = s.codRules;
  const [enabled, setEnabled] = useState(r.enabled !== false);
  const [fee, setFee] = useState(toRupees(r.feePaise));
  const [limit, setLimit] = useState(toRupees(r.maxOrderValuePaise));
  return (
    <Group
      settingKey="codRules"
      title="Cash on delivery"
      hint="COD fee and an optional order-value limit. Leave the limit empty for no limit."
      build={() => ({ ...r, enabled, feePaise: toPaise(fee), maxOrderValuePaise: limit.trim() === "" ? null : toPaise(limit) })}
    >
      <Check label="COD enabled" checked={enabled} onChange={setEnabled} />
      <Num label="COD fee" suffix="₹" value={fee} onChange={setFee} />
      <Num label="COD order limit" suffix="₹, empty = none" value={limit} onChange={setLimit} />
    </Group>
  );
}

function ReturnGroup({ s }: { s: AdminSettings }) {
  const r = s.returnWindowsDays;
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(Object.entries(r).map(([k, n]) => [k, String(n)])));
  return (
    <Group
      settingKey="returnWindowsDays"
      title="Return windows"
      hint="Days after delivery in which a customer can request a return, per department."
      build={() => Object.fromEntries(Object.entries(v).map(([k, n]) => [k, Number(n)]))}
    >
      {Object.keys(v).map((k) => (
        <Num key={k} label={`Return window: ${k}`} suffix="days" value={v[k]} onChange={(x) => setV((o) => ({ ...o, [k]: x }))} />
      ))}
    </Group>
  );
}

const STAGES: Array<[string, string]> = [
  ["placed", "Placed"],
  ["confirmed", "Confirmed"],
  ["on_hold", "On hold"],
];

function CancelGroup({ s }: { s: AdminSettings }) {
  const [on, setOn] = useState<string[]>(s.cancellationRules.customerCancelStatuses);
  return (
    <Group
      settingKey="cancellationRules"
      title="Customer cancellation"
      hint="Order stages in which the customer can still cancel. After release to the warehouse they cannot."
      build={() => ({ customerCancelStatuses: on })}
    >
      {STAGES.map(([code, label]) => (
        <Check key={code} label={`Customer can cancel when ${label}`} checked={on.includes(code)} onChange={(c) => setOn((o) => (c ? [...o, code] : o.filter((x) => x !== code)))} />
      ))}
    </Group>
  );
}

function InventoryGroup({ s }: { s: AdminSettings }) {
  const r = s.inventoryRules;
  const [days, setDays] = useState(String(r.nearExpiryThresholdDays ?? 7));
  return (
    <Group settingKey="inventoryRules" title="Inventory" hint="When stock counts as near expiry." build={() => ({ ...r, nearExpiryThresholdDays: Number(days) })}>
      <Num label="Near-expiry threshold" suffix="days" value={days} onChange={setDays} />
    </Group>
  );
}

function PricingGroup({ s }: { s: AdminSettings }) {
  const r = s.pricingRules;
  const [on, setOn] = useState(Boolean(r.priceApprovalEnabled));
  const [pct, setPct] = useState(String(r.priceChangeApprovalThresholdPct ?? 30));
  return (
    <Group
      settingKey="pricingRules"
      title="Price approval"
      hint="When on, a price change bigger than the threshold needs approval and is not applied."
      build={() => ({ ...r, priceApprovalEnabled: on, priceChangeApprovalThresholdPct: Number(pct) })}
    >
      <Check label="Price approval required" checked={on} onChange={setOn} />
      <Num label="Approval threshold" suffix="% change" value={pct} onChange={setPct} />
    </Group>
  );
}

function QuietGroup({ s }: { s: AdminSettings }) {
  const r = s.notificationRules;
  const [start, setStart] = useState(String(r.quietHoursStartHour));
  const [end, setEnd] = useState(String(r.quietHoursEndHour));
  return (
    <Group
      settingKey="notificationRules"
      title="Quiet hours"
      hint="Non-urgent customer SMS and email wait until the quiet hours end (IST, 0–23)."
      build={() => ({ quietHoursStartHour: Number(start), quietHoursEndHour: Number(end) })}
    >
      <Num label="Quiet hours start" suffix="IST hour" value={start} onChange={setStart} />
      <Num label="Quiet hours end" suffix="IST hour" value={end} onChange={setEnd} />
    </Group>
  );
}

function FinanceGroup({ s }: { s: AdminSettings }) {
  const [on, setOn] = useState(Boolean(s["finance.require_different_approver"]));
  return (
    <Group
      settingKey="finance.require_different_approver"
      title="Finance approvals"
      hint="When on, the person who approves a refund cannot be the one who releases it."
      build={() => on}
    >
      <Check label="Approver and releaser must differ" checked={on} onChange={setOn} />
    </Group>
  );
}

function OrderEditGroup({ s }: { s: AdminSettings }) {
  const raw = s as unknown as Record<string, Record<string, unknown> | undefined>;
  const e = raw.orderEdit ?? {};
  const [win, setWin] = useState(String(e.windowMinutes ?? 5));
  const [prepaid, setPrepaid] = useState(String(e.addItemsPrepaidMinutes ?? 90));
  const [cod, setCod] = useState(String(e.addItemsCodMinutes ?? 5));
  const [extra, setExtra] = useState(String(e.extraPaymentMinutes ?? 10));
  return (
    <Group
      settingKey="orderEdit"
      title="Order edits"
      hint="How long customers can edit, cancel or add items to an order (before picking starts)."
      build={() => ({
        windowMinutes: Number(win),
        addItemsPrepaidMinutes: Number(prepaid),
        addItemsCodMinutes: Number(cod),
        extraPaymentMinutes: Number(extra),
      })}
    >
      <Num label="Edit / cancel / slot / address window" suffix="minutes" value={win} onChange={setWin} />
      <Num label="Add items window, prepaid" suffix="minutes" value={prepaid} onChange={setPrepaid} />
      <Num label="Add items window, COD" suffix="minutes" value={cod} onChange={setCod} />
      <Num label="Time to pay an extra amount" suffix="minutes" value={extra} onChange={setExtra} />
    </Group>
  );
}

function SubstitutionGroup({ s }: { s: AdminSettings }) {
  const raw = s as unknown as Record<string, Record<string, unknown> | undefined>;
  const e = raw.substitution ?? {};
  const [reply, setReply] = useState(String(e.replyMinutes ?? 10));
  const [band, setBand] = useState(String(e.priceBandPct ?? 15));
  const [count, setCount] = useState(String(e.candidates ?? 3));
  const [pref, setPref] = useState(String(e.defaultPref ?? "remove_refund"));
  return (
    <Group
      settingKey="substitution"
      title="Substitutions"
      hint="Live swap timer, how many swaps to offer, price band and the default choice."
      build={() => ({
        replyMinutes: Number(reply),
        priceBandPct: Number(band),
        candidates: Number(count),
        defaultPref: pref,
      })}
    >
      <Num label="Customer reply time" suffix="minutes" value={reply} onChange={setReply} />
      <Num label="Swap price band" suffix="± %" value={band} onChange={setBand} />
      <Num label="Swaps to offer" value={count} onChange={setCount} />
      <label className="block space-y-1">
        <span className="font-bold text-[#202A25]">Default if customer does not choose</span>
        <select aria-label="Default substitution preference" value={pref} onChange={(ev) => setPref(ev.target.value)} className={INPUT}>
          <option value="remove_refund">Remove &amp; refund</option>
          <option value="best_match">Best match</option>
          <option value="call_me">Call me</option>
        </select>
      </label>
    </Group>
  );
}

function ReturnsGroup({ s }: { s: AdminSettings }) {
  const raw = s as unknown as Record<string, Record<string, unknown> | undefined>;
  const e = raw.returns ?? {};
  const [photoAbove, setPhotoAbove] = useState(toRupees(e.photoRequiredAbovePaise ?? 200000));
  const [sla, setSla] = useState(String(e.qcSlaHours ?? 48));
  const [ttl, setTtl] = useState(String(e.pickupCodeTtlHours ?? 72));
  const [maxPhotos, setMaxPhotos] = useState(String(e.maxPhotos ?? 5));
  return (
    <Group
      settingKey="returns"
      title="Returns"
      hint="Photo rule, warehouse QC time limit, pickup code validity and photo count."
      build={() => ({
        photoRequiredAbovePaise: Math.round(Number(photoAbove) * 100),
        qcSlaHours: Number(sla),
        pickupCodeTtlHours: Number(ttl),
        maxPhotos: Number(maxPhotos),
      })}
    >
      <Num label="Photos always needed above" suffix="₹" value={photoAbove} onChange={setPhotoAbove} />
      <Num label="QC time limit" suffix="hours" value={sla} onChange={setSla} />
      <Num label="Pickup code valid for" suffix="hours" value={ttl} onChange={setTtl} />
      <Num label="Max photos per item" value={maxPhotos} onChange={setMaxPhotos} />
    </Group>
  );
}

function CompatGroup({ s }: { s: AdminSettings }) {
  const raw = s as unknown as Record<string, Record<string, unknown> | undefined>;
  const e = raw.compat ?? {};
  const [cats, setCats] = useState(
    Array.isArray(e.categories) ? (e.categories as string[]).join(", ") : "phone_cover, screen_guard, charger, cable, earphones, laptop_sleeve, smartwatch_strap"
  );
  const [max, setMax] = useState(String(e.maxDevicesPerCustomer ?? 5));
  return (
    <Group
      settingKey="compat"
      title="Accessory fit"
      hint="Which product types use fit checks, and how many devices a customer can save."
      build={() => ({
        categories: cats.split(",").map((c) => c.trim()).filter(Boolean),
        maxDevicesPerCustomer: Number(max),
      })}
    >
      <label className="block space-y-1">
        <span className="font-bold text-[#202A25]">Accessory types (comma separated)</span>
        <input aria-label="Accessory types" value={cats} onChange={(ev) => setCats(ev.target.value)} className={INPUT} />
      </label>
      <Num label="Devices per customer" value={max} onChange={setMax} />
    </Group>
  );
}

function SubscriptionGroup({ s }: { s: AdminSettings }) {
  const raw = s as unknown as Record<string, unknown>;
  const [cutoff, setCutoff] = useState(String(raw["subscription.cutoffTime"] ?? "22:00"));
  const [capacity, setCapacity] = useState(String(raw["subscription.slotCapacity"] ?? 200));
  const [minWallet, setMinWallet] = useState(toRupees(raw["subscription.minWalletPaise"] ?? 10000));
  const [freeAbove, setFreeAbove] = useState(toRupees(raw["subscription.freeDeliveryAbovePaise"] ?? 0));
  const [fee, setFee] = useState(toRupees(raw["subscription.deliveryFeePaise"] ?? 0));
  const [smartFails, setSmartFails] = useState(String(raw["subscription.smartPauseFailures"] ?? 2));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const saveAll = async () => {
    setMsg(null);
    if (reason.trim().length < 3) {
      setMsg({ ok: false, text: "Enter a reason (at least 3 characters)." });
      return;
    }
    setBusy(true);
    const updates: Array<[string, unknown]> = [
      ["subscription.cutoffTime", cutoff.trim() || "22:00"],
      ["subscription.slotCapacity", Number(capacity) || 200],
      ["subscription.minWalletPaise", toPaise(minWallet || "100")],
      ["subscription.freeDeliveryAbovePaise", toPaise(freeAbove || "0")],
      ["subscription.deliveryFeePaise", toPaise(fee || "0")],
      ["subscription.smartPauseFailures", Number(smartFails) || 2],
    ];
    for (const [k, v] of updates) {
      const res = await saveSettingApi(k, v, reason.trim());
      if (!res.ok) {
        setBusy(false);
        setMsg({ ok: false, text: describeApiError(res.error) });
        return;
      }
    }
    setBusy(false);
    setMsg({ ok: true, text: "Saved Morning Basket subscription settings." });
    setReason("");
  };

  return (
    <section className="space-y-3 rounded-xl border border-[#E1E8E1] p-4" data-testid="setting-subscription">
      <div>
        <h3 className="text-sm font-black text-[#202A25]">Morning Basket subscriptions</h3>
        <p className="text-xs text-[#616C65]">D-1 cutoff time (IST), 5–7 AM slot capacity, wallet minimum, and smart-pause threshold.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block space-y-1 text-xs">
          <span className="font-bold text-[#202A25]">Cutoff time (IST HH:MM)</span>
          <input aria-label="Subscription cutoff time" type="text" value={cutoff} onChange={(e) => setCutoff(e.target.value)} className={INPUT} />
        </label>
        <Num label="5–7 AM slot capacity" suffix="orders" value={capacity} onChange={setCapacity} />
        <Num label="Min wallet balance" suffix="₹" value={minWallet} onChange={setMinWallet} />
        <Num label="Free delivery above" suffix="₹" value={freeAbove} onChange={setFreeAbove} />
        <Num label="Subscription delivery fee" suffix="₹" value={fee} onChange={setFee} />
        <Num label="Smart-pause after failures" suffix="days" value={smartFails} onChange={setSmartFails} />
      </div>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <input
          aria-label="Reason for Morning Basket settings"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Reason for this change (audited)…"
          className="h-9 flex-1 min-w-[200px] rounded-xl border border-[#E1E8E1] bg-white px-3 text-xs"
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void saveAll()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#07563B] px-4 text-xs font-bold text-white hover:bg-[#05442E] disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" /> Save
        </button>
      </div>
      {msg && (
        <p className={`text-xs font-semibold ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.text}</p>
      )}
    </section>
  );
}

/** Backend-driven rules. Shown in api mode in place of the local-only form. */
export function AdminSettingsForm() {
  const res = useAdminResource("settings");
  const s = res.data;
  return (
    <div className="space-y-4" data-testid="backend-settings">
      <AdminLoadState resources={[res]} what="settings" />
      {s && (
        <>
          <DeliveryGroup s={s} />
          <CodGroup s={s} />
          <ReturnGroup s={s} />
          <CancelGroup s={s} />
          <InventoryGroup s={s} />
          <PricingGroup s={s} />
          <QuietGroup s={s} />
          <FinanceGroup s={s} />
          <OrderEditGroup s={s} />
          <SubstitutionGroup s={s} />
          <ReturnsGroup s={s} />
          <CompatGroup s={s} />
          <SubscriptionGroup s={s} />
        </>
      )}
    </div>
  );
}
