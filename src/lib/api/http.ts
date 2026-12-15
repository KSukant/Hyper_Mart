import type { ActionErrorCode } from "@/lib/orderFlow";
import type { ApiResult } from "./types";

export type DataSourceMode = "local" | "api";

export const DATA_SOURCE: DataSourceMode =
  import.meta.env.VITE_DATA_SOURCE === "api" ? "api" : "local";

export function isApiDataSource(): boolean {
  return DATA_SOURCE === "api";
}

export async function apiRequest<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  headers?: Record<string, string>
): Promise<ApiResult<T>> {
  const url = `/api${path.startsWith("/") ? path : `/${path}`}`;
  try {
    const res = await fetch(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(headers ?? {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: "include",
    });

    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const errCode = (payload?.error?.code as ActionErrorCode | undefined) ?? mapHttpStatusToErrorCode(res.status);
      const errMsg =
        payload?.error?.message ??
        payload?.detail ??
        `Request failed (${res.status} ${res.statusText})`;
      return { ok: false, error: { code: errCode, message: String(errMsg) } };
    }

    if (payload && typeof payload === "object" && "ok" in payload) {
      return payload as ApiResult<T>;
    }
    return { ok: true, data: (payload?.data ?? payload) as T, message: payload?.message };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "INVALID_STATE",
        message: err instanceof Error ? err.message : "Network error calling backend API.",
      },
    };
  }
}

function mapHttpStatusToErrorCode(status: number): ActionErrorCode {
  if (status === 401 || status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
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
