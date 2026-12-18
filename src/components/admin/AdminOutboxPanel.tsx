import { useState } from "react";
import { describeApiError, useAdminResource } from "@/lib/api/adminSync";
import { retryOutboxApi } from "@/lib/api/adminGovernance";
import { AdminLoadState } from "@/components/admin/AdminLoadState";

const BTN = "px-2.5 py-1 rounded-lg border border-[#E1E8E1] bg-white text-[11px] font-bold text-[#07563B] hover:bg-[#EAF5E9] disabled:opacity-50";

/** Notification outbox: counts, failed/dead messages with a retry, and the background jobs. */
export function AdminOutboxPanel() {
  const outbox = useAdminResource("outbox");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const data = outbox.data;

  const retry = async (id: string) => {
    const res = await retryOutboxApi(id);
    setNotice(res.ok ? { ok: true, text: "Message queued again." } : { ok: false, text: describeApiError(res.error) });
  };

  return (
    <div className="space-y-4" data-testid="outbox-panel">
      <AdminLoadState resources={[outbox]} what="the notification outbox" />
      {notice && <p role={notice.ok ? "status" : "alert"} className={`text-xs font-semibold ${notice.ok ? "text-emerald-800" : "text-rose-700"}`}>{notice.text}</p>}
      {data && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3" data-testid="outbox-counts">
            {(["queued", "sent", "failed", "dead"] as const).map((k) => (
              <div key={k} className="rounded-2xl bg-white border border-[#E1E8E1] shadow-xs p-4">
                <div className="text-[11px] uppercase tracking-wider font-semibold text-[#6B756F]">{k}</div>
                <div className={`text-2xl font-bold ${k === "dead" && (data.counts[k] ?? 0) > 0 ? "text-rose-700" : "text-[#202A25]"}`}>{data.counts[k] ?? 0}</div>
              </div>
            ))}
          </div>
          <div className="rounded-2xl bg-white border border-[#E1E8E1] shadow-xs p-5 text-xs">
            <h3 className="text-base font-bold text-[#202A25] mb-3">Failed and dead messages</h3>
            {data.recentIssues.length === 0 ? (
              <p className="text-[#6B756F]">Nothing stuck. All messages are going out.</p>
            ) : (
              <table className="w-full text-left">
                <thead className="text-[#6B756F]"><tr><th className="py-1">Event</th><th>Channel</th><th>Status</th><th>Attempts</th><th>Last error</th><th /></tr></thead>
                <tbody className="divide-y divide-[#E1E8E1]">
                  {data.recentIssues.map((r) => (
                    <tr key={r.id} data-testid="outbox-issue">
                      <td className="py-2 font-mono">{r.eventType}</td>
                      <td>{r.channel}</td>
                      <td className={r.status === "dead" ? "font-bold text-rose-700" : "font-bold text-amber-700"}>{r.status}</td>
                      <td>{r.attempts}</td>
                      <td className="text-[#6B756F]">{r.lastError ?? "—"}</td>
                      <td className="text-right">{r.status === "dead" && <button type="button" className={BTN} onClick={() => void retry(r.id)}>Retry</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="rounded-2xl bg-white border border-[#E1E8E1] shadow-xs p-5 text-xs">
            <h3 className="text-base font-bold text-[#202A25] mb-3">Background jobs</h3>
            <ul className="divide-y divide-[#E1E8E1]">
              {data.jobs.map((j) => (
                <li key={j.jobName} className="py-2 flex justify-between gap-3">
                  <span className="font-mono font-semibold">{j.jobName}</span>
                  <span className={j.lastError ? "text-rose-700" : "text-[#6B756F]"}>{j.status}{j.lastError ? ` · ${j.lastError}` : ""}</span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
