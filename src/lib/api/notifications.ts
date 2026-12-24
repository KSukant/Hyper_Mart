import { create } from "zustand";
import type { HmNotification } from "@/store/hmTypes";
import { apiRequest, isApiDataSource } from "./http";
import { mapBackendNotification } from "./mappers";
import type { ApiResult } from "./types";

interface NotificationPreferences {
  marketingEnabled: boolean;
  remindersEnabled: boolean;
  emailEnabled: boolean;
  language: string;
}

interface CustomerNotificationsState {
  items: HmNotification[];
  unreadCount: number;
  loaded: boolean;
  preferences: NotificationPreferences | null;
}

export const useCustomerNotificationsApi = create<CustomerNotificationsState>(() => ({
  items: [],
  unreadCount: 0,
  loaded: false,
  preferences: null,
}));

export async function fetchCustomerNotificationsApi(): Promise<ApiResult<HmNotification[]>> {
  if (!isApiDataSource()) return { ok: true, data: [] };
  const res = await apiRequest<{
    items: Array<{
      notificationCode: string;
      type?: string;
      message: string;
      link?: string | null;
      read: boolean;
      at: string;
    }>;
    unreadCount: number;
  }>("GET", "/notifications/my");
  if (!res.ok) return res;
  const mapped = (res.data.items ?? []).map(mapBackendNotification);
  useCustomerNotificationsApi.setState({
    items: mapped,
    unreadCount: res.data.unreadCount ?? mapped.filter((n) => !n.read).length,
    loaded: true,
  });
  return { ok: true, data: mapped };
}

export async function markCustomerNotificationReadApi(code: string): Promise<ApiResult<{ ok: boolean }>> {
  const res = await apiRequest<{ ok: boolean }>(
    "POST",
    `/notifications/my/${encodeURIComponent(code)}/read`,
    {}
  );
  if (res.ok) {
    await fetchCustomerNotificationsApi();
  }
  return res;
}

export async function markAllCustomerNotificationsReadApi(): Promise<ApiResult<{ ok: boolean }>> {
  const res = await apiRequest<{ ok: boolean }>("POST", "/notifications/my/read-all", {});
  if (res.ok) {
    await fetchCustomerNotificationsApi();
  }
  return res;
}

export async function fetchNotificationPreferencesApi(): Promise<ApiResult<NotificationPreferences>> {
  const res = await apiRequest<NotificationPreferences>("GET", "/notifications/my/preferences");
  if (res.ok) {
    useCustomerNotificationsApi.setState({ preferences: res.data });
  }
  return res;
}

export async function updateNotificationPreferencesApi(
  patch: Partial<NotificationPreferences>
): Promise<ApiResult<NotificationPreferences>> {
  const res = await apiRequest<NotificationPreferences>(
    "PATCH",
    "/notifications/my/preferences",
    patch
  );
  if (res.ok) {
    useCustomerNotificationsApi.setState({ preferences: res.data });
  }
  return res;
}

export function connectCustomerSse(onEvent: (eventName: string, data: unknown) => void): () => void {
  if (typeof window === "undefined" || !isApiDataSource()) {
    return () => {};
  }

  let closed = false;
  let es: EventSource | null = null;
  let retryTimer: number | null = null;
  let backoffMs = 1500;
  let opened = false;

  const open = () => {
    if (closed) return;
    try {
      es = new EventSource("/api/v1/events/customer", { withCredentials: true });
      es.onopen = () => {
        backoffMs = 1500;
        // The server does not replay events missed while disconnected: re-sync.
        if (opened) onEvent("reconnect", null);
        opened = true;
      };
      es.onmessage = (ev) => {
        try {
          onEvent("message", JSON.parse(ev.data));
        } catch {
          onEvent("message", ev.data);
        }
      };
      es.addEventListener("order.status_changed", (ev) => onEvent("order", ev));
      es.addEventListener("order.updated", (ev) => onEvent("order", ev));
      es.addEventListener("substitution.requested", (ev) => onEvent("substitution", ev));
      es.addEventListener("substitution.decided", (ev) => onEvent("substitution", ev));
      es.addEventListener("notification.order.confirmed", (ev) => onEvent("order", ev));
      es.addEventListener("notification.delivery.update", (ev) => onEvent("delivery", ev));
      es.addEventListener("notification.support.update", (ev) => onEvent("support", ev));
      es.addEventListener("return.updated", (ev) => onEvent("return", ev));
      es.addEventListener("return.handover", (ev) => onEvent("return", ev));
      es.addEventListener("notification.return.update", (ev) => onEvent("return", ev));
      es.addEventListener("notification.refund.approved", (ev) => onEvent("refund", ev));
      es.addEventListener("notification.refund.processed", (ev) => onEvent("refund", ev));
      es.onerror = () => {
        es?.close();
        es = null;
        if (!closed) {
          retryTimer = window.setTimeout(() => {
            backoffMs = Math.min(30_000, backoffMs * 2);
            open();
          }, backoffMs);
        }
      };
    } catch {
      // Ignore EventSource errors in unsupported environments
    }
  };

  const onFocus = () => {
    onEvent("focus", null);
  };
  window.addEventListener("focus", onFocus);
  open();

  return () => {
    closed = true;
    window.removeEventListener("focus", onFocus);
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    es?.close();
  };
}
