export type CalendarPost = {
  id: string;
  title: string;
  mediaUrls: string[];
  status: string;
  scheduledAt: string | null;
  publishedAt?: string | null;
  customerName?: string;
  locked?: boolean;
  canSchedule?: boolean;
  customerApproved?: boolean;
  customerReturned?: boolean;
  customerReturnReason?: string;
  feedback?: string | null;
};

export type CalendarTone = "internal" | "client" | "clientDone" | "returned" | "ready" | "published" | "overdue";

export function isReturnedByCustomer(post: Pick<CalendarPost, "status" | "customerReturned">): boolean {
  return post.status === "pending_review" && Boolean(post.customerReturned);
}

export function vietnamDateKey(value: string | number | Date): string | null {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time + 7 * 3600000).toISOString().slice(0, 10) : null;
}

export function isPostOverdue(post: Pick<CalendarPost, "status" | "scheduledAt">, now = Date.now()): boolean {
  return post.status !== "published" && Boolean(post.scheduledAt && Date.parse(post.scheduledAt) <= now);
}

export function calendarPostState(post: CalendarPost, now: number): { tone: CalendarTone; label: string } {
  if (post.status === "published") return { tone: "published", label: "Đã đăng" };
  if (isReturnedByCustomer(post)) return { tone: "returned", label: "Khách trả bài" };
  if (isPostOverdue(post, now)) return { tone: "overdue", label: "Quá hạn · cần xếp lại" };
  if (post.locked) return { tone: "internal", label: post.status === "changes_requested" ? "Đang chỉnh sửa" : "Chờ nội bộ duyệt" };
  if (post.status === "pending_review" && post.customerApproved && !post.customerReturned) return { tone: "clientDone", label: "Khách đã duyệt · chờ Admin" };
  if (post.status === "pending_client") return { tone: "client", label: "Chờ khách duyệt" };
  if (post.status === "approved" || post.status === "scheduled") return { tone: "ready", label: "Đã duyệt / chờ đăng" };
  return { tone: "internal", label: post.status === "changes_requested" ? "Đang chỉnh sửa" : "Chờ nội bộ duyệt" };
}

export function calendarMonthDays(month: string): Array<{ key: string; day: number; inMonth: boolean }> {
  const start = new Date(`${month}-01T00:00:00Z`);
  const offset = (start.getUTCDay() + 6) % 7;
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  const count = Math.ceil((offset + end.getUTCDate()) / 7) * 7;
  return Array.from({ length: count }, (_, index) => {
    const day = new Date(start.getTime() + (index - offset) * 86400000);
    const key = day.toISOString().slice(0, 10);
    return { key, day: day.getUTCDate(), inMonth: key.startsWith(month) };
  });
}

export function shiftCalendarMonth(month: string, amount: number): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + amount);
  return date.toISOString().slice(0, 7);
}

const MIN_POST_GAP_MS = 4 * 60 * 60 * 1000;
const SCHEDULE_LEAD_MS = 2 * 60 * 1000;
const PREFERRED_CALENDAR_HOURS = [8, 12, 16, 20, 10, 14, 18, 9, 11, 13, 15, 17, 19, 21, 7, 22, 6, 23];

export type CalendarScheduleOptions = {
  otherDates?: Array<string | null | undefined>;
  now?: number;
};

export function calendarScheduleForDate(
  dateKey: string,
  scheduledAt: string | null | undefined,
  options?: CalendarScheduleOptions,
): string | null {
  const date = new Date(`${dateKey}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateKey) return null;
  const scheduledTime = scheduledAt ? Date.parse(scheduledAt) : Number.NaN;
  const preferredTime = Number.isFinite(scheduledTime)
    ? new Date(scheduledTime + 7 * 3600000).toISOString().slice(11, 16)
    : "08:00";
  if (!options) return `${dateKey}T${preferredTime}`;

  const minTime = (options.now ?? Date.now()) + SCHEDULE_LEAD_MS;
  const occupied = (options.otherDates ?? [])
    .map((value) => (value ? Date.parse(value) : Number.NaN))
    .filter(Number.isFinite);
  const fits = (time: string) => {
    const candidate = Date.parse(`${dateKey}T${time}:00+07:00`);
    return Number.isFinite(candidate)
      && candidate > minTime
      && occupied.every((other) => Math.abs(other - candidate) >= MIN_POST_GAP_MS);
  };

  if (fits(preferredTime)) return `${dateKey}T${preferredTime}`;
  for (const hour of PREFERRED_CALENDAR_HOURS) {
    const time = `${String(hour).padStart(2, "0")}:00`;
    if (fits(time)) return `${dateKey}T${time}`;
  }
  for (let minute = 6 * 60; minute < 24 * 60; minute += 15) {
    const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    if (fits(time)) return `${dateKey}T${time}`;
  }
  for (let minute = 0; minute < 6 * 60; minute += 15) {
    const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    if (fits(time)) return `${dateKey}T${time}`;
  }
  return `${dateKey}T${preferredTime}`;
}

export function groupCalendarPosts(items: CalendarPost[]) {
  const byDate = new Map<string, CalendarPost[]>();
  const unscheduled: CalendarPost[] = [];
  for (const item of items) {
    const time = item.status === "published" ? item.publishedAt || item.scheduledAt : item.scheduledAt;
    const key = time ? vietnamDateKey(time) : null;
    if (!key) unscheduled.push(item);
    else {
      const day = byDate.get(key) ?? [];
      day.push(item);
      byDate.set(key, day);
    }
  }
  for (const day of byDate.values()) day.sort((a, b) => {
    const first = a.status === "published" ? a.publishedAt || a.scheduledAt : a.scheduledAt;
    const second = b.status === "published" ? b.publishedAt || b.scheduledAt : b.scheduledAt;
    return Date.parse(first!) - Date.parse(second!);
  });
  return { byDate, unscheduled };
}
