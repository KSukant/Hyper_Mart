import { create } from "zustand";
import type { HmNotification } from "@/store/hmTypes";
import { apiRequest } from "./http";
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

type SseListener = (eventName: string, data: unknown) => void;

const sseListeners = new Set<SseListener>();
let sharedEs: EventSource | null = null;
let sharedRetryTimer: number | null = null;
let sharedBackoffMs = 1500;
let sharedOpened = false;
let focusBound = false;

function dispatchSse(eventName: string, data: unknown): void {
  for (const listener of Array.from(sseListeners)) {
    listener(eventName, data);
  }
}

function onWindowFocus(): void {
  dispatchSse("focus", null);
}

function openSharedSse(): void {
  if (sseListeners.size === 0 || sharedEs) return;
  try {
    const es = new EventSource("/api/v1/events/customer", { withCredentials: true });
    sharedEs = es;
    es.onopen = () => {
      sharedBackoffMs = 1500;
      // The server does not replay events missed while disconnected: re-sync.
      if (sharedOpened) dispatchSse("reconnect", null);
      sharedOpened = true;
    };
    es.onmessage = (ev) => {
      try {
        dispatchSse("message", JSON.parse(ev.data));
      } catch {
        dispatchSse("message", ev.data);
      }
    };
    es.addEventListener("order.status_changed", (ev) => dispatchSse("order", ev));
    es.addEventListener("order.updated", (ev) => dispatchSse("order", ev));
    es.addEventListener("substitution.requested", (ev) => dispatchSse("substitution", ev));
    es.addEventListener("substitution.decided", (ev) => dispatchSse("substitution", ev));
    es.addEventListener("notification.order.confirmed", (ev) => dispatchSse("order", ev));
    es.addEventListener("notification.delivery.update", (ev) => dispatchSse("delivery", ev));
    es.addEventListener("notification.support.update", (ev) => dispatchSse("support", ev));
    es.addEventListener("return.updated", (ev) => dispatchSse("return", ev));
    es.addEventListener("return.handover", (ev) => dispatchSse("return", ev));
    es.addEventListener("notification.return.update", (ev) => dispatchSse("return", ev));
    es.addEventListener("notification.refund.approved", (ev) => dispatchSse("refund", ev));
    es.addEventListener("notification.refund.processed", (ev) => dispatchSse("refund", ev));
    es.onerror = () => {
      es.close();
      if (sharedEs === es) sharedEs = null;
      if (sseListeners.size > 0 && sharedRetryTimer === null) {
        sharedRetryTimer = window.setTimeout(() => {
          sharedRetryTimer = null;
          sharedBackoffMs = Math.min(30_000, sharedBackoffMs * 2);
          openSharedSse();
        }, sharedBackoffMs);
      }
    };
  } catch {
    // Ignore EventSource errors in unsupported environments
  }
}

export function connectCustomerSse(onEvent: SseListener): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  sseListeners.add(onEvent);
  if (!focusBound) {
    window.addEventListener("focus", onWindowFocus);
    focusBound = true;
  }
  openSharedSse();

  return () => {
    sseListeners.delete(onEvent);
    if (sseListeners.size === 0) {
      if (focusBound) {
        window.removeEventListener("focus", onWindowFocus);
        focusBound = false;
      }
      if (sharedRetryTimer !== null) {
        window.clearTimeout(sharedRetryTimer);
        sharedRetryTimer = null;
      }
      sharedEs?.close();
      sharedEs = null;
      sharedOpened = false;
      sharedBackoffMs = 1500;
    }
  };
}
