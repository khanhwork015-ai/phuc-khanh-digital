"use client";

import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ImageIcon, LockKeyhole } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useId, useMemo, useState } from "react";
import { calendarMonthDays, calendarPostState, groupCalendarPosts, shiftCalendarMonth, vietnamDateKey, type CalendarPost, type CalendarTone } from "@/lib/content-calendar";
import { toMediaVariant } from "@/lib/media-url";
import { easeOutExpo } from "@/lib/theme";
import { cn } from "@/lib/utils";

const tones: Record<CalendarTone, { card: string; dot: string; label: string }> = {
  internal: { card: "border-line-strong bg-elevated text-fg-2", dot: "bg-zinc-400", label: "Chờ nội bộ duyệt / đang sửa" },
  client: { card: "border-amber-500/40 bg-amber-500/10 text-amber-300", dot: "bg-amber-400", label: "Chờ khách duyệt" },
  ready: { card: "border-sky-500/40 bg-sky-500/10 text-sky-300", dot: "bg-sky-400", label: "Đã duyệt / chờ đăng" },
  published: { card: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300", dot: "bg-emerald-400", label: "Đã đăng" },
  overdue: { card: "border-red-500/50 bg-red-500/10 text-red-300", dot: "bg-red-400", label: "Quá hạn · cần xếp lại" },
};
const weekdays = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật"];
const timeFormat = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });

function CalendarPostCard({ item, now, onSelect }: { item: CalendarPost; now: number; onSelect: (id: string) => void }) {
  const state = calendarPostState(item, now);
  const time = item.status === "published" ? item.publishedAt || item.scheduledAt : item.scheduledAt;
  const validTime = time && Number.isFinite(Date.parse(time));
  return <button
    type="button"
    disabled={item.locked}
    aria-label={`${item.title} · ${state.label}${item.locked ? " · Chưa thể mở bài" : " · Xem bài viết"}`}
    title={item.locked ? "Bài đang được nội bộ xử lý. Bạn có thể xem sau khi bài được chuyển duyệt." : item.title}
    onClick={() => onSelect(item.id)}
    className={cn("w-full min-w-0 rounded-xl border p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent enabled:hover:brightness-110 disabled:cursor-default", tones[state.tone].card)}
  >
    <span className="flex min-w-0 items-center justify-between gap-1 text-[10px] font-semibold leading-4">
      <span className="tabular-nums">{validTime ? timeFormat.format(new Date(time)) : "Chưa có lịch"}</span>
      {item.locked && <LockKeyhole aria-hidden="true" size={11} className="shrink-0" />}
    </span>
    <span className="mt-1 block line-clamp-2 break-words text-[11px] font-semibold leading-[1.5]">{item.title}</span>
    {item.mediaUrls[0] ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={toMediaVariant(item.mediaUrls[0], "thumb")} alt="" loading="lazy" decoding="async" className="mt-2 h-16 w-full rounded-lg bg-canvas object-cover" />
    ) : <span aria-hidden="true" className="mt-2 flex h-10 items-center justify-center rounded-lg bg-canvas/50 opacity-60"><ImageIcon size={16} /></span>}
    <span className="mt-1.5 block text-[9px] font-medium leading-3.5">{state.label}</span>
    {item.customerName && <span className="mt-0.5 block truncate text-[9px] leading-3.5">{item.customerName}</span>}
  </button>;
}

