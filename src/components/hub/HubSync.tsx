"use client";
import { useEffect } from "react";
import { useHub } from "@/store/hub";
import { useStaffSession } from "@/store/staffSession";

/** Loads the shared hub and staff sessions from this browser, and keeps every open tab in step:
 *  when one tab changes the hub, the others reload it from localStorage. */
export function HubSync() {
  useEffect(() => {
    Promise.all([useHub.persist.rehydrate(), useStaffSession.persist.rehydrate()]).finally(() =>
      useStaffSession.setState({ hydrated: true }),
    );
    const onStorage = (e: StorageEvent) => {
      if (e.key === "hm-hub") useHub.persist.rehydrate();
      if (e.key === "hm-staff-session") useStaffSession.persist.rehydrate();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  return null;
}
