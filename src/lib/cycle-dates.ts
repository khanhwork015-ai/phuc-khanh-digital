/** Inclusive month: the next cycle starts on the same day, clamped for short months. */
export function monthlyCycleEnd(start: string, months = 1): string {
  if (!Number.isInteger(months) || months < 1 || months > 120) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return "";
  const date = new Date(`${start}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== start) return "";
  const year = date.getUTCFullYear(), month = date.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + months + 1, 0)).getUTCDate();
  const nextStart = Date.UTC(year, month + months, Math.min(date.getUTCDate(), lastDay));
  return new Date(nextStart - 86400000).toISOString().slice(0, 10);
}

export function formatCycleDate(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join("/") : "";
}

export function parseCycleDate(value: string): string {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(value)) return "";
  const iso = value.split("/").reverse().join("-");
  return monthlyCycleEnd(iso) ? iso : "";
}
