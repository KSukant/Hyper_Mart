const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

/** ₹1,24,999 — integer rupees only, never decimals. */
export const formatINR = (rupees: number) => inr.format(Math.round(rupees));

const toDate = (d: string | Date) => (typeof d === "string" ? new Date(d.length === 10 ? d + "T12:00:00+05:30" : d) : d);

const IST = "Asia/Kolkata";
const istParts = (d: string | Date) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: IST,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).formatToParts(toDate(d));
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return map;
};

/** "28 Oct" */
export const formatDate = (d: string | Date) => { const p = istParts(d); return `${p.day} ${p.month}`; };
/** "Tue, 28 Oct" */
export const formatDay = (d: string | Date) => { const p = istParts(d); return `${p.weekday}, ${p.day} ${p.month}`; };
/** "2:30 PM" */
export const formatTime = (d: string | Date) => toDate(d).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit", hour12: true });

/** "02:14:36" or "42 min" under one hour */
export function formatCountdown(ms: number) {
  if (ms <= 0) return "00:00:00";
  const s = Math.floor(ms / 1000);
  if (s < 3600) return `${Math.max(1, Math.ceil(s / 60))} min`;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return [h, m, sec].map((n) => String(n).padStart(2, "0")).join(":");
}

export const splitCountdown = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
};

export const isoDay = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: IST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
export const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

export const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
