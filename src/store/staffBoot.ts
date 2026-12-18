import { useEffect } from "react";
import { addUnauthorizedHandler, isApiDataSource } from "@/lib/api/http";
import { useStaffSession } from "./staffSession";
import { useHub } from "./hub";
import { useOrders } from "./index";
import { initHmSync, useHm } from "./hm";
import { syncAcrossTabs } from "./persistStorage";
import { verifySampleConsistency } from "../lib/seed/verifySampleConsistency";

let booted: Promise<void> | null = null;

/** Rehydrate staff + unified hm stores once per page load and keep them in step across tabs. */
export function bootStaffStores(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (!booted) {
    initHmSync();
    const api = isApiDataSource();
    booted = Promise.all([
      useStaffSession.persist.rehydrate(),
      // api mode: whatever local-mode data sits in this browser is not this deployment's data.
      api ? Promise.resolve() : useHm.persist.rehydrate(),
      useHub.persist.rehydrate(),
      useOrders.persist.rehydrate(),
    ]).then(async () => {
      useHm.getState().syncLegacyOrders();
      if (isApiDataSource()) {
        // The server's session cookie is the truth; saved local sessions are only a hint.
        addUnauthorizedHandler(() => {
          const { sessions, signOut } = useStaffSession.getState();
          const portal = Object.keys(sessions)[0] as keyof typeof sessions | undefined;
          if (portal) signOut(portal, "Your session ended. Please sign in again.");
        });
        await useStaffSession.getState().restoreApi();
      }
    });
    syncAcrossTabs(api ? [useStaffSession, useHub, useOrders] : [useStaffSession, useHm, useHub, useOrders]);
    (window as unknown as {
      __hm?: typeof useHm;
      __hub?: typeof useHub;
      __verifySamples?: typeof verifySampleConsistency;
    }).__hm = useHm;
    (window as unknown as { __hub?: typeof useHub }).__hub = useHub;
    (window as unknown as { __verifySamples?: typeof verifySampleConsistency }).__verifySamples =
      verifySampleConsistency;
  }
  return booted;
}

/** Returns true once the staff session has been read from storage. */
export function useStaffReady(): boolean {
  const hydrated = useStaffSession((s) => s.hydrated);
  const restored = useStaffSession((s) => s.apiRestored);
  useEffect(() => {
    void bootStaffStores();
  }, []);
  return hydrated && restored;
}
