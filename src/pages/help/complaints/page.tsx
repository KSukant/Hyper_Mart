import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  CheckCircle2,
  Clock,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  Send,
} from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { btn, EmptyState, inputCls, LinkButton, toast } from "@/components/ui/primitives";
import {
  fetchMyComplaintDetailApi,
  fetchMyComplaintsApi,
  markComplaintResolvedApi,
  replyMyComplaintApi,
  type CustomerComplaintDetail,
  type CustomerComplaintSummary,
} from "@/lib/api/help";
import { isApiDataSource } from "@/lib/api/http";
import { connectCustomerSse, fetchCustomerNotificationsApi } from "@/lib/api/notifications";
import { formatDay, formatTime } from "@/lib/format";
import { useAuth } from "@/store";
import { useSignInModal } from "@/store/signInModal";

function statusTone(status: string): string {
  switch (status) {
    case "resolved":
    case "closed":
      return "bg-emerald-50 text-emerald-800 border-emerald-200";
    case "in_progress":
    case "routed":
      return "bg-blue-50 text-blue-800 border-blue-200";
    case "waiting_for_you":
      return "bg-amber-50 text-amber-800 border-amber-200";
    default:
      return "bg-neutral-100 text-ink border-line";
  }
}

export default function MyComplaintsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedCodeParam = searchParams.get("case") ?? "";

  const customerId = useAuth((s) => s.customerId);
  const sessionRestored = useAuth((s) => s.sessionRestored);
  const openSignInModal = useSignInModal((s) => s.openSignInModal);

  const [cases, setCases] = useState<CustomerComplaintSummary[]>([]);
  const [selectedCode, setSelectedCode] = useState<string>(selectedCodeParam);
  const [detail, setDetail] = useState<CustomerComplaintDetail | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [replyBody, setReplyBody] = useState("");
  const [sending, setSending] = useState(false);
  const [resolving, setResolving] = useState(false);

  const loadList = useCallback(async () => {
    const res = await fetchMyComplaintsApi();
    if (res.ok) {
      setCases(res.data.items);
      if (!selectedCode && res.data.items.length > 0) {
        const initial = selectedCodeParam || res.data.items[0].caseCode;
        setSelectedCode(initial);
      }
    }
    setLoadingList(false);
  }, [selectedCode, selectedCodeParam]);

  const loadDetail = useCallback(async (code: string) => {
    if (!code) {
      setDetail(null);
      return;
    }
    setLoadingDetail(true);
    const res = await fetchMyComplaintDetailApi(code);
    if (res.ok) setDetail(res.data);
    setLoadingDetail(false);
  }, []);

  useEffect(() => {
    if (!isApiDataSource()) {
      void loadList();
      return;
    }
    if (sessionRestored && !customerId) {
      setLoadingList(false);
      openSignInModal({ reason: "Sign in to view your complaints" });
      return;
    }
    if (customerId) {
      void loadList();
    }
  }, [sessionRestored, customerId, openSignInModal, loadList]);

  useEffect(() => {
    if (selectedCodeParam) setSelectedCode(selectedCodeParam);
  }, [selectedCodeParam]);

  useEffect(() => {
    if (selectedCode) {
      void loadDetail(selectedCode);
    }
  }, [selectedCode, loadDetail]);

  // Live updates via customer SSE + notifications
  useEffect(() => {
    if (!isApiDataSource() || !customerId) return;
    const disconnect = connectCustomerSse(() => {
      void fetchCustomerNotificationsApi();
      void loadList();
      if (selectedCode) void loadDetail(selectedCode);
    });
    const timer = window.setInterval(() => {
      void loadList();
      if (selectedCode) void loadDetail(selectedCode);
    }, 5000);
    return () => {
      disconnect();
      window.clearInterval(timer);
    };
  }, [customerId, selectedCode, loadList, loadDetail]);

  const handleSelectCase = (code: string) => {
    setSelectedCode(code);
    setSearchParams({ case: code });
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !replyBody.trim()) return;
    setSending(true);
    const res = await replyMyComplaintApi(detail.caseCode, replyBody.trim());
    setSending(false);
    if (res.ok) {
      setDetail(res.data);
      setReplyBody("");
      void loadList();
      toast("Reply sent to Support.");
    } else {
      toast(res.error.message);
    }
  };

  const handleMarkResolved = async () => {
    if (!detail) return;
    setResolving(true);
    const res = await markComplaintResolvedApi(detail.caseCode);
    setResolving(false);
    if (res.ok) {
      setDetail(res.data);
      void loadList();
      toast("Complaint marked as resolved.");
    } else {
      toast(res.error.message);
    }
  };

  if (isApiDataSource() && sessionRestored && !customerId) {
    return (
      <TaskPage
        crumbs={[
          { label: "Home", href: "/" },
          { label: "Help Center", href: "/help" },
          { label: "My complaints" },
        ]}
      >
        <div className="mx-auto max-w-lg rounded-3xl border border-line bg-white p-8 text-center shadow-card">
          <Lock className="mx-auto h-8 w-8 text-primary" />
          <h1 className="mt-3 text-xl font-extrabold text-ink">Sign in to view your complaints</h1>
          <p className="mt-1 text-sm text-muted">
            Sign in with your mobile OTP to track your complaints and view live Support replies.
          </p>
          <button
            type="button"
            onClick={() => openSignInModal({ reason: "Sign in to view your complaints" })}
            className={`${btn("primary", "md")} mt-5`}
          >
            Sign in to continue
          </button>
        </div>
      </TaskPage>
    );
  }

  return (
    <TaskPage
      crumbs={[
        { label: "Home", href: "/" },
        { label: "Help Center", href: "/help" },
        { label: "My complaints" },
      ]}
    >
      <title>My Complaints | HyperMart</title>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">My complaints</h1>
          <p className="text-xs text-muted">
            Track your open cases and reply directly to Support. Updates arrive live.
          </p>
        </div>
        <Link to="/help/complaint" className={btn("primary", "sm")}>
          <MessageSquarePlus className="h-4 w-4" />
          Raise a complaint
        </Link>
      </div>

      {loadingList ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-4 h-64 animate-pulse rounded-3xl bg-white" />
          <div className="lg:col-span-8 h-64 animate-pulse rounded-3xl bg-white" />
        </div>
      ) : cases.length === 0 ? (
        <EmptyState
          icon={<MessageSquare className="h-7 w-7" />}
          title="No complaints yet"
          action={<LinkButton href="/help/complaint">Raise a complaint</LinkButton>}
        >
          <p className="text-sm text-muted">
            If something goes wrong with an order, you can raise a complaint from here or any order page.
          </p>
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Case List */}
          <aside className="lg:col-span-4 space-y-2.5">
            {cases.map((c) => {
              const active = c.caseCode === selectedCode;
              return (
                <button
                  key={c.caseCode}
                  type="button"
                  onClick={() => handleSelectCase(c.caseCode)}
                  className={`w-full text-left rounded-2xl border p-4 transition ${
                    active
                      ? "border-primary bg-primary-tint/50 shadow-sm"
                      : "border-line/80 bg-white hover:bg-bg/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-extrabold text-ink">{c.caseCode}</span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${statusTone(c.status)}`}
                    >
                      {c.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  <p className="mt-1 text-xs font-semibold text-ink capitalize">
                    {c.category.replace(/_/g, " ")}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    {c.orderCode ? `Order ${c.orderCode}` : "General enquiry"} · {formatDay(c.createdAt)}
                  </p>
                </button>
              );
            })}
          </aside>

          {/* Case Detail */}
          <section className="lg:col-span-8 rounded-3xl border border-line bg-white p-5 sm:p-6 shadow-card">
            {loadingDetail && !detail ? (
              <div className="h-64 animate-pulse rounded-2xl bg-bg" />
            ) : !detail ? (
              <p className="text-sm text-muted">Select a complaint to view details.</p>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-mono text-lg font-extrabold text-ink">{detail.caseCode}</h2>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${statusTone(detail.status)}`}
                      >
                        {detail.status.replace(/_/g, " ")}
                      </span>
                      <span className="rounded-full bg-bg px-2.5 py-0.5 text-[11px] font-semibold text-muted capitalize">
                        {detail.priority} priority
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Issue: <strong className="capitalize text-ink">{detail.category.replace(/_/g, " ")}</strong>
                      {detail.orderCode && (
                        <>
                          {" "}
                          · Order{" "}
                          <Link to={`/orders/${encodeURIComponent(detail.orderCode)}`} className="font-mono font-bold text-primary underline">
                            {detail.orderCode}
                          </Link>
                        </>
                      )}
                    </p>
                    {detail.slaDueAt && (
                      <p className="mt-1 flex items-center gap-1 text-[11px] text-muted">
                        <Clock className="h-3.5 w-3.5 text-primary" />
                        Response SLA target: {formatDay(detail.slaDueAt)} {formatTime(detail.slaDueAt)}
                      </p>
                    )}
                  </div>

                  {detail.status !== "resolved" && detail.status !== "closed" && (
                    <button
                      type="button"
                      disabled={resolving}
                      onClick={() => void handleMarkResolved()}
                      className={btn("secondary", "sm")}
                    >
                      <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                      {resolving ? "Updating..." : "Mark as resolved"}
                    </button>
                  )}
                </div>

                {/* Conversation Thread (customer + support replies only) */}
                <div className="space-y-3" data-testid="complaint-thread">
                  {detail.messages.map((m, idx) => {
                    const isCustomer = m.authorRole === "customer";
                    return (
                      <div
                        key={`${m.at}-${idx}`}
                        className={`rounded-2xl p-3.5 text-xs ${
                          isCustomer
                            ? "bg-primary-tint/50 border border-primary/20 ml-4 sm:ml-8"
                            : "bg-bg border border-line mr-4 sm:mr-8"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-muted mb-1">
                          <strong className="text-ink uppercase">
                            {isCustomer ? "You" : "HyperMart Support"}
                          </strong>
                          <span>
                            {formatDay(m.at)} {formatTime(m.at)}
                          </span>
                        </div>
                        <p className="text-sm text-ink whitespace-pre-wrap">{m.body}</p>
                      </div>
                    );
                  })}
                </div>

                {/* Reply / Reopen Box */}
                <form onSubmit={handleReply} className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-line">
                  <input
                    type="text"
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder={
                      detail.status === "resolved" || detail.status === "closed"
                        ? "Reply to reopen this complaint..."
                        : "Write a reply to Support..."
                    }
                    className={`${inputCls} flex-1`}
                  />
                  <button
                    type="submit"
                    disabled={sending || !replyBody.trim()}
                    className={btn("primary", "md")}
                  >
                    <Send className="h-4 w-4" />
                    {sending
                      ? "Sending..."
                      : detail.status === "resolved" || detail.status === "closed"
                        ? "Reply & reopen"
                        : "Send reply"}
                  </button>
                </form>
              </div>
            )}
          </section>
        </div>
      )}
    </TaskPage>
  );
}
