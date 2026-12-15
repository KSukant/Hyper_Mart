"use client";
import { useEffect } from "react";
import { useStaffSession } from "./staffSession";
import { useHub } from "./hub";
import { useOrders } from "./index";
import { syncAcrossTabs } from "./persistStorage";

let booted: Promise<void> | null = null;

/** Rehydrate staff + hub stores once per page load and keep them in step across tabs. */
export function bootStaffStores(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (!booted) {
    booted = Promise.all([
      useStaffSession.persist.rehydrate(),
      useHub.persist.rehydrate(),
      useOrders.persist.rehydrate(),
    ]).then(() => undefined);
    syncAcrossTabs([useStaffSession, useHub, useOrders]);
    // Test/debug hook: lets e2e tests call store actions directly to prove the
    // permission checks don't rely on hidden buttons. Demo data only.
    (window as unknown as { __hub?: typeof useHub }).__hub = useHub;
  }
  return booted;
}

/** Returns true once the staff session has been read from storage. */
export function useStaffReady(): boolean {
  const hydrated = useStaffSession((s) => s.hydrated);
  useEffect(() => {
    void bootStaffStores();
  }, []);
  return hydrated;
}
