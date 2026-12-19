import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Search, RotateCcw, Send, User } from "lucide-react";
import { MetricCard } from "@/components/portal/MetricCard";
import { useHm } from "@/store/hm";
import { useGateStaff } from "@/components/hub/StaffGate";
import { staffActor } from "@/lib/api/types";
import {
  createSupportCase,
  lookupCustomerAndOrders,
  replySupportCase,
  resolveSupportCase,
  routeSupportCase,
} from "@/lib/api/support";
import { assignReturnPickup, decideReturn } from "@/lib/api/returns";
import { ActionMessage, EmptyNote, SmallButton, StatusPill, fmtTime, useHubAction } from "@/components/hub/ui";
import { ROLES, staffList, type StaffRole } from "@/lib/staff";
import { formatINR } from "@/lib/format";

function useSupportActor() {
  const gate = useGateStaff();
  return gate
    ? staffActor(gate.staff)
    : { id: "SUP-101", name: "Support Staff", role: "support_agent" as StaffRole };
}

export function LiveSupportDeskView() {
  const actor = useSupportActor();
  const cases = useHm((s) => s.supportCases);
  const allOrders = useHm((s) => s.orders);
  const { msg, runAsync } = useHubAction();

  const [lookupQ, setLookupQ] = useState("");
  const [replyTexts, setReplyTexts] = useState<Record<string, string>>({});
  const [internalFlag, setInternalFlag] = useState<Record<string, boolean>>({});
  const [newOrderId, setNewOrderId] = useState("");
  const [newCaseBody, setNewCaseBody] = useState("");

  const lookupResult = useMemo(() => {
    const q = lookupQ.trim().toLowerCase();
    if (!q) return { orders: allOrders, customers: [], cases };
    const matchedOrders = allOrders.filter(
      (o) =>
        o.id.toLowerCase().includes(q) ||
        o.customerId.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerPhone.replace(/\s+/g, "").includes(q.replace(/\s+/g, ""))
    );
    return { orders: matchedOrders, customers: [], cases };
  }, [lookupQ, allOrders, cases]);

  const openCount = cases.filter((c) => c.status !== "resolved" && c.status !== "closed").length;

  return (
    <div className="space-y-6" data-testid="support-desk">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricCard label="Total Support Cases" value={cases.length} dotColor="gray" />
        <MetricCard label="Open / In Progress" value={openCount} dotColor="amber" />
        <MetricCard label="Customer Orders Indexed" value={allOrders.length} dotColor="blue" />
      </div>

      {/* Customer & Order Lookup */}
      <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
            <User className="w-4 h-4 text-blue-700" />
            Customer &amp; Order Lookup
          </h3>
          <div className="flex items-center gap-2">
            <Search className="w-4 h-4 text-gray-400" />
            <input
              value={lookupQ}
              onChange={(e) => {
                setLookupQ(e.target.value);
                void lookupCustomerAndOrders(e.target.value);
              }}
              placeholder="Search order ID, customer ID, phone, or name…"
              className="h-9 w-72 rounded-lg border border-gray-300 px-3 text-xs"
            />
          </div>
        </div>
        {lookupResult.orders.length === 0 ? (
          <EmptyNote>No matching customer orders found.</EmptyNote>
        ) : (
          <div className="divide-y divide-gray-100 text-xs">
            {lookupResult.orders.slice(0, 8).map((o) => (
              <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <strong className="font-mono text-sm">{o.id}</strong> · {o.customerName} ({o.customerId}) · {formatINR(o.amounts.finalPayable)} · {fmtTime(o.createdAt)}
                </span>
                <StatusPill status={o.status} />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Support Cases Queue */}
      <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-gray-900">Support Cases Queue ({cases.length})</h3>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void runAsync(() => createSupportCase(actor, newOrderId, newCaseBody), "Support case created.").then((ok) => {
                if (ok) {
                  setNewOrderId("");
                  setNewCaseBody("");
                }
              });
            }}
          >
            <input
              value={newOrderId}
              onChange={(e) => setNewOrderId(e.target.value)}
              placeholder="Order ID (e.g. HM-…)"
              className="h-8 w-40 rounded-lg border border-gray-300 px-2 text-xs font-mono"
            />
            <input
              value={newCaseBody}
              onChange={(e) => setNewCaseBody(e.target.value)}
              placeholder="Issue description…"
              className="h-8 w-56 rounded-lg border border-gray-300 px-2 text-xs"
            />
            <SmallButton type="submit">Create Case</SmallButton>
          </form>
        </div>

        <ActionMessage msg={msg} />

        {cases.length === 0 ? (
          <EmptyNote>No support cases yet — cases created by customers via &ldquo;Report a problem&rdquo; appear here immediately.</EmptyNote>
        ) : (
          <div className="space-y-3">
            {cases.map((c) => (
              <div key={c.id} className="rounded-xl border border-gray-200 p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="font-mono text-sm">{c.id}</strong>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          c.priority === "High" || c.priority === "Critical"
                            ? "bg-red-100 text-red-800"
                            : "bg-gray-100 text-gray-700"
                        }`}
                      >
                        {c.priority}
                      </span>
                      {c.orderId ? (
                        <>
                          · Order{" "}
                          <Link
                            to={`/portal/orders/${encodeURIComponent(c.orderId)}`}
                            className="font-mono font-bold text-blue-700 underline"
                          >
                            {c.orderId}
                          </Link>
                        </>
                      ) : (
                        <>· General</>
                      )}
                      · {c.customerName}
                    </div>
                    <p className="text-gray-500">
                      Status: <strong className="uppercase">{c.status.replace(/_/g, " ")}</strong>
                      {c.routedTo && <> · Routed to {c.routedTo}</>}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <SmallButton tone="plain" onClick={() => runAsync(() => routeSupportCase(actor, c.id, "warehouse"), `Routed ${c.id} to Warehouse.`)}>
                      Route WH
                    </SmallButton>
                    <SmallButton tone="plain" onClick={() => runAsync(() => routeSupportCase(actor, c.id, "finance"), `Routed ${c.id} to Finance.`)}>
                      Route Finance
                    </SmallButton>
                    {c.status !== "resolved" && (
                      <SmallButton onClick={() => runAsync(() => resolveSupportCase(actor, c.id, "Resolved by Support"), `Case ${c.id} resolved.`)}>
                        Resolve
                      </SmallButton>
                    )}
                  </div>
                </div>

                <div className="space-y-1 rounded-lg bg-gray-50 p-2">
                  {c.messages.map((m) => (
                    <p key={m.id} className={m.visibility === "internal" ? "text-amber-800 italic" : "text-gray-800"}>
                      <strong>{m.senderName}</strong> ({m.visibility === "internal" ? "Internal Note" : m.senderRole}): {m.body}
                    </p>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={replyTexts[c.id] ?? ""}
                    onChange={(e) => setReplyTexts({ ...replyTexts, [c.id]: e.target.value })}
                    placeholder="Type reply or internal note…"
                    className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs"
                  />
                  <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-600">
                    <input
                      type="checkbox"
                      checked={Boolean(internalFlag[c.id])}
                      onChange={(e) => setInternalFlag({ ...internalFlag, [c.id]: e.target.checked })}
                    />
                    Internal note
                  </label>
                  <SmallButton
                    onClick={() =>
                      runAsync(() => replySupportCase(actor, c.id, replyTexts[c.id] ?? "", Boolean(internalFlag[c.id])), "Reply posted.").then((ok) => {
                        if (ok) setReplyTexts({ ...replyTexts, [c.id]: "" });
                      })
                    }
                  >
                    <Send className="h-3 w-3" /> Send
                  </SmallButton>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function LiveReturnsDeskView() {
  const actor = useSupportActor();
  const returns = useHm((s) => s.returns);
  const partners = useMemo(() => staffList().filter((s) => ROLES[s.role].portal === "delivery" && s.active), []);
  const { msg, runAsync } = useHubAction();
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [partnerSelect, setPartnerSelect] = useState<Record<string, string>>({});

  return (
    <div className="space-y-4 rounded-2xl bg-white border border-gray-200 p-4" data-testid="support-returns">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <RotateCcw className="w-4 h-4 text-blue-700" />
          Customer Return Requests ({returns.length})
        </h3>
        <span className="text-xs text-gray-500">Support approves/rejects; Delivery picks up; QC inspects before Finance releases refunds.</span>
      </div>
      <ActionMessage msg={msg} />
      {returns.length === 0 ? (
        <EmptyNote>No customer return requests yet.</EmptyNote>
      ) : (
        <div className="divide-y divide-gray-100">
          {returns.map((r) => {
            const pSel = partnerSelect[r.id] ?? partners[0]?.employeeId ?? "";
            return (
              <div key={r.id} className="py-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="font-mono text-sm">{r.id}</strong> · Order <strong className="font-mono">{r.orderId}</strong> · {formatINR(r.amount)} · Status: <strong className="uppercase">{r.status.replace(/_/g, " ")}</strong>
                    <p className="text-gray-600">Reason: {r.reason}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {r.status === "requested" && (
                      <>
                        <SmallButton onClick={() => runAsync(() => decideReturn(actor, r.id, true, "Approved within policy"), `Return ${r.id} approved.`)}>
                          Approve Return
                        </SmallButton>
                        <SmallButton tone="danger" onClick={() => setRejectId(rejectId === r.id ? null : r.id)}>
                          Reject
                        </SmallButton>
                      </>
                    )}
                    {r.status === "approved" && (
                      <>
                        <select value={pSel} onChange={(e) => setPartnerSelect({ ...partnerSelect, [r.id]: e.target.value })} className="h-9 rounded-lg border border-gray-300 px-2 text-xs">
                          {partners.map((p) => <option key={p.employeeId} value={p.employeeId}>{p.name} ({p.employeeId})</option>)}
                        </select>
                        <SmallButton onClick={() => runAsync(() => assignReturnPickup(actor, r.id, pSel), `Reverse pickup assigned for ${r.id}.`)}>
                          Assign Reverse Pickup
                        </SmallButton>
                      </>
                    )}
                  </div>
                </div>
                {rejectId === r.id && (
                  <div className="flex gap-2">
                    <input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Rejection reason…" className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
                    <SmallButton tone="danger" onClick={() => runAsync(() => decideReturn(actor, r.id, false, rejectReason)).then((ok) => { if (ok) setRejectId(null); })}>
                      Confirm Reject
                    </SmallButton>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
