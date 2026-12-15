"use client";
import { createJSONStorage, type StateStorage } from "zustand/middleware";

/** localStorage that never throws (private mode, blocked storage, quota). */
export const safeLocalStorage: StateStorage = {
  getItem: (k) => {
    try { return localStorage.getItem(k); } catch { return null; }
  },
  setItem: (k, v) => {
    try { localStorage.setItem(k, v); } catch { /* ignore */ }
  },
  removeItem: (k) => {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
  },
};

/**
 * Same as safeLocalStorage, but writes are held back for `wait` ms so a burst of
 * updates (ticking pick lines, typing) costs one JSON.stringify + one write.
 * Pending writes are flushed when the tab is hidden or closed.
 */
export function throttledLocalStorage(wait = 250): StateStorage {
  const pending = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    pending.forEach((v, k) => safeLocalStorage.setItem(k, v));
    pending.clear();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  }
  return {
    getItem: (k) => (pending.has(k) ? pending.get(k)! : safeLocalStorage.getItem(k)),
    setItem: (k, v) => {
      pending.set(k, v);
      if (!timer) timer = setTimeout(flush, wait);
    },
    removeItem: (k) => { pending.delete(k); safeLocalStorage.removeItem(k); },
  };
}

export const jsonStorage = (s: StateStorage = safeLocalStorage) => createJSONStorage(() => s);

type Rehydratable = { persist: { rehydrate: () => Promise<void> | void; getOptions: () => { name?: string } } };

/** Re-read a persisted store whenever another tab writes its key. Returns an unsubscribe function. */
export function syncAcrossTabs(stores: Rehydratable[]): () => void {
  if (typeof window === "undefined") return () => {};
  const byKey = new Map(stores.map((s) => [s.persist.getOptions().name, s]));
  const onStorage = (e: StorageEvent) => {
    if (e.storageArea !== localStorage) return;
    if (e.key === null) { stores.forEach((s) => void s.persist.rehydrate()); return; }
    const s = byKey.get(e.key);
    if (s) void s.persist.rehydrate();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
