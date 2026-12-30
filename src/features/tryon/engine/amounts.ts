import type { TryOnArea } from "./types";

export const AREA_LABELS: Record<TryOnArea, string> = {
  lips: "Lips",
  lip_liner: "Liner",
  cheeks: "Blush",
  eyelids: "Eyes",
  face_base: "Foundation",
};

export const AMOUNT_LABELS: Record<TryOnArea, [string, string, string]> = {
  lips: ["Light", "Right", "Bold"],
  lip_liner: ["Light", "Right", "Bold"],
  cheeks: ["Soft", "Natural", "Bold"],
  eyelids: ["Soft", "Normal", "Bold"],
  face_base: ["Sheer", "Medium", "Full"],
};

export function amountLevels(area: TryOnArea, coveragePct: number): [number, number, number] {
  const c = Math.max(0.05, Math.min(1, coveragePct / 100));
  const round4 = (n: number) => Math.round(n * 10000) / 10000;
  if (area === "lips") {
    return [round4(c * 0.55), round4(c), round4(Math.min(c * 1.35, 0.95))];
  }
  if (area === "lip_liner") {
    const base = Math.min(c * 1.1, 0.95);
    return [round4(base * 0.8), round4(base), round4(Math.min(base * 1.3, 0.95))];
  }
  if (area === "cheeks") {
    return [round4(c * 0.5), round4(c * 0.8), round4(Math.min(c * 1.15, 0.85))];
  }
  if (area === "eyelids") {
    return [round4(c * 0.5), round4(c * 0.8), round4(Math.min(c * 1.2, 0.9))];
  }
  // face_base
  return [round4(c * 0.45), round4(c * 0.75), round4(Math.min(c, 0.9))];
}
