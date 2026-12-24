import type { ActionErrorCode } from "@/lib/orderFlow";
import type { ApiResult } from "./types";

export type DataSourceMode = "api";

export const DATA_SOURCE: DataSourceMode = "api";

export function isApiDataSource(): boolean {
  return true;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;
const extraUnauthorizedHandlers = new Set<UnauthorizedHandler>();

/** The storefront's handler (signs the customer out). */
export function setUnauthorizedHandler(fn: UnauthorizedHandler | null): void {
  unauthorizedHandler = fn;
}

/** Extra handlers, e.g. the staff portals. Returns a function that removes it. */
export function addUnauthorizedHandler(fn: UnauthorizedHandler): () => void {
  extraUnauthorizedHandlers.add(fn);
  return () => extraUnauthorizedHandlers.delete(fn);
}

function notifyUnauthorized(): void {
  unauthorizedHandler?.();
  extraUnauthorizedHandlers.forEach((fn) => fn());
}

export function getCookieValue(name: string): string | null {
  if (typeof document === "undefined") return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

let idempSeq = 0;
export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  idempSeq += 1;
  return `hm-${Date.now()}-${idempSeq}`;
}

function normalizeV1Path(path: string): string {
  if (path.startsWith("/api/v1/")) return path;
  if (path.startsWith("/api/")) return `/api/v1/${path.slice(5)}`;
  if (path.startsWith("/v1/")) return `/api${path}`;
  return `/api/v1${path.startsWith("/") ? path : `/${path}`}`;
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export async function ensureCsrfToken(): Promise<string | null> {
  const existing = getCookieValue("hm_csrf");
  if (existing) return existing;
  try {
    await fetch("/api/v1/auth/csrf", { method: "GET", credentials: "include" });
  } catch {
    return null;
  }
  return getCookieValue("hm_csrf");
}

export async function apiRequest<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  headers?: Record<string, string>
): Promise<ApiResult<T>> {
  const url = normalizeV1Path(path);
  const reqHeaders: Record<string, string> = {
    ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(headers ?? {}),
  };

  if (WRITE_METHODS.has(method) && !reqHeaders["X-CSRF-Token"]) {
    const csrf = await ensureCsrfToken();
    if (csrf) {
      reqHeaders["X-CSRF-Token"] = csrf;
    }
  }

  try {
    const res = await fetch(url, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: "include",
    });

    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const errCode =
        (payload?.error?.code as string | undefined) ?? mapHttpStatusToErrorCode(res.status);
      let errMsg =
        payload?.error?.message ??
        payload?.detail ??
        `Request failed (${res.status} ${res.statusText})`;
      const details = payload?.error?.details;

      if (res.status === 429) {
        const retryAfter = res.headers.get("Retry-After");
        errMsg = retryAfter
          ? `Too many requests. Please wait ${retryAfter}s and try again.`
          : "Too many requests. Please wait a moment and try again.";
      }

      if (
        res.status === 401 &&
        !url.startsWith("/api/v1/auth/me") &&
        !url.startsWith("/api/v1/auth/customer/otp/") &&
        !url.startsWith("/api/v1/auth/staff/")
      ) {
        notifyUnauthorized();
      }

      return {
        ok: false,
        error: {
          code: errCode,
          message: String(errMsg),
          status: res.status,
          details,
        },
      };
    }

    if (payload && typeof payload === "object" && "ok" in payload) {
      return payload as ApiResult<T>;
    }
    return { ok: true, data: (payload?.data ?? payload) as T, message: payload?.message };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "NETWORK_ERROR",
        message:
          err instanceof Error && err.message
            ? `Unable to reach HyperMart server (${err.message}).`
            : "Unable to reach HyperMart server. Please check your connection.",
      },
    };
  }
}

function mapHttpStatusToErrorCode(status: number): ActionErrorCode | string {
  if (status === 401) return "UNAUTHORIZED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  if (status === 429) return "RATE_LIMITED";
  if (status === 400 || status === 422) return "VALIDATION_ERROR";
  return "INVALID_STATE";
}

export async function uploadImageApi(
  kind: "product-image" | "pod" | "support-photo" | "feedback-photo" | "grade-photo",
  file: File
): Promise<ApiResult<{ objectKey: string; thumbKey: string; url: string; thumbUrl: string }>> {
  const formData = new FormData();
  formData.append("file", file);
  const reqHeaders: Record<string, string> = {};
  const csrf = await ensureCsrfToken();
  if (csrf) {
    reqHeaders["X-CSRF-Token"] = csrf;
  }
  try {
    const res = await fetch(`/api/v1/uploads/${kind}`, {
      method: "POST",
      headers: reqHeaders,
      body: formData,
      credentials: "include",
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        error: {
          code: (payload?.error?.code as string | undefined) ?? mapHttpStatusToErrorCode(res.status),
          message:
            payload?.error?.message ??
            payload?.detail ??
            `Upload failed (${res.status} ${res.statusText})`,
          status: res.status,
          details: payload?.error?.details,
        },
      };
    }
    if (payload && typeof payload === "object" && "ok" in payload) {
      return payload as ApiResult<{ objectKey: string; thumbKey: string; url: string; thumbUrl: string }>;
    }
    return { ok: true, data: (payload?.data ?? payload) as { objectKey: string; thumbKey: string; url: string; thumbUrl: string } };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "NETWORK_ERROR",
        message:
          err instanceof Error && err.message
            ? `Unable to upload image (${err.message}).`
            : "Unable to upload image.",
      },
    };
  }
}

/**
 * Backend-only data source wrapper (local demo mode removed in Phase 9C).
 */
export async function withDataSource<T>(
  _localFn: () => Promise<ApiResult<T>> | ApiResult<T>,
  apiFn: () => Promise<ApiResult<T>>
): Promise<ApiResult<T>> {
  return apiFn();
}
