export function formatVietnamSchedule(date: Date): string {
  return new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 16).replace("T", " ");
}

export function parseVietnamSchedule(value: string): Date {
  return new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value.replace(" ", "T")}+07:00`);
}

export type ScheduleCadence = { startsOn: string; endsOn: string; targetCount: number; repeatOrigin?: string | null };

/** Old quotas inform spacing; reservations no longer restrict a post's own date. */
export function planAutomaticSchedules(count: number, occupied: string[], cycles: ScheduleCadence[], now = Date.now()): string[] {
  const dayMs = 86400000;
  let cycle = cycles.filter((item) => Date.parse(`${item.endsOn}T23:59:59+07:00`) > now && item.targetCount > 0)
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0];
  const latest = [...cycles].sort((a, b) => b.startsOn.localeCompare(a.startsOn))[0];
  if (!cycle && latest?.repeatOrigin && latest.targetCount > 0) {
    const today = formatVietnamSchedule(new Date(now)).slice(0, 10);
    const [year, month, day] = latest.repeatOrigin.split("-").map(Number);
    const boundary = (offset: number) => {
      const lastDay = new Date(Date.UTC(year, month + offset, 0)).getUTCDate();
      return new Date(Date.UTC(year, month - 1 + offset, Math.min(day, lastDay))).toISOString().slice(0, 10);
    };
    let offset = (Number(today.slice(0, 4)) - year) * 12 + Number(today.slice(5, 7)) - month;
    if (boundary(offset) > today) offset--;
    cycle = { ...latest, startsOn: boundary(offset), endsOn: new Date(Date.parse(`${boundary(offset + 1)}T00:00:00Z`) - dayMs).toISOString().slice(0, 10) };
  }
  const cadence = cycle ? Math.max(4 * 3600000, (Date.parse(`${cycle.endsOn}T00:00:00+07:00`) + dayMs - Date.parse(`${cycle.startsOn}T00:00:00+07:00`)) / cycle.targetCount) : dayMs;
  let earliest = Math.max(now + 2 * 3600000, cycle ? Date.parse(`${cycle.startsOn}T00:00:00+07:00`) : 0);
  const taken = occupied.map(Date.parse);
  if (taken.some((time) => !Number.isFinite(time))) throw new Error("Có lịch/giờ đăng thực tế không hợp lệ. Cần đối soát.");
  const dates = new Set(taken.map((time) => formatVietnamSchedule(new Date(time)).slice(0, 10)));
  const result: string[] = [];
  const startDay = Date.parse(`${formatVietnamSchedule(new Date(earliest)).slice(0, 10)}T00:00:00+07:00`);
  for (let day = 0; day < 3660 && result.length < count; day++) {
    for (const hour of [12, 20]) {
      const candidate = startDay + day * dayMs + hour * 3600000;
      const date = formatVietnamSchedule(new Date(candidate)).slice(0, 10);
      if (candidate < earliest || (cadence >= dayMs && dates.has(date)) || taken.some((time) => Math.abs(time - candidate) < 4 * 3600000)) continue;
      taken.push(candidate); dates.add(date); result.push(new Date(candidate).toISOString());
      earliest = candidate + cadence;
      if (result.length === count) break;
    }
  }
  if (result.length !== count) throw new Error("Không đủ khung giờ an toàn để xếp lịch. Hãy giảm số bài hoặc kiểm tra lịch hiện có.");
  return result;
}
