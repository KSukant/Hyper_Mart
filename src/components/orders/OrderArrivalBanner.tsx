import { useEffect, useState } from "react";
import { Link } from "react-router";
import { MapPin, PhoneCall, ShieldCheck, UserCheck } from "lucide-react";
import {
  getGuardPassApi,
  respondToArrivalApi,
  type GuardPassData,
} from "@/lib/api/batch4";
import { toast } from "@/components/ui/primitives";

export function OrderArrivalBanner({ orderCode }: { orderCode: string }) {
  const [pass, setPass] = useState<GuardPassData | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void getGuardPassApi(orderCode).then((res) => {
      if (alive && res.ok) setPass(res.data);
    });
    return () => {
      alive = false;
    };
  }, [orderCode]);

  const sendResponse = async (response: "coming_down" | "leave_at_guard" | "call_me") => {
    setBusy(true);
    const res = await respondToArrivalApi(orderCode, response);
    setBusy(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    setPass((prev) => (prev ? { ...prev, customerResponse: res.data.customerResponse } : prev));
    toast("Rider notified!");
  };

  if (!pass) return null;

  return (
    <section
      aria-label="Rider arrival handshake"
      className="sticky top-16 z-20 mb-6 rounded-3xl border border-amber-300 bg-amber-50 p-4 shadow-sm sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-amber-600 text-white">
            <MapPin className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-extrabold text-amber-950">
              {pass.arrivedAt
                ? `${pass.riderName} is at the gate!`
                : `${pass.riderName} is on the way`}
            </h2>
            <p className="text-xs text-amber-900/80">
              {pass.customerResponse
                ? `Your response: ${pass.customerResponse.replaceAll("_", " ")}`
                : "Let your rider know how you’d like to receive the order."}
            </p>
          </div>
        </div>
        <Link
          to={`/pass/${encodeURIComponent(pass.token)}`}
          className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-amber-300 px-3 py-1.5 text-xs font-bold text-amber-950 hover:bg-amber-100"
        >
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" /> Guard pass
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void sendResponse("coming_down")}
          className="inline-flex items-center gap-1 rounded-xl bg-emerald-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
        >
          <UserCheck className="h-3.5 w-3.5" /> I&apos;m coming down
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void sendResponse("leave_at_guard")}
          className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
        >
          <ShieldCheck className="h-3.5 w-3.5" /> Leave with guard
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void sendResponse("call_me")}
          className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
        >
          <PhoneCall className="h-3.5 w-3.5" /> Call me
        </button>
      </div>
    </section>
  );
}
