import { AdminOutboxPanel } from "@/components/admin/AdminOutboxPanel";
import { isApiDataSource } from "@/lib/api/http";

export default function Page() {
  if (!isApiDataSource()) {
    return (
      <div className="space-y-2">
        <h1 className="text-2xl font-bold text-[#202A25] tracking-tight">Notification outbox</h1>
        <p className="text-xs text-[#6B756F]">This page reads from the backend. Switch the app to api mode to use it.</p>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wider text-[#07563B]">System • Notifications</div>
        <h1 className="text-2xl font-bold text-[#202A25] tracking-tight mt-1">Notification outbox</h1>
        <p className="text-xs text-[#6B756F] mt-0.5">Messages waiting, sent, failed or dead, and the background jobs that send them.</p>
      </div>
      <AdminOutboxPanel />
    </div>
  );
}
