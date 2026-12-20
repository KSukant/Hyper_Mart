import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  Eye,
  LifeBuoy,
  Link2,
  MessageSquare,
  RotateCcw,
  Search,
  Send,
  UserCheck,
} from "lucide-react";
import { useHm } from "@/store/hm";
import { useGateStaff } from "@/components/hub/StaffGate";
import { ROLES, staffList } from "@/lib/staff";
import { useStaffSession } from "@/store/staffSession";
import { publishSupportQaApi } from "@/lib/api/batch4";
import { formatINR } from "@/lib/format";
import { isApiDataSource } from "@/lib/api/http";
import {
  assignStaffCaseApi,
  escalateStaffCaseApi,
  getStaffCaseCountsApi,
  getStaffCaseDetailApi,
  linkReturnToCaseApi,
  listCannedRepliesApi,
  listStaffSupportCasesApi,
  createSupportCase,
  replyStaffCaseApi,
  replySupportCase,
  requestRefundFromCaseApi,
  resolveSupportCase,
  revealCaseCustomerContactApi,
  routeSupportCase,
  searchSupportCustomersAndOrdersApi,
  updateStaffCaseStatusApi,
  type CannedReplyItem,
  type SupportCaseCounts,
  type SupportCaseDetail,
  type SupportCaseSummary,
  type SupportCustomerSearchResult,
} from "@/lib/api/support";
import {
  assignReturnPickup,
  decideReturn,
  listStaffReturnsApi,
  type StaffReturnItem,
} from "@/lib/api/returns";
import { ActionMessage, EmptyNote, SmallButton, useHubAction } from "@/components/hub/ui";
import type { HmActor } from "@/store/hmTypes";

function useSupportActor(): HmActor {
  const gate = useGateStaff();
  const fallback = staffList().find((s) => s.role === "support_lead")!;
  return {
    id: gate?.staff.employeeId ?? fallback.employeeId,
    name: gate?.staff.name ?? fallback.name,
    role: gate?.staff.role ?? fallback.role,
    portal: gate?.portal ?? "support",
  };
}

export interface LiveSupportDeskProps {
  initialFilter?: "all" | "complaints" | "escalations" | "warranty";
}

export function LiveSupportDeskView({ initialFilter = "all" }: LiveSupportDeskProps) {
  const apiMode = isApiDataSource();
  if (apiMode) {
    return <BackendSupportDeskView initialFilter={initialFilter} />;
  }
  return <LocalSupportDeskView />;
}

