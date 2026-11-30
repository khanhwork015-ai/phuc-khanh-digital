import { MIN_POST_GAP_MS } from "./publish-policy.ts";

/** Reserve the quota across the entire inclusive Vietnam-date period, not the current inventory. */
export function buildCycleSlots(start: string, end: string, target: number, fixed: string[]): string[] {
  const from = Date.parse(`${start}T00:00:00+07:00`);
  const until = Date.parse(`${end}T00:00:00+07:00`) + 86400000;
  const days = (until - from) / 86400000;
  if (![start, end].every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(`${day}T00:00:00Z`)) && new Date(Date.parse(`${day}T00:00:00Z`)).toISOString().slice(0,10) === day)) throw new Error("Ngày chu kỳ không hợp lệ.");
  if (!Number.isInteger(days) || days < 1 || days > 3660 || !Number.isInteger(target) || target < 1 || target > 120)
    throw new Error("Chu kỳ cần 1–3660 ngày và chỉ tiêu 1–120 bài.");
  const kept = fixed.map(Date.parse);
  if (kept.some((time) => !Number.isFinite(time) || time < from || time >= until)) throw new Error("Có bài giữ lịch nằm ngoài chu kỳ.");
  if (kept.length > target) throw new Error("Chỉ tiêu không được thấp hơn số bài đã gắn/đã đăng/chờ đăng được giữ lại.");
  const ideals = Array.from({ length: target }, (_, index) => from + (index + 0.5) * (until - from) / target);
  for (const time of kept) {
    const nearest = ideals.reduce((best, value, index) => Math.abs(value - time) < Math.abs(ideals[best] - time) ? index : best, 0);
    ideals.splice(nearest, 1);
  }
  const candidates: number[] = [];
  for (let day = 0; day < days; day++) for (const hour of [12, 20]) candidates.push(from + day * 86400000 + hour * 3600000);
  const result = [...kept];
  for (const ideal of ideals) {
    const available = candidates.filter((time) => result.every((other) => Math.abs(time - other) >= MIN_POST_GAP_MS));
    if (!available.length) throw new Error("Chu kỳ không đủ chỗ an toàn. Hãy tăng thời gian hoặc giảm chỉ tiêu; không ép lịch trùng.");
    available.sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal) || a - b);
    result.push(available[0]);
  }
  return result.sort((a, b) => a - b).map((time) => new Date(time).toISOString());
}
