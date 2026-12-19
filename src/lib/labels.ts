export function formatWeightGrams(grams: number): string {
  const g = Math.max(0, Math.round(grams));
  if (g < 1000) return `${g} g`;
  const kg = +(g / 1000).toFixed(2);
  return `${kg} kg`;
}

const RIPENESS_LABELS: Record<string, string> = {
  raw: "Raw",
  ready_to_eat: "Ready to eat",
  very_ripe: "Very ripe",
};

export function formatRipenessLabel(code?: string | null): string {
  if (!code) return "";
  return RIPENESS_LABELS[code] ?? code.replace(/_/g, " ");
}

export function formatGradeLabel(code?: string | null): string {
  if (!code) return "";
  return `Grade ${code}`;
}
