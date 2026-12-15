import { useMemo, useState } from "react";
import { Wallet, CheckCircle2, Clock } from "lucide-react";
import { useHm } from "@/store/hm";
import { useGateStaff } from "@/components/hub/StaffGate";
import { staffActor } from "@/lib/api/types";
import { submitCodDeposit } from "@/lib/api/cod";
import { ActionMessage, BigButton, EmptyNote, Panel, useHubAction } from "@/components/hub/ui";
import { formatINR } from "@/lib/format";
import type { StaffRole } from "@/lib/staff";

export default function CodCollectionPage() {
  const gate = useGateStaff();
  const actor = gate
    ? staffActor(gate.staff)
    : { id: "DL-501", name: "Delivery Partner", role: "delivery_partner" as StaffRole };
  const collections = useHm((s) => s.codCollections).filter((c) => c.partnerId === actor.id);
  const deposits = useHm((s) => s.codDeposits).filter((d) => d.partnerId === actor.id);
  const { msg, runAsync } = useHubAction();

  const readyToDeposit = useMemo(
    () => collections.filter((c) => c.status === "recorded" || c.status === "mismatch"),
    [collections]
  );
  const [selectedOrders, setSelectedOrders] = useState<string[]>([]);
  const [depositRef, setDepositRef] = useState("");
  const [amountInput, setAmountInput] = useState("");

  const effectiveSelected = selectedOrders.length ? selectedOrders : readyToDeposit.map((c) => c.orderId);
  const suggestedAmount = readyToDeposit
    .filter((c) => effectiveSelected.includes(c.orderId))
    .reduce((sum, c) => sum + c.collected, 0);

  const settledTotal = deposits.filter((d) => d.status === "settled").reduce((s, d) => s + d.amount, 0);

  return (
    <div className="space-y-6" data-testid="delivery-cod-page">
      <div>
        <h1 className="text-2xl font-black text-gray-900">COD Collection &amp; Deposits</h1>
        <p className="text-xs text-gray-500 mt-0.5">
          View collected cash-on-delivery orders and submit deposit batches to Finance. Finance verifies and settles deposits.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-gray-200 bg-white p-4">
          <p className="text-xs font-bold text-gray-500">Collected Pending Deposit</p>
          <p className="mt-1 text-2xl font-black text-gray-900">
            {formatINR(readyToDeposit.reduce((s, c) => s + c.collected, 0))}
          </p>
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-4">
          <p className="text-xs font-bold text-gray-500">Deposits Submitted</p>
          <p className="mt-1 text-2xl font-black text-amber-700">
            {deposits.filter((d) => d.status !== "settled").length}
          </p>
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-4">
          <p className="text-xs font-bold text-gray-500">Settled by Finance</p>
          <p className="mt-1 text-2xl font-black text-emerald-700">{formatINR(settledTotal)}</p>
        </div>
      </div>

      <Panel title="Submit COD Deposit Batch" subtitle="Select collected COD orders, enter bank/cash reference and amount.">
        <ActionMessage msg={msg} />
        {readyToDeposit.length === 0 ? (
          <EmptyNote>No un-deposited COD collections right now.</EmptyNote>
        ) : (
          <div className="mt-3 space-y-3 text-xs">
            <div className="space-y-1.5">
              {readyToDeposit.map((c) => {
                const checked = effectiveSelected.includes(c.orderId);
                return (
                  <label key={c.id} className="flex items-center justify-between rounded-xl border border-gray-200 p-2.5">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedOrders((prev) =>
                            e.target.checked ? [...new Set([...effectiveSelected, c.orderId])] : prev.filter((x) => x !== c.orderId)
                          )
                        }
                      />
                      <strong className="font-mono">{c.orderId}</strong>
                      <span className="text-gray-500">Expected {formatINR(c.expected)}</span>
                    </span>
                    <span className="font-bold text-gray-900">Collected {formatINR(c.collected)}</span>
                  </label>
                );
              })}
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              <input
                value={depositRef}
                onChange={(e) => setDepositRef(e.target.value)}
                placeholder="Deposit reference (e.g. BAG-101)"
                className="h-10 rounded-xl border border-gray-300 px-3 font-mono text-xs"
              />
              <input
                type="number"
                value={amountInput || String(suggestedAmount)}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="Amount"
                className="h-10 rounded-xl border border-gray-300 px-3 font-mono text-xs"
              />
              <BigButton
                onClick={() =>
                  runAsync(
                    () =>
                      submitCodDeposit(
                        actor,
                        effectiveSelected,
                        Number(amountInput || suggestedAmount),
                        depositRef
                      ),
                    "COD deposit submitted to Finance."
                  ).then((ok) => {
                    if (ok) {
                      setDepositRef("");
                      setAmountInput("");
                    }
                  })
                }
              >
                <Wallet className="h-4 w-4" aria-hidden /> Submit COD Deposit
              </BigButton>
            </div>
          </div>
        )}
      </Panel>

      <Panel title="My COD Deposit History" subtitle="Live settlement status synced with Finance Portal.">
        {deposits.length === 0 ? (
          <EmptyNote>No COD deposits submitted yet.</EmptyNote>
        ) : (
          <ul className="divide-y divide-gray-100 text-xs">
            {deposits.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <strong className="font-mono text-sm">{d.id}</strong> · {formatINR(d.amount)} · Ref: <span className="font-mono">{d.reference}</span>
                  <p className="text-gray-500">Orders: {d.orderIds.join(", ")}</p>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 font-bold uppercase">
                  {d.status === "settled" ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" /> : <Clock className="h-3.5 w-3.5 text-amber-700" />}
                  {d.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
