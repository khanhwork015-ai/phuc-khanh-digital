/** Inclusive month: the next cycle starts on the same day, clamped for short months. */
export function monthlyCycleEnd(start: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return "";
  const date = new Date(`${start}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== start) return "";
  const year = date.getUTCFullYear(), month = date.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  const nextStart = Date.UTC(year, month + 1, Math.min(date.getUTCDate(), lastDay));
  return new Date(nextStart - 86400000).toISOString().slice(0, 10);
}
