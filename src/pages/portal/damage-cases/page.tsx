import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import {
  decideDamageCaseApi,
  fetchSupportDamageCasesApi,
  fetchSupportOrderCustodyApi,
  type DamageCaseData,
  type OrderCustodyTimeline,
} from "@/lib/api/custody";
import { toast } from "@/components/ui/primitives";

export default function SupportDamageCasesPage() {
  const [cases, setCases] = useState<DamageCaseData[]>([]);
  const [timeline, setTimeline] = useState<OrderCustodyTimeline | null>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);

  const load = async () => {
    const res = await fetchSupportDamageCasesApi();
    if (res.ok) setCases(res.data.items);
  };

  useEffect(() => {
    void load();
  }, []);

  const decide = async (
    damageCode: string,
    faultStage: string,
    resolution: "replace_zero" | "refund_full" | "reject_mismatch"
  ) => {
    setBusyCode(damageCode);
    const res = await decideDamageCaseApi(damageCode, faultStage, resolution);
    setBusyCode(null);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`Updated ${damageCode}: ${resolution}`);
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <ShieldAlert className="h-6 w-6 text-rose-700" />
        <div>
          <h1 className="text-2xl font-black text-gray-900">Transit Damage &amp; Chain of Proof</h1>
          <p className="text-xs text-gray-500">
            Compare warehouse packing photos, serial scans, and customer damage claims.
          </p>
        </div>
      </div>

      <div className="space-y-3">
        {cases.length === 0 ? (
          <div className="rounded-2xl border border-gray-200 bg-white p-6 text-xs text-gray-500">
            No transit damage cases right now.
          </div>
        ) : (
          cases.map((dc) => (
            <div key={dc.damageCode} className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-sm font-black text-gray-900">{dc.damageCode}</span>
                  {dc.orderCode && (
                    <span className="ml-2 text-xs text-gray-500">Order {dc.orderCode}</span>
                  )}
                  {dc.serialMismatch && (
                    <span className="ml-2 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                      SERIAL MISMATCH
                    </span>
                  )}
                </div>
                <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-bold capitalize">
                  {dc.resolution.replace(/_/g, " ")}
                </span>
              </div>
              <div className="grid gap-2 text-xs text-gray-600 sm:grid-cols-3">
                <p>Packed serial: <b className="font-mono">{dc.packedSerial || "—"}</b></p>
                <p>Claimed serial: <b className="font-mono">{dc.claimedSerial || "—"}</b></p>
                <p>Support case: <b className="font-mono">{dc.supportCaseCode || "—"}</b></p>
              </div>
              <div className="flex flex-wrap gap-2">
                {dc.orderCode && (
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await fetchSupportOrderCustodyApi(dc.orderCode!);
                      if (r.ok) setTimeline(r.data);
                    }}
                    className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold hover:bg-gray-50"
                  >
                    Inspect custody timeline
                  </button>
                )}
                {dc.resolution === "pending" && (
                  <>
                    <button
                      type="button"
                      disabled={busyCode === dc.damageCode}
                      onClick={() => void decide(dc.damageCode, "transit", "replace_zero")}
                      className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
                    >
                      Approve ₹0 Replacement
                    </button>
                    <button
                      type="button"
                      disabled={busyCode === dc.damageCode}
                      onClick={() => void decide(dc.damageCode, "transit", "refund_full")}
                      className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-800"
                    >
                      Full Refund
                    </button>
                    <button
                      type="button"
                      disabled={busyCode === dc.damageCode}
                      onClick={() => void decide(dc.damageCode, "customer_swap", "reject_mismatch")}
                      className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800"
                    >
                      Reject (Mismatch)
                    </button>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {timeline && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
          <h2 className="text-sm font-bold text-emerald-950">Custody Timeline · {timeline.orderCode}</h2>
          <ul className="space-y-1.5 text-xs">
            {timeline.checkpoints.map((cp) => (
              <li key={cp.id} className="rounded-lg bg-white p-2.5 border border-emerald-100">
                <strong className="uppercase">{cp.stage.replace(/_/g, " ")}</strong> · {cp.actorRole} ({cp.actorId}) ·{" "}
                {cp.conditionOk ? "Condition OK" : "Issue flagged"}
                {cp.serialScanned && <span className="ml-2 font-mono">Serial: {cp.serialScanned}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
