import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  fetchActiveSubstitutionsApi,
  type ActiveSubstitution,
} from "@/lib/api/orderEdits";
import { connectCustomerSse } from "@/lib/api/notifications";
import { formatClock, useSecondsLeft } from "@/lib/useCountdown";
import { useAuth } from "@/store";
import { SubstitutionCard } from "./SubstitutionCard";

/** Active requests for the signed-in customer: polled every 30 s and pushed over SSE. */
export function useActiveSubstitutions(): {
  items: ActiveSubstitution[];
  refresh: () => void;
} {
  const customerId = useAuth((s) => s.customerId);
  const [items, setItems] = useState<ActiveSubstitution[]>([]);
  const refresh = useCallback(() => {
    if (!customerId) {
      setItems([]);
      return;
    }
    void fetchActiveSubstitutionsApi().then((r) => {
      if (r.ok) setItems(r.data);
    });
  }, [customerId]);

  useEffect(() => {
    refresh();
    if (!customerId) return;
    const poll = window.setInterval(refresh, 30_000);
    const off = connectCustomerSse((name) => {
      if (name === "substitution" || name === "reconnect") refresh();
    });
    return () => {
      window.clearInterval(poll);
      off();
    };
  }, [customerId, refresh]);
  return { items, refresh };
}

function BannerBar({ req, onOpen }: { req: ActiveSubstitution; onOpen: () => void }) {
  const left = useSecondsLeft(req.expiresAt) ?? 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-[44px] w-full items-center justify-between gap-3 bg-amber-100 px-4 py-2 text-left text-sm font-bold text-amber-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#085A2E]"
    >
      <span>
        {req.itemName ?? "An item"} is out of stock — pick a swap
        <span aria-live="polite" className="ml-2 font-extrabold">
          {formatClock(left)}
        </span>
      </span>
      <span className="rounded-full bg-[#085A2E] px-3 py-1 text-xs text-white">Choose</span>
    </button>
  );
}

/** Global top banner shown on any storefront page while a swap is waiting. */
export function SubstitutionBanner() {
  const { items, refresh } = useActiveSubstitutions();
  const [openId, setOpenId] = useState<string | null>(null);
  if (items.length === 0) return null;
  const open = items.find((i) => i.requestId === openId) ?? null;
  return (
    <div role="region" aria-label="Item swap needed">
      <BannerBar req={items[0]} onOpen={() => setOpenId(items[0].requestId)} />
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto">
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                aria-label="Close"
                onClick={() => setOpenId(null)}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <SubstitutionCard
              request={open}
              onDone={() => {
                setOpenId(null);
                refresh();
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