function BackendSupportDeskView({ initialFilter = "all" }: LiveSupportDeskProps) {
  const actor = useSupportActor();
  const sessionProfiles = useStaffSession((s) => s.profiles);
  const myProfile = Object.values(sessionProfiles)[0];
  const canEscalate = Boolean(myProfile && ("case.escalate" in myProfile.permissions || myProfile.roleCode === "support_lead"));
  const { msg, runAsync } = useHubAction();

  const [cases, setCases] = useState<SupportCaseSummary[]>([]);
  const [totalCases, setTotalCases] = useState(0);
  const [counts, setCounts] = useState<SupportCaseCounts | null>(null);
  const [cannedReplies, setCannedReplies] = useState<CannedReplyItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [searchQ, setSearchQ] = useState("");
  const [statusFilter, setStatusFilter] = useState(initialFilter === "escalations" ? "routed" : "");
  const [categoryFilter, setCategoryFilter] = useState(initialFilter === "complaints" ? "quality_complaint" : "");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [assignmentFilter, setAssignmentFilter] = useState<"all" | "me" | "unassigned">("all");
  const [slaOnly, setSlaOnly] = useState(false);
  const [sortBy, setSortBy] = useState("created_desc");
  const [page, setPage] = useState(1);

  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [detail, setDetail] = useState<SupportCaseDetail | null>(null);
  const [revealedContact, setRevealedContact] = useState<{ phone: string; email?: string | null; name?: string } | null>(null);

  const [replyText, setReplyText] = useState("");
  const [isInternal, setIsInternal] = useState(false);
  const [refundAmountRupees, setRefundAmountRupees] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [showRefundBox, setShowRefundBox] = useState(false);
  const [escalateReason, setEscalateReason] = useState("");
  const [showEscalateBox, setShowEscalateBox] = useState(false);
  const [returnCodeInput, setReturnCodeInput] = useState("");
  const [showQaBox, setShowQaBox] = useState(false);
  const [qaSlug, setQaSlug] = useState("");
  const [qaQuestion, setQaQuestion] = useState("");
  const [qaAnswer, setQaAnswer] = useState("");

  const [lookupQuery, setLookupQuery] = useState("");
  const [lookupResult, setLookupResult] = useState<SupportCustomerSearchResult | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    const [listRes, countsRes] = await Promise.all([
      listStaffSupportCasesApi({
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
        priority: priorityFilter || undefined,
        assignedToMe: assignmentFilter === "me",
        unassigned: assignmentFilter === "unassigned",
        slaBreached: slaOnly || undefined,
        q: searchQ.trim() || undefined,
        sortBy,
        page,
        limit: 25,
      }),
      getStaffCaseCountsApi(),
    ]);
    if (listRes.ok) {
      setCases(listRes.data.items);
      setTotalCases(listRes.data.count);
    }
    if (countsRes.ok) {
      setCounts(countsRes.data);
    }
    setLoading(false);
  }, [assignmentFilter, categoryFilter, page, priorityFilter, searchQ, slaOnly, sortBy, statusFilter]);

  const loadDetail = useCallback(async (caseCode: string) => {
    const res = await getStaffCaseDetailApi(caseCode);
    if (res.ok) {
      setDetail(res.data);
      setRevealedContact(null);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    void listCannedRepliesApi().then((res) => {
      if (res.ok) setCannedReplies(res.data.items);
    });
  }, []);

  useEffect(() => {
    if (selectedCode) {
      void loadDetail(selectedCode);
    } else if (cases.length > 0) {
      setSelectedCode(cases[0].caseCode);
    }
  }, [cases, loadDetail, selectedCode]);

  useEffect(() => {
    const onRefresh = () => {
      void loadList();
      if (selectedCode) void loadDetail(selectedCode);
    };
    window.addEventListener("hm:staff-refresh", onRefresh);
    return () => window.removeEventListener("hm:staff-refresh", onRefresh);
  }, [loadDetail, loadList, selectedCode]);

  const handleRevealContact = async () => {
    if (!detail?.customer.id) return;
    const reason = window.prompt("Reason for revealing unmasked customer contact (logged in audit):", "Customer verification for support resolution");
    if (!reason || reason.trim().length < 3) return;
    const res = await revealCaseCustomerContactApi(detail.customer.id, reason.trim());
    if (res.ok) setRevealedContact(res.data);
  };

  const handleLookup = async () => {
    if (lookupQuery.trim().length < 2) {
      setLookupResult(null);
      return;
    }
    const res = await searchSupportCustomersAndOrdersApi(lookupQuery.trim());
    if (res.ok) setLookupResult(res.data);
  };

  const afterCaseMutation = async (updated?: SupportCaseDetail) => {
    if (updated) setDetail(updated);
    else if (selectedCode) await loadDetail(selectedCode);
    await loadList();
  };

  return (
    <div className="space-y-4" data-testid="support-cases">
      {counts && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          <div className="rounded-xl border border-gray-200 bg-white p-3">
            <div className="text-[11px] font-bold uppercase text-gray-500">Open</div>
            <div className="text-xl font-black text-gray-950">{counts.open}</div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-3">
            <div className="text-[11px] font-bold uppercase text-gray-500">In Progress</div>
            <div className="text-xl font-black text-blue-700">{counts.inProgress}</div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-3">
            <div className="text-[11px] font-bold uppercase text-gray-500">Escalated / Routed</div>
            <div className="text-xl font-black text-amber-700">{counts.routed}</div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-3">
            <div className="text-[11px] font-bold uppercase text-gray-500">SLA Breached</div>
            <div className="text-xl font-black text-rose-700">{counts.slaBreached}</div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-3">
            <div className="text-[11px] font-bold uppercase text-gray-500">Assigned To Me</div>
            <div className="text-xl font-black text-emerald-700">{counts.assignedToMe}</div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-3">
            <div className="text-[11px] font-bold uppercase text-gray-500">Resolved</div>
            <div className="text-xl font-black text-gray-700">{counts.resolved}</div>
          </div>
        </div>
      )}

      <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-emerald-700" />
            Customer &amp; Order Lookup
          </h3>
          <div className="flex items-center gap-2">
            <input
              value={lookupQuery}
              onChange={(e) => setLookupQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleLookup();
              }}
              placeholder="Search customer phone, code, name, or order HM-..."
              className="h-9 w-72 rounded-lg border border-gray-300 px-3 text-xs"
            />
            <SmallButton onClick={() => void handleLookup()}>
              <Search className="w-3.5 h-3.5" /> Lookup
            </SmallButton>
          </div>
        </div>
        {lookupResult && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs border-t border-gray-100 pt-3">
            <div>
              <div className="font-bold text-gray-700 mb-1">Customers ({lookupResult.customers.length})</div>
              {lookupResult.customers.length === 0 ? (
                <p className="text-gray-400">No matching customers.</p>
              ) : (
                <ul className="space-y-1">
                  {lookupResult.customers.map((c) => (
                    <li key={c.customerCode} className="rounded-lg bg-gray-50 p-2 flex justify-between">
                      <span><strong>{c.name}</strong> ({c.customerCode})</span>
                      <span className="font-mono text-gray-600">{c.phone}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <div className="font-bold text-gray-700 mb-1">Orders ({lookupResult.orders.length})</div>
              {lookupResult.orders.length === 0 ? (
                <p className="text-gray-400">No matching orders.</p>
              ) : (
                <ul className="space-y-1">
                  {lookupResult.orders.map((o) => (
                    <li key={o.orderCode} className="rounded-lg bg-gray-50 p-2 flex justify-between">
                      <Link to={`/portal/orders/${encodeURIComponent(o.orderCode)}`} className="font-mono font-bold text-blue-700 underline">
                        {o.orderCode}
                      </Link>
                      <span>{o.status.replace(/_/g, " ")} · {formatINR(Math.round(o.payablePaise / 100))}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>

      <ActionMessage msg={msg} />

      <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={searchQ}
            onChange={(e) => {
              setPage(1);
              setSearchQ(e.target.value);
            }}
            placeholder="Filter by case code, order code, customer..."
            className="h-9 min-w-[220px] flex-1 rounded-lg border border-gray-300 px-3 text-xs"
          />
          <select value={statusFilter} onChange={(e) => { setPage(1); setStatusFilter(e.target.value); }} className="h-9 rounded-lg border border-gray-300 px-2 text-xs">
            <option value="">All Statuses</option>
            <option value="open">Open</option>
            <option value="in_progress">In Progress</option>
            <option value="pending_customer">Pending Customer</option>
            <option value="routed">Routed / Escalated</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
          <select value={categoryFilter} onChange={(e) => { setPage(1); setCategoryFilter(e.target.value); }} className="h-9 rounded-lg border border-gray-300 px-2 text-xs">
            <option value="">All Categories</option>
            <option value="quality_complaint">Quality Complaint</option>
            <option value="damaged_item">Damaged Item</option>
            <option value="missing_item">Missing Item</option>
            <option value="wrong_item">Wrong Item</option>
            <option value="late_delivery">Late Delivery</option>
            <option value="payment_issue">Payment Issue</option>
            <option value="other">Other</option>
          </select>
          <select value={priorityFilter} onChange={(e) => { setPage(1); setPriorityFilter(e.target.value); }} className="h-9 rounded-lg border border-gray-300 px-2 text-xs">
            <option value="">All Priorities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>
          <select value={assignmentFilter} onChange={(e) => { setPage(1); setAssignmentFilter(e.target.value as "all" | "me" | "unassigned"); }} className="h-9 rounded-lg border border-gray-300 px-2 text-xs">
            <option value="all">All Assignees</option>
            <option value="me">Assigned to me</option>
            <option value="unassigned">Unassigned</option>
          </select>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="h-9 rounded-lg border border-gray-300 px-2 text-xs">
            <option value="created_desc">Newest first</option>
            <option value="sla_asc">SLA due soonest</option>
            <option value="priority_desc">Priority</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 px-2">
            <input type="checkbox" checked={slaOnly} onChange={(e) => { setPage(1); setSlaOnly(e.target.checked); }} />
            SLA Breached
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 border border-gray-100 rounded-xl divide-y divide-gray-100 max-h-[640px] overflow-y-auto">
            {loading && cases.length === 0 ? (
              <div className="p-4 text-xs text-gray-500">Loading support cases…</div>
            ) : cases.length === 0 ? (
              <div className="p-4"><EmptyNote>No support cases match these filters.</EmptyNote></div>
            ) : (
              cases.map((c) => {
                const active = selectedCode === c.caseCode;
                return (
                  <button
                    key={c.caseCode}
                    type="button"
                    onClick={() => setSelectedCode(c.caseCode)}
                    className={`w-full text-left p-3 text-xs transition-colors ${active ? "bg-emerald-50/70" : "hover:bg-gray-50"}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-gray-950">{c.caseCode}</span>
                      <div className="flex items-center gap-1.5">
                        {c.slaBreached && (
                          <span className="rounded-full bg-rose-100 text-rose-800 px-2 py-0.5 text-[10px] font-bold">SLA BREACH</span>
                        )}
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          c.priority === "critical" || c.priority === "high" ? "bg-red-100 text-red-800" : "bg-gray-100 text-gray-700"
                        }`}>
                          {c.priority}
                        </span>
                      </div>
                    </div>
                    <div className="mt-1 text-gray-700 font-medium">
                      {c.category.replace(/_/g, " ")} · {c.customer.name} ({c.customer.phone})
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-gray-500">
                      <span className="uppercase font-semibold">{c.status.replace(/_/g, " ")}</span>
                      <span>{c.orderCode ?? "General"} · {c.assignedTo ?? "Unassigned"}</span>
                    </div>
                  </button>
                );
              })
            )}
            {totalCases > 25 && (
              <div className="p-2 flex items-center justify-between text-xs bg-gray-50">
                <SmallButton tone="plain" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Prev</SmallButton>
                <span>Page {page} · {totalCases} cases</span>
                <SmallButton tone="plain" disabled={page * 25 >= totalCases} onClick={() => setPage((p) => p + 1)}>Next</SmallButton>
              </div>
            )}
          </div>

          <div className="lg:col-span-7 border border-gray-100 rounded-xl p-4 space-y-4">
            {!detail ? (
              <EmptyNote>Select a support case from the queue to inspect and reply.</EmptyNote>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-gray-100 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="font-mono text-base font-black text-gray-950">{detail.caseCode}</h4>
                      <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-[11px] font-bold uppercase text-gray-800">
                        {detail.status.replace(/_/g, " ")}
                      </span>
                      {detail.slaBreached && (
                        <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-800">SLA Breached</span>
                      )}
                    </div>
                    <p className="text-xs text-gray-600 mt-1">
                      Customer: <strong>{revealedContact?.name ?? detail.customer.name}</strong> ({detail.customer.customerCode}) ·{" "}
                      <span className="font-mono">{revealedContact?.phone ?? detail.customer.phone}</span>
                      {(revealedContact?.email ?? detail.customer.email) && <> · {revealedContact?.email ?? detail.customer.email}</>}
                    </p>
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      Assignee: <strong>{detail.assignedTo ?? "Unassigned"}</strong>
                      {detail.routedTo && <> · Routed to <strong>{detail.routedTo}</strong></>}
                      {detail.linkedReturnCode && <> · Return <strong>{detail.linkedReturnCode}</strong></>}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {!revealedContact && detail.customer.id && (
                      <SmallButton tone="plain" onClick={() => void handleRevealContact()}>
                        <Eye className="w-3.5 h-3.5" /> Reveal contact
                      </SmallButton>
                    )}
                    {detail.assignedTo !== actor.id && (
                      <SmallButton tone="plain" onClick={() => runAsync(() => assignStaffCaseApi(detail.caseCode, actor.id).then((r) => { if (r.ok) void afterCaseMutation(r.data); return r; }), `Assigned ${detail.caseCode} to ${actor.id}.`)}>
                        <UserCheck className="w-3.5 h-3.5" /> Take ownership
                      </SmallButton>
                    )}
                  </div>
                </div>

                {detail.linkedOrder && (
                  <div className="rounded-xl bg-gray-50 border border-gray-200 p-3 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        Order{" "}
                        <Link to={`/portal/orders/${encodeURIComponent(detail.linkedOrder.orderCode)}`} className="font-mono font-bold text-blue-700 underline">
                          {detail.linkedOrder.orderCode}
                        </Link>{" "}
                        · Status: <strong className="uppercase">{detail.linkedOrder.status.replace(/_/g, " ")}</strong>
                      </div>
                      <div className="font-bold">
                        {formatINR(Math.round(detail.linkedOrder.payablePaise / 100))} ({detail.linkedOrder.paymentMethod.toUpperCase()} / {detail.linkedOrder.paymentStatus})
                      </div>
                    </div>
                    <div className="text-[11px] text-gray-600">
                      {detail.linkedOrder.items.map((it) => `${it.name} x${it.qtyOrdered}`).join(" · ")}
                    </div>
                  </div>
                )}

                {detail.photoUrl && (
                  <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-1.5" data-testid="support-case-photo">
                    <div className="text-[11px] font-bold uppercase text-gray-600">Customer Photo Evidence</div>
                    <a href={detail.photoUrl} target="_blank" rel="noreferrer" className="inline-block">
                      <img src={detail.photoUrl} alt={`Evidence for ${detail.caseCode}`} className="max-h-48 rounded-lg border border-gray-200 object-contain" />
                    </a>
                  </div>
                )}

                <div className="space-y-2 max-h-64 overflow-y-auto rounded-xl bg-gray-50 p-3 text-xs">
                  {detail.messages.map((m, idx) => (
                    <div
                      key={`${m.at}-${idx}`}
                      className={`rounded-lg p-2.5 ${m.internal ? "bg-amber-50 border border-amber-200 text-amber-950" : m.authorRole === "customer" ? "bg-white border border-gray-200" : "bg-emerald-50 border border-emerald-200"}`}
                    >
                      <div className="flex justify-between text-[11px] font-semibold text-gray-600 mb-0.5">
                        <span>{m.authorId} ({m.internal ? "Internal Note" : m.authorRole})</span>
                        <span>{new Date(m.at).toLocaleString()}</span>
                      </div>
                      <p className="whitespace-pre-wrap text-gray-900">{m.body}</p>
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value=""
                      onChange={(e) => {
                        const found = cannedReplies.find((c) => c.id === e.target.value);
                        if (found) setReplyText(found.body);
                      }}
                      className="h-8 rounded-lg border border-gray-300 px-2 text-xs bg-white"
                    >
                      <option value="">Insert canned reply…</option>
                      {cannedReplies.map((c) => (
                        <option key={c.id} value={c.id}>[{c.category}] {c.title}</option>
                      ))}
                    </select>
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700">
                      <input type="checkbox" checked={isInternal} onChange={(e) => setIsInternal(e.target.checked)} />
                      Internal note (hidden from customer)
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <textarea
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      rows={2}
                      placeholder={isInternal ? "Write internal note…" : "Write reply to customer…"}
                      className="flex-1 rounded-lg border border-gray-300 p-2 text-xs"
                    />
                    <SmallButton
                      onClick={() =>
                        runAsync(async () => {
                          const res = await replyStaffCaseApi(detail.caseCode, replyText.trim(), isInternal);
                          if (res.ok) {
                            setReplyText("");
                            await afterCaseMutation(res.data);
                          }
                          return res;
                        }, isInternal ? "Internal note added." : "Reply sent to customer.")
                      }
                      disabled={!replyText.trim()}
                    >
                      <Send className="w-3.5 h-3.5" /> Send
                    </SmallButton>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-gray-100">
                  {detail.status !== "pending_customer" && detail.status !== "resolved" && detail.status !== "closed" && (
                    <SmallButton tone="plain" onClick={() => runAsync(() => updateStaffCaseStatusApi(detail.caseCode, "pending_customer").then((r) => { if (r.ok) void afterCaseMutation(r.data); return r; }), "Marked pending customer.")}>
                      <MessageSquare className="w-3.5 h-3.5" /> Pending Customer
                    </SmallButton>
                  )}
                  {detail.status !== "resolved" && detail.status !== "closed" && (
                    <SmallButton onClick={() => runAsync(() => updateStaffCaseStatusApi(detail.caseCode, "resolved").then((r) => { if (r.ok) void afterCaseMutation(r.data); return r; }), `Case ${detail.caseCode} resolved.`)}>
                      Resolve
                    </SmallButton>
                  )}
                  {detail.status === "resolved" && (
                    <SmallButton tone="plain" onClick={() => runAsync(() => updateStaffCaseStatusApi(detail.caseCode, "closed").then((r) => { if (r.ok) void afterCaseMutation(r.data); return r; }), `Case ${detail.caseCode} closed.`)}>
                      Close
                    </SmallButton>
                  )}
                  {detail.linkedOrder && (
                    <SmallButton tone="plain" onClick={() => setShowRefundBox((v) => !v)}>
                      Request Refund
                    </SmallButton>
                  )}
                  {canEscalate && (
                    <SmallButton tone="plain" onClick={() => setShowEscalateBox((v) => !v)}>
                      <AlertTriangle className="w-3.5 h-3.5" /> Escalate
                    </SmallButton>
                  )}
                  <SmallButton tone="plain" onClick={() => setShowQaBox((v) => !v)}>
                    Publish as public answer
                  </SmallButton>
                  <div className="flex items-center gap-1 ml-auto">
                    <input
                      value={returnCodeInput}
                      onChange={(e) => setReturnCodeInput(e.target.value)}
                      placeholder="RET-..."
                      className="h-8 w-28 rounded-lg border border-gray-300 px-2 text-xs font-mono"
                    />
                    <SmallButton
                      tone="plain"
                      disabled={!returnCodeInput.trim()}
                      onClick={() => runAsync(() => linkReturnToCaseApi(detail.caseCode, returnCodeInput.trim()).then((r) => { if (r.ok) { setReturnCodeInput(""); void afterCaseMutation(r.data); } return r; }), "Return linked.")}
                    >
                      <Link2 className="w-3.5 h-3.5" /> Link Return
                    </SmallButton>
                  </div>
                </div>

                {showQaBox && (
                  <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3 space-y-2 text-xs">
                    <p className="font-bold text-emerald-900">Publish as public product Q&amp;A</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        value={qaSlug}
                        onChange={(e) => setQaSlug(e.target.value)}
                        placeholder="Product slug (e.g. cold-pressed-coconut-oil)"
                        className="h-8 rounded-lg border border-gray-300 px-2 bg-white"
                      />
                      <input
                        value={qaQuestion}
                        onChange={(e) => setQaQuestion(e.target.value)}
                        placeholder="Question shown publicly"
                        className="h-8 rounded-lg border border-gray-300 px-2 bg-white"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={qaAnswer}
                        onChange={(e) => setQaAnswer(e.target.value)}
                        placeholder="Public answer..."
                        className="h-8 flex-1 min-w-[200px] rounded-lg border border-gray-300 px-2 bg-white"
                      />
                      <SmallButton
                        disabled={!qaSlug.trim() || qaQuestion.trim().length < 5 || qaAnswer.trim().length < 2}
                        onClick={() => {
                          void runAsync(
                            () =>
                              publishSupportQaApi(detail.caseCode, {
                                productSlug: qaSlug.trim(),
                                question: qaQuestion.trim(),
                                answer: qaAnswer.trim(),
                              }).then((r) => {
                                if (r.ok) {
                                  setShowQaBox(false);
                                  setQaSlug("");
                                  setQaQuestion("");
                                  setQaAnswer("");
                                }
                                return r;
                              }),
                            "Published to product Q&A."
                          );
                        }}
                      >
                        Publish Q&amp;A
                      </SmallButton>
                    </div>
                  </div>
                )}

                {showRefundBox && detail.linkedOrder && (
                  <div className="rounded-xl bg-blue-50/60 border border-blue-200 p-3 flex flex-wrap items-center gap-2 text-xs">
                    <input
                      type="number"
                      min="1"
                      value={refundAmountRupees}
                      onChange={(e) => setRefundAmountRupees(e.target.value)}
                      placeholder="Amount (₹)"
                      className="h-8 w-28 rounded-lg border border-gray-300 px-2 bg-white"
                    />
                    <input
                      value={refundReason}
                      onChange={(e) => setRefundReason(e.target.value)}
                      placeholder="Reason for Finance refund…"
                      className="h-8 flex-1 min-w-[180px] rounded-lg border border-gray-300 px-2 bg-white"
                    />
                    <SmallButton
                      onClick={() => {
                        const paise = Math.round(Number(refundAmountRupees) * 100);
                        if (!(paise > 0) || refundReason.trim().length < 3) return;
                        void runAsync(
                          () => requestRefundFromCaseApi(detail.caseCode, paise, refundReason.trim()).then((r) => {
                            if (r.ok) {
                              setShowRefundBox(false);
                              setRefundAmountRupees("");
                              setRefundReason("");
                              void afterCaseMutation();
                            }
                            return r;
                          }),
                          "Refund request sent to Finance."
                        );
                      }}
                    >
                      Submit Refund Request
                    </SmallButton>
                  </div>
                )}

                {showEscalateBox && canEscalate && (
                  <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3 flex flex-wrap items-center gap-2 text-xs">
                    <input
                      value={escalateReason}
                      onChange={(e) => setEscalateReason(e.target.value)}
                      placeholder="Escalation reason…"
                      className="h-8 flex-1 min-w-[180px] rounded-lg border border-gray-300 px-2 bg-white"
                    />
                    <SmallButton
                      onClick={() => {
                        if (escalateReason.trim().length < 3) return;
                        void runAsync(
                          () => escalateStaffCaseApi(detail.caseCode, escalateReason.trim()).then((r) => {
                            if (r.ok) {
                              setShowEscalateBox(false);
                              setEscalateReason("");
                              void afterCaseMutation(r.data);
                            }
                            return r;
                          }),
                          "Case escalated."
                        );
                      }}
                    >
                      Confirm Escalate
                    </SmallButton>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function LocalSupportDeskView() {
  const actor = useSupportActor();
  const cases = useHm((s) => s.supportCases);
  const orders = useHm((s) => s.orders);
  const { msg, runAsync } = useHubAction();

  const [orderId, setOrderId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [subject, setSubject] = useState("");
  const [priority, setPriority] = useState<"Low" | "Medium" | "High" | "Critical">("Medium");
  const [replyTexts, setReplyTexts] = useState<Record<string, string>>({});
  const [internalFlag, setInternalFlag] = useState<Record<string, boolean>>({});

  return (
    <div className="space-y-4" data-testid="support-cases">
      <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-3">
        <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <LifeBuoy className="w-4 h-4 text-emerald-700" />
          Open Support Case
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-2 text-xs">
          <select value={orderId} onChange={(e) => setOrderId(e.target.value)} className="h-9 rounded-lg border border-gray-300 px-2">
            <option value="">General (no order)</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.id} ({o.customerName})</option>)}
          </select>
          <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Customer name (if no order)" className="h-9 rounded-lg border border-gray-300 px-2" />
          <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="Phone (if no order)" className="h-9 rounded-lg border border-gray-300 px-2" />
          <select value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)} className="h-9 rounded-lg border border-gray-300 px-2">
            <option value="Low">Low</option>
            <option value="Medium">Medium</option>
            <option value="High">High</option>
            <option value="Critical">Critical</option>
          </select>
          <SmallButton
            onClick={() =>
              runAsync(
                () =>
                  createSupportCase(actor, orderId, subject || "Customer assistance", {
                    customerName: customerName || undefined,
                    customerPhone: customerPhone || undefined,
                    category: "Delivery",
                    priority,
                  }),
                "Support case opened."
              ).then((ok: boolean) => {
                if (ok) setSubject("");
              })
            }
          >
            Create Case
          </SmallButton>
        </div>
        <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Case summary / complaint description…" className="h-9 w-full rounded-lg border border-gray-300 px-3 text-xs" />
      </div>

      <ActionMessage msg={msg} />

      <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-3">
        <h3 className="text-sm font-bold text-gray-900">Support Cases ({cases.length})</h3>
        {cases.length === 0 ? (
          <EmptyNote>No support cases yet.</EmptyNote>
        ) : (
          <div className="divide-y divide-gray-100">
            {cases.map((c) => (
              <div key={c.id} className="py-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <strong className="font-mono text-sm">{c.id}</strong>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${c.priority === "High" || c.priority === "Critical" ? "bg-red-100 text-red-800" : "bg-gray-100 text-gray-700"}`}>
                        {c.priority}
                      </span>
                      {c.orderId ? (
                        <>· Order <Link to={`/portal/orders/${encodeURIComponent(c.orderId)}`} className="font-mono font-bold text-blue-700 underline">{c.orderId}</Link></>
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
                    <SmallButton tone="plain" onClick={() => runAsync(() => routeSupportCase(actor, c.id, "warehouse"), `Routed ${c.id} to Warehouse.`)}>Route WH</SmallButton>
                    <SmallButton tone="plain" onClick={() => runAsync(() => routeSupportCase(actor, c.id, "finance"), `Routed ${c.id} to Finance.`)}>Route Finance</SmallButton>
                    {c.status !== "resolved" && (
                      <SmallButton onClick={() => runAsync(() => resolveSupportCase(actor, c.id, "Resolved by Support"), `Case ${c.id} resolved.`)}>Resolve</SmallButton>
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
                  <input value={replyTexts[c.id] ?? ""} onChange={(e) => setReplyTexts({ ...replyTexts, [c.id]: e.target.value })} placeholder="Type reply or internal note…" className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
                  <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-600">
                    <input type="checkbox" checked={Boolean(internalFlag[c.id])} onChange={(e) => setInternalFlag({ ...internalFlag, [c.id]: e.target.checked })} />
                    Internal note
                  </label>
                  <SmallButton
                    onClick={() =>
                      runAsync(() => replySupportCase(actor, c.id, replyTexts[c.id] ?? "", Boolean(internalFlag[c.id])), "Reply posted.").then((ok: boolean) => {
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
  const apiMode = isApiDataSource();
  const actor = useSupportActor();
  const localReturns = useHm((s) => s.returns);
  const partners = useMemo(() => staffList().filter((s) => ROLES[s.role].portal === "delivery" && s.active), []);
  const { msg, runAsync } = useHubAction();
  const [apiReturns, setApiReturns] = useState<StaffReturnItem[]>([]);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [partnerSelect, setPartnerSelect] = useState<Record<string, string>>({});

  const loadApiReturns = useCallback(async () => {
    if (!apiMode) return;
    const res = await listStaffReturnsApi();
    if (res.ok) setApiReturns(res.data.items ?? []);
  }, [apiMode]);

  useEffect(() => {
    void loadApiReturns();
    const onRefresh = () => void loadApiReturns();
    window.addEventListener("hm:staff-refresh", onRefresh);
    return () => window.removeEventListener("hm:staff-refresh", onRefresh);
  }, [loadApiReturns]);

  const rows = apiMode
    ? apiReturns.map((r) => ({
        id: r.returnCode,
        orderId: r.orderCode,
        amount: r.amountPaise ? Math.round(r.amountPaise / 100) : 0,
        status: r.status,
        reason: r.reason,
      }))
    : localReturns;

  return (
    <div className="space-y-4 rounded-2xl bg-white border border-gray-200 p-4" data-testid="support-returns">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <RotateCcw className="w-4 h-4 text-blue-700" />
          Customer Return Requests ({rows.length})
        </h3>
        <span className="text-xs text-gray-500">Support approves/rejects; Delivery picks up; QC inspects before Finance releases refunds.</span>
      </div>
      <ActionMessage msg={msg} />
      {rows.length === 0 ? (
        <EmptyNote>No customer return requests yet.</EmptyNote>
      ) : (
        <div className="divide-y divide-gray-100">
          {rows.map((r) => {
            const pSel = partnerSelect[r.id] ?? partners[0]?.employeeId ?? "";
            return (
              <div key={r.id} className="py-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="font-mono text-sm">{r.id}</strong> · Order{" "}
                    <Link to={`/portal/orders/${encodeURIComponent(r.orderId)}`} className="font-mono font-bold text-blue-700 underline">
                      {r.orderId}
                    </Link>{" "}
                    {r.amount > 0 && <>· {formatINR(r.amount)}</>} · Status: <strong className="uppercase">{r.status.replace(/_/g, " ")}</strong>
                    <p className="text-gray-600">Reason: {r.reason}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {r.status === "requested" && (
                      <>
                        <SmallButton onClick={() => runAsync(() => decideReturn(actor, r.id, true, "Approved within policy").then((res) => { if (res.ok) void loadApiReturns(); return res; }), `Return ${r.id} approved.`)}>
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
                        <SmallButton onClick={() => runAsync(() => assignReturnPickup(actor, r.id, pSel).then((res) => { if (res.ok) void loadApiReturns(); return res; }), `Reverse pickup assigned for ${r.id}.`)}>
                          Assign Reverse Pickup
                        </SmallButton>
                      </>
                    )}
                  </div>
                </div>
                {rejectId === r.id && (
                  <div className="flex gap-2">
                    <input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Rejection reason…" className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
                    <SmallButton tone="danger" onClick={() => runAsync(() => decideReturn(actor, r.id, false, rejectReason).then((res) => { if (res.ok) { setRejectId(null); void loadApiReturns(); } return res; }))}>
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
