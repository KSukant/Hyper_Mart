import { useEffect, useState } from "react";
import { Calendar, Check, Minus, Plus, Wallet, X } from "lucide-react";
import { btn, toast } from "@/components/ui/primitives";
import { formatINR } from "@/lib/format";
import {
  addSubscriptionItemApi,
  createSubscriptionApi,
  fetchMySubscriptionsApi,
  fetchMyWalletApi,
} from "@/lib/api/subscriptions";
import { fetchAddressesApi } from "@/lib/api/customer";
import { useAuth } from "@/store";
import { useSignInModal } from "@/store/signInModal";

const WEEKDAYS = [
  { key: "mon", label: "Mon" },
  { key: "tue", label: "Tue" },
  { key: "wed", label: "Wed" },
  { key: "thu", label: "Thu" },
  { key: "fri", label: "Fri" },
  { key: "sat", label: "Sat" },
  { key: "sun", label: "Sun" },
] as const;

export function SubscribeMorningSheet({
  open,
  onClose,
  skuCode,
  productName,
  unitPriceRs,
  isProduce,
}: {
  open: boolean;
  onClose: () => void;
  skuCode: string;
  productName: string;
  unitPriceRs: number;
  isProduce?: boolean;
}) {
  const customerId = useAuth((s) => s.customerId);
  const openSignIn = useSignInModal((s) => s.openSignInModal);
  const [sameEveryDay, setSameEveryDay] = useState(true);
  const [dailyQty, setDailyQty] = useState(1);
  const [byDay, setByDay] = useState<Record<string, number>>({
    mon: 1,
    tue: 1,
    wed: 1,
    thu: 1,
    fri: 1,
    sat: 1,
    sun: 1,
  });
  const [ripeness, setRipeness] = useState("ready_to_eat");
  const [walletRs, setWalletRs] = useState<number | null>(null);
  const [addressId, setAddressId] = useState<string>("");
  const [existingSubCode, setExistingSubCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !customerId) return;
    void Promise.all([
      fetchMyWalletApi(),
      fetchAddressesApi(),
      fetchMySubscriptionsApi(),
    ]).then(([w, a, s]) => {
      if (w.ok) setWalletRs(Math.round(w.data.balancePaise / 100));
      if (a.ok && a.data.length > 0) {
        const def = a.data.find((x) => x.isDefault) ?? a.data[0];
        setAddressId(def.id);
      }
      if (s.ok) {
        const active = s.data.subscriptions.find((x) => x.status === "active");
        if (active) setExistingSubCode(active.subscriptionCode);
      }
    });
  }, [open, customerId]);

  if (!open) return null;

  const pattern: Record<string, number> = sameEveryDay
    ? Object.fromEntries(WEEKDAYS.map((d) => [d.key, dailyQty]))
    : byDay;
  const weeklyUnits = Object.values(pattern).reduce((s, v) => s + v, 0);
  const weeklyRs = weeklyUnits * unitPriceRs;

  const handleSubmit = async () => {
    if (!customerId) {
      onClose();
      openSignIn({ reason: "Sign in to start your Morning Basket" });
      return;
    }
    if (!addressId) {
      toast("Please add a delivery address in Account first");
      return;
    }
    setBusy(true);
    const res = existingSubCode
      ? await addSubscriptionItemApi(existingSubCode, {
          skuCode,
          qtyByWeekday: pattern,
          ripenessPref: isProduce ? ripeness : undefined,
        })
      : await createSubscriptionApi({
          addressId,
          items: [
            {
              skuCode,
              qtyByWeekday: pattern,
              ripenessPref: isProduce ? ripeness : undefined,
            },
          ],
        });
    setBusy(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast("Added to your Morning Basket (5–7 AM)");
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Subscribe to Morning Basket"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 border-b border-stone-100 pb-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-emerald-700">
              Morning Basket · 5–7 AM
            </p>
            <h2 className="text-lg font-extrabold text-ink">{productName}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-2xl border border-stone-200 px-3.5 py-2 text-sm font-semibold text-ink">
            <span>Same every day</span>
            <input
              type="checkbox"
              checked={sameEveryDay}
              onChange={(e) => setSameEveryDay(e.target.checked)}
            />
          </label>

          {sameEveryDay ? (
            <div className="flex items-center justify-between rounded-2xl bg-stone-50 px-4 py-3">
              <span className="text-sm font-semibold text-ink">Daily quantity</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  aria-label="Decrease daily quantity"
                  onClick={() => setDailyQty((q) => Math.max(1, q - 1))}
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-stone-200 bg-white"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-6 text-center text-base font-bold">{dailyQty}</span>
                <button
                  type="button"
                  aria-label="Increase daily quantity"
                  onClick={() => setDailyQty((q) => Math.min(5, q + 1))}
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-stone-200 bg-white"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-1.5 text-center">
              {WEEKDAYS.map((d) => (
                <div key={d.key} className="rounded-xl border border-stone-200 p-1.5">
                  <span className="block text-[11px] font-bold text-muted">{d.label}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setByDay((prev) => ({
                        ...prev,
                        [d.key]: (prev[d.key] + 1) % 6,
                      }))
                    }
                    className="mt-1 flex h-11 w-full items-center justify-center rounded-lg bg-emerald-50 text-sm font-bold text-emerald-800"
                  >
                    {byDay[d.key]}
                  </button>
                </div>
              ))}
            </div>
          )}

          {isProduce && (
            <div>
              <label className="block text-xs font-semibold text-muted">Ripeness preference</label>
              <select
                value={ripeness}
                onChange={(e) => setRipeness(e.target.value)}
                className="mt-1 h-11 w-full rounded-xl border border-stone-200 px-3 text-sm"
              >
                <option value="ready_to_eat">Ready to eat</option>
                <option value="semi_ripe">Semi-ripe (lasts 2–3 days)</option>
              </select>
            </div>
          )}

          <div className="rounded-2xl bg-emerald-50 p-3.5 text-xs text-emerald-950">
            <p className="flex items-center gap-1.5 font-bold">
              <Calendar className="h-4 w-4 text-emerald-700" />
              ≈ {formatINR(weeklyRs)}/week · paid from wallet only on delivered days
            </p>
            {walletRs !== null && walletRs < unitPriceRs && (
              <p className="mt-1 flex items-center gap-1 font-semibold text-amber-800">
                <Wallet className="h-3.5 w-3.5" />
                Wallet is {formatINR(walletRs)} — top up at least {formatINR(Math.max(200, unitPriceRs - walletRs))} to start.
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={busy || weeklyUnits === 0}
            onClick={handleSubmit}
            className={`${btn("primary", "md", "w-full justify-center")} min-h-[44px]`}
          >
            <Check className="h-4 w-4" />
            {busy ? "Saving…" : "Start Morning Basket"}
          </button>
        </div>
      </div>
    </div>
  );
}
