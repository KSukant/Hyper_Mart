import { isApiDataSource } from "@/lib/api/http";

interface Res {
  error: string | undefined;
  loading: boolean;
  reload: () => Promise<void>;
}

/** Shown only in api mode: a short loading line, or the backend's error with a retry. Nothing in local mode. */
export function AdminLoadState({ resources, what }: { resources: Res[]; what: string }) {
  if (!isApiDataSource()) return null;
  const failed = resources.find((r) => r.error);
  if (failed) {
    return (
      <div
        role="alert"
        data-testid="admin-load-error"
        className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700"
      >
        <span>Could not load {what}: {failed.error}</span>
        <button
          type="button"
          onClick={() => void Promise.all(resources.map((r) => r.reload()))}
          className="rounded-lg border border-rose-300 bg-white px-3 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100"
        >
          Retry
        </button>
      </div>
    );
  }
  if (resources.some((r) => r.loading)) {
    return (
      <p data-testid="admin-loading" className="text-xs font-semibold text-neutral-500">
        Loading {what}…
      </p>
    );
  }
  return null;
}
