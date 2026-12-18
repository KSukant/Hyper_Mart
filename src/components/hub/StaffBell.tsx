import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { useHm } from "@/store/hm";
import { markAllStaffNotificationsRead, markStaffNotificationRead } from "@/lib/api/staffSync";
import { cn } from "@/lib/cn";

/**
 * The staff notification bell in api mode: the backend's notifications for the signed-in member,
 * with an unread count, and a click marks one (or all) as read.
 */
export function StaffBell({ className }: { className?: string }) {
  const notifications = useHm((s) => s.notifications);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const unread = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  return (
    <div className={cn("relative", className)} ref={ref} data-testid="staff-bell">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative rounded-xl p-2 text-gray-600 transition hover:bg-gray-100 hover:text-gray-950"
        aria-label="View notifications"
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span
            data-testid="staff-bell-unread"
            className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-black text-white ring-2 ring-white"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 rounded-2xl border border-gray-200 bg-white py-2 shadow-xl">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2">
            <span className="text-xs font-bold text-gray-900">Notifications</span>
            {unread > 0 && (
              <button
                type="button"
                onClick={() => void markAllStaffNotificationsRead()}
                className="text-[11px] font-bold text-emerald-700 hover:underline"
              >
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-72 divide-y divide-gray-50 overflow-y-auto">
            {notifications.length === 0 && <p className="px-4 py-6 text-center text-xs text-gray-500">Nothing new.</p>}
            {notifications.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => void markStaffNotificationRead(n.id)}
                className={cn("block w-full space-y-0.5 p-3 text-left text-xs transition hover:bg-gray-50", !n.read && "bg-emerald-50/50")}
              >
                <span className="block text-[11px] leading-snug text-gray-800">{n.message}</span>
                <span className="block font-mono text-[10px] text-gray-400">{new Date(n.at).toLocaleString()}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