export function ContentCalendar({ items, onSelect, loading = false, defaultOpen = false }: { items: CalendarPost[]; onSelect: (id: string) => void; loading?: boolean; defaultOpen?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  const [month, setMonth] = useState(() => vietnamDateKey(Date.now())!.slice(0, 7));
  const [open, setOpen] = useState(defaultOpen);
  const titleId = useId();
  const bodyId = useId();
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const grouped = useMemo(() => groupCalendarPosts(items), [items]);
  const days = useMemo(() => calendarMonthDays(month), [month]);
  const today = vietnamDateKey(now);
  const monthLabel = `Tháng ${Number(month.slice(5))}, ${month.slice(0, 4)}`;
  const monthCount = items.filter((item) => {
    const time = item.status === "published" ? item.publishedAt || item.scheduledAt : item.scheduledAt;
    return time && vietnamDateKey(time)?.startsWith(month);
  }).length;

  return <section aria-labelledby={titleId} aria-busy={loading} className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface">
    <div className={cn("flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5", open && "border-b border-line")}>
      <div>
        <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold tracking-tight text-fg"><CalendarDays aria-hidden="true" size={18} className="text-accent" />Lịch bài đăng</h2>
        <p className="mt-1 text-xs text-fg-2">Giờ Việt Nam (GMT+7) · {loading ? "Đang tải bài viết…" : `${monthCount} bài trong tháng`}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {open && <>
          <button type="button" onClick={() => setMonth(vietnamDateKey(Date.now())!.slice(0, 7))} className="min-h-10 rounded-xl border border-line px-3 text-xs font-medium text-fg-2 hover:border-line-strong hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">Hôm nay</button>
          <div className="flex items-center rounded-xl border border-line bg-canvas">
            <button type="button" aria-label="Tháng trước" onClick={() => setMonth((current) => shiftCalendarMonth(current, -1))} className="flex size-10 items-center justify-center rounded-l-xl text-fg-2 hover:bg-elevated hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"><ChevronLeft aria-hidden="true" size={16} /></button>
            <span aria-live="polite" className="min-w-32 px-1 text-center text-xs font-semibold tabular-nums text-fg">{monthLabel}</span>
            <button type="button" aria-label="Tháng sau" onClick={() => setMonth((current) => shiftCalendarMonth(current, 1))} className="flex size-10 items-center justify-center rounded-r-xl text-fg-2 hover:bg-elevated hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"><ChevronRight aria-hidden="true" size={16} /></button>
          </div>
        </>}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((prev) => !prev)}
          className={cn(
            "inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
            open
              ? "border-line-accent bg-accent-muted text-accent"
              : "border-line bg-canvas text-fg-2 hover:border-line-strong hover:text-fg",
          )}
        >
          <ChevronDown aria-hidden="true" size={15} className={cn("transition-transform duration-200", open && "rotate-180")} />
          <span>{open ? "Thu gọn" : "Mở lịch"}</span>
        </button>
      </div>
    </div>
    <AnimatePresence initial={false}>
    {open && <m.div
      id={bodyId}
      initial={{ opacity: 0, height: 0, y: -6 }}
      animate={{ opacity: 1, height: "auto", y: 0 }}
      exit={{ opacity: 0, height: 0, y: -6 }}
      transition={{ duration: 0.24, ease: easeOutExpo }}
      className="overflow-hidden"
    >
    <div className="flex flex-wrap gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
      {Object.entries(tones).map(([key, tone]) => <span key={key} className="inline-flex items-center gap-1.5 text-[10px] text-fg-2"><span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", tone.dot)} />{tone.label}</span>)}
    </div>
    <p className="px-4 pb-3 text-[11px] text-fg-3 sm:px-5">Lịch chỉ dùng để theo dõi. Chọn bài để xem và xử lý theo quyền.{items.some((item) => item.locked) ? " Bài chờ nội bộ duyệt chưa thể mở." : ""}<span className="mt-1 block sm:hidden">Vuốt ngang để xem đủ các ngày trong tuần.</span></p>
    <div data-lenis-prevent tabIndex={0} role="region" aria-label={`Lịch ${monthLabel}, cuộn ngang để xem đủ tuần`} className="overflow-x-auto overscroll-x-contain border-t border-line focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
      <div className="min-w-[840px]">
        <div className="grid grid-cols-7 border-b border-line bg-canvas/50">
          {weekdays.map((day) => <div key={day} className="px-3 py-3 text-xs font-semibold text-fg-2">{day}</div>)}
        </div>
        <div className="grid grid-cols-7">
          {days.map((day, index) => {
            const posts = grouped.byDate.get(day.key) ?? [];
            const isToday = day.key === today;
            return <div key={day.key} aria-label={`${day.day}/${Number(day.key.slice(5, 7))}, ${posts.length} bài`} className={cn("min-h-40 min-w-0 border-b border-line p-2", index % 7 !== 6 && "border-r", !day.inMonth && "bg-canvas/70", isToday && "bg-accent-muted/30")}>
              <div className="mb-2 flex h-7 items-center justify-between gap-1">
                <time dateTime={day.key} aria-current={isToday ? "date" : undefined} className={cn("inline-flex size-7 items-center justify-center rounded-full text-xs font-semibold tabular-nums", isToday ? "bg-accent text-canvas" : day.inMonth ? "text-fg" : "text-fg-3")}>{day.day}</time>
                {posts.length > 0 && <span className="pr-1 text-[10px] tabular-nums text-fg-3">{posts.length} bài</span>}
              </div>
              <div className="space-y-2">{posts.map((item) => <CalendarPostCard key={item.id} item={item} now={now} onSelect={onSelect} />)}</div>
            </div>;
          })}
        </div>
      </div>
    </div>
    {!loading && monthCount === 0 && <p className="border-t border-line px-4 py-3 text-xs text-fg-2 sm:px-5">Tháng này chưa có bài được xếp lịch.</p>}
    {grouped.unscheduled.length > 0 && <details className="border-t border-line" open>
      <summary className="cursor-pointer px-4 py-3 text-xs font-semibold text-fg-2 marker:text-accent sm:px-5">Chưa xếp lịch <span className="ml-1 rounded-full bg-elevated px-2 py-0.5 tabular-nums text-fg">{grouped.unscheduled.length}</span></summary>
      <div className="grid grid-cols-2 gap-2 px-4 pb-4 sm:grid-cols-4 sm:px-5 lg:grid-cols-6 xl:grid-cols-7">{grouped.unscheduled.map((item) => <CalendarPostCard key={item.id} item={item} now={now} onSelect={onSelect} />)}</div>
    </details>}
    </m.div>}
    </AnimatePresence>
  </section>;
}
