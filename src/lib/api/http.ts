import type { ActionErrorCode } from "@/lib/orderFlow";
import type { ApiResult } from "./types";

declare const __HM_DATA_SOURCE__: string | undefined;

export type DataSourceMode = "local" | "api";

const rawDataSource =
  typeof __HM_DATA_SOURCE__ !== "undefined"
    ? __HM_DATA_SOURCE__
    : typeof process !== "undefined"
      ? process.env?.VITE_DATA_SOURCE
      : "local";

export const DATA_SOURCE: DataSourceMode = rawDataSource === "api" ? "api" : "local";

export function isApiDataSource(): boolean {
  return DATA_SOURCE === "api";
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

/**
 * Single switch seam per API call:
 * - When VITE_DATA_SOURCE=local (default), runs `localFn()`.
 * - When VITE_DATA_SOURCE=api, calls `apiFn()`.
 */
export async function withDataSource<T>(
  localFn: () => Promise<ApiResult<T>> | ApiResult<T>,
  apiFn: () => Promise<ApiResult<T>>
): Promise<ApiResult<T>> {
  if (isApiDataSource()) {
    return apiFn();
  }
  return await localFn();
}
