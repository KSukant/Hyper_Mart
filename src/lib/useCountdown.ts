import { useEffect, useState } from "react";

/** Seconds left until an ISO timestamp (ticks every second). */
export function useSecondsLeft(until: string | null | undefined): number | null {
  const target = until ? new Date(until).getTime() : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (target === null) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [target]);
  if (target === null) return null;
  return Math.max(0, Math.ceil((target - now) / 1000));
}

export function formatClock(secondsLeft: number): string {
  const m = Math.floor(secondsLeft / 60);
  const s = secondsLeft % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** m:ss under 10 min, otherwise a friendly IST time ("until 8:45 PM"). */
export function formatCountdown(until: string | null | undefined, secondsLeft: number | null): string {
  if (!until || secondsLeft === null) return "";
  if (secondsLeft < 600) return formatClock(secondsLeft);
  const t = new Date(until).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
  return `until ${t.toUpperCase()}`;
}
