import { useShallow } from "zustand/react/shallow";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useLocation, useMember } from "@/store";
import { useHm } from "@/store/hm";
import { getCity, getPincodeArea } from "./catalog";

/**
 * A fixed timestamp baked into both the server and client bundles at build time
 * (next.config.mjs). Pages render with it on the server and on the first client
 * render, so the HTML always hydrates cleanly; the real clock takes over after mount.
 */
const RENDER_EPOCH = Number(import.meta.env.VITE_RENDER_EPOCH) || 1_767_225_600_000;

/** Current time, refreshed every `everyMs`. Hydration-safe (see RENDER_EPOCH). */
export function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(RENDER_EPOCH);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** Everything a shopping component needs about the customer. */
export function useShopper() {
  const { pincode, cityId, warehouseId } = useLocation(useShallow((s) => ({ pincode: s.pincode, cityId: s.cityId, warehouseId: s.warehouseId })));
  const isMember = useMember((s) => s.isMember);
  useHm((s) => s.catalogOverrides);
  useHm((s) => s.stock);
  const city = getCity(cityId)!;
  const area = getPincodeArea(pincode);
  return { pincode, cityId, warehouseId, isMember, city, area };
}

const subscribe = (cb: () => void) => { window.addEventListener("resize", cb); return () => window.removeEventListener("resize", cb); };
export function useMediaWidth() {
  return useSyncExternalStore(subscribe, () => window.innerWidth, () => 1280);
}
