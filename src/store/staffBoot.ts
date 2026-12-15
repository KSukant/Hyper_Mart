import { useEffect } from "react";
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
    booted = Promise.all([
      useStaffSession.persist.rehydrate(),
      useHm.persist.rehydrate(),
      useHub.persist.rehydrate(),
      useOrders.persist.rehydrate(),
    ]).then(() => {
      useHm.getState().syncLegacyOrders();
    });
    syncAcrossTabs([useStaffSession, useHm, useHub, useOrders]);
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
  useEffect(() => {
    void bootStaffStores();
  }, []);
  return hydrated;
}
