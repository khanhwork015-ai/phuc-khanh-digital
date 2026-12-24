"use client";

import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, GripVertical, ImageIcon, LockKeyhole } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { createPortal } from "react-dom";
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { calendarMonthDays, calendarPostState, groupCalendarPosts, shiftCalendarMonth, vietnamDateKey, type CalendarPost, type CalendarTone } from "@/lib/content-calendar";
import { toMediaVariant } from "@/lib/media-url";
import { easeOutExpo } from "@/lib/theme";
import { cn } from "@/lib/utils";

const tones: Record<CalendarTone, { card: string; dot: string; label: string }> = {
  internal: { card: "border-line-strong bg-elevated text-fg-2", dot: "bg-zinc-400", label: "Chờ nội bộ duyệt / đang sửa" },
  client: { card: "border-amber-500/40 bg-amber-500/10 text-amber-300", dot: "bg-amber-400", label: "Chờ khách duyệt" },
  clientDone: { card: "border-violet-500/50 bg-violet-500/10 text-violet-300", dot: "bg-violet-400", label: "Khách đã duyệt · chờ Admin" },
  returned: { card: "border-2 border-rose-500 bg-rose-500/15 text-rose-200 ring-2 ring-rose-500/40 shadow-[0_0_0_1px_rgba(244,63,94,0.35)]", dot: "bg-rose-500", label: "Khách trả bài" },
  ready: { card: "border-sky-500/40 bg-sky-500/10 text-sky-300", dot: "bg-sky-400", label: "Đã duyệt / chờ đăng" },
  published: { card: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300", dot: "bg-emerald-400", label: "Đã đăng" },
  overdue: { card: "border-red-500/50 bg-red-500/10 text-red-300", dot: "bg-red-400", label: "Quá hạn · cần xếp lại" },
};
const weekdays = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật"];
const shortWeekdays = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const timeFormat = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });
const LONG_PRESS_MS = 320;
const DRAG_THRESHOLD = 14;

type ScheduleOutcome = { ok: boolean; message?: string };
type CalendarDragSession = {
  pointerId: number;
  pointerType: string;
  item: CalendarPost;
  source: HTMLButtonElement;
  startX: number;
  startY: number;
  x: number;
  y: number;
  started: boolean;
  moved: boolean;
  timer: number | null;
};

function CalendarThumbnail({ src }: { src: string }) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setAttempt(0);
    setFailed(false);
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [src]);

  function handleError() {
    if (attempt < 2) {
      const delay = attempt === 0 ? 500 : 1500;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setAttempt((prev) => prev + 1);
      }, delay);
      return;
    }
    setFailed(true);
  }

  if (failed) {
    return (
      <span aria-hidden="true" className="mt-2 flex h-16 items-center justify-center rounded-lg bg-canvas/50 text-fg-3 opacity-70">
        <ImageIcon size={16} />
      </span>
    );
  }

  const finalSrc = attempt === 0 ? src : `${src}${src.includes("?") ? "&" : "?"}retry=${attempt}`;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={finalSrc}
      alt=""
      loading="lazy"
      decoding="async"
      onError={handleError}
      className="mt-2 h-16 w-full rounded-lg bg-canvas object-cover"
    />
  );
}

function CalendarPostCard({
  item,
  now,
  dragging,
  scheduling,
  onSelect,
  onPointerDown,
  dragHintId,
}: {
  item: CalendarPost;
  now: number;
  dragging: boolean;
  scheduling: boolean;
  onSelect: (id: string) => void;
  onPointerDown: (item: CalendarPost, event: ReactPointerEvent<HTMLButtonElement>) => void;
  dragHintId: string;
}) {
  const state = calendarPostState(item, now);
  const time = item.status === "published" ? item.publishedAt || item.scheduledAt : item.scheduledAt;
  const validTime = time && Number.isFinite(Date.parse(time));
  const draggable = item.canSchedule && !item.locked;
  return <button
    type="button"
    disabled={item.locked}
    aria-label={`${item.title} · ${state.label}${item.locked ? " · Chưa thể mở bài" : draggable ? " · Nhấn để xem hoặc kéo để đổi ngày" : " · Xem bài viết"}`}
    aria-describedby={draggable ? dragHintId : undefined}
    title={item.locked ? "Bài đang được nội bộ xử lý. Bạn có thể xem sau khi bài được chuyển duyệt." : draggable ? `${item.title} · Kéo để đổi ngày` : item.title}
    onClick={() => onSelect(item.id)}
    onPointerDown={draggable ? (event) => onPointerDown(item, event) : undefined}
    onContextMenu={draggable ? (event) => event.preventDefault() : undefined}
    className={cn(
      "group block w-full min-w-0 rounded-xl border p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent enabled:hover:brightness-110 disabled:cursor-default",
      tones[state.tone].card,
      draggable && "cursor-grab select-none [-webkit-touch-callout:none] active:cursor-grabbing",
      dragging && "touch-none opacity-45",
      scheduling && "opacity-65",
    )}
  >
    <span className="flex min-w-0 items-center justify-between gap-1 text-[11px] font-semibold leading-4">
      <span className="tabular-nums">{validTime ? timeFormat.format(new Date(time)) : "Chưa có lịch"}</span>
      {item.locked
        ? <LockKeyhole aria-hidden="true" size={12} className="shrink-0" />
        : draggable && (
          <span
            data-drag-handle="true"
            className="-my-2 -mr-1.5 inline-flex size-11 shrink-0 touch-none items-center justify-center rounded-xl border border-line/60 bg-canvas/45 opacity-80 transition-opacity group-hover:opacity-100 lg:size-8 [@media(pointer:coarse)]:size-11"
          >
            <GripVertical aria-hidden="true" size={16} className="lg:size-3.5 [@media(pointer:coarse)]:size-4" />
          </span>
        )}
    </span>
    <span className="mt-1 block line-clamp-2 break-words text-sm font-semibold leading-snug lg:text-xs">{item.title}</span>
    {item.mediaUrls[0]?.includes("&video=") ? <span className="mt-2 block text-sm">▶ Video</span> : item.mediaUrls[0] ? (
      <CalendarThumbnail src={toMediaVariant(item.mediaUrls[0], "thumb")} />
    ) : <span aria-hidden="true" className="mt-2 flex h-10 items-center justify-center rounded-lg bg-canvas/50 opacity-60"><ImageIcon size={16} /></span>}
    <span className="mt-1.5 block text-xs font-medium leading-4 lg:text-[10px]">{state.tone === "returned" ? "⚠ " : ""}{state.label}</span>
    {state.tone === "returned" && (item.customerReturnReason || item.feedback) && <span className="mt-0.5 block line-clamp-2 break-words text-xs italic leading-4 lg:text-[10px]">Lý do: {item.customerReturnReason || item.feedback}</span>}
    {item.customerName && <span className="mt-0.5 block truncate text-xs leading-4 lg:text-[10px]">{item.customerName}</span>}
  </button>;
}

export function ContentCalendar({
  items,
  onSelect,
  onSchedule,
  loading = false,
  defaultOpen = false,
}: {
  items: CalendarPost[];
  onSelect: (id: string) => void;
  onSchedule?: (id: string, dateKey: string) => Promise<ScheduleOutcome>;
  loading?: boolean;
  defaultOpen?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [month, setMonth] = useState(() => vietnamDateKey(Date.now())!.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState(() => vietnamDateKey(Date.now())!);
  const [open, setOpen] = useState(defaultOpen);
  const [draggingItem, setDraggingItem] = useState<CalendarPost | null>(null);
  const [dragPoint, setDragPoint] = useState<{ x: number; y: number } | null>(null);
  const [dropDate, setDropDate] = useState<string | null>(null);
  const [schedulingId, setSchedulingId] = useState<string | null>(null);
  const [scheduleFailure, setScheduleFailure] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const dragRef = useRef<CalendarDragSession | null>(null);
  const suppressClickRef = useRef(false);
  const onScheduleRef = useRef(onSchedule);
  onScheduleRef.current = onSchedule;
  const titleId = useId();
  const bodyId = useId();
  const dragHintId = useId();

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => () => {
    if (dragRef.current?.timer !== null && dragRef.current?.timer !== undefined) window.clearTimeout(dragRef.current.timer);
  }, []);

  const grouped = useMemo(() => groupCalendarPosts(items), [items]);
  const days = useMemo(() => calendarMonthDays(month), [month]);
  const today = vietnamDateKey(now);
  const monthLabel = `Tháng ${Number(month.slice(5))}, ${month.slice(0, 4)}`;
  const selectedPosts = grouped.byDate.get(selectedDate) ?? [];
  const monthCount = items.filter((item) => {
    const time = item.status === "published" ? item.publishedAt || item.scheduledAt : item.scheduledAt;
    return time && vietnamDateKey(time)?.startsWith(month);
  }).length;
  const canDragPosts = Boolean(onSchedule && items.some((item) => item.canSchedule && !item.locked));

  function selectDay(dateKey: string) {
    setSelectedDate(dateKey);
    if (!dateKey.startsWith(month)) setMonth(dateKey.slice(0, 7));
  }

  useEffect(() => {
    function onTouchMove(event: TouchEvent) {
      if (dragRef.current?.started) event.preventDefault();
    }
    function onWindowPointerMove(event: PointerEvent) {
      const session = dragRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      session.x = event.clientX;
      session.y = event.clientY;
      const distance = Math.hypot(session.x - session.startX, session.y - session.startY);
      if (!session.started && session.pointerType === "mouse" && distance >= 4) startDrag(session);
      if (!session.started && session.pointerType !== "mouse" && distance > DRAG_THRESHOLD) {
        if (session.timer !== null) window.clearTimeout(session.timer);
        dragRef.current = null;
        return;
      }
      if (!session.started) return;
      session.moved ||= distance >= 4;
      setDragPoint({ x: session.x, y: session.y });
      const nextDate = dayAtPoint(session.x, session.y);
      setDropDate((current) => current === nextDate ? current : nextDate);
      if (nextDate) setAnnouncement(`Thả ${session.item.title} vào ngày ${nextDate}.`);
      if (session.y < 76) window.scrollBy({ top: -16, behavior: "auto" });
      else if (session.y > window.innerHeight - 76) window.scrollBy({ top: 16, behavior: "auto" });
    }
    async function onWindowPointerUp(event: PointerEvent) {
      const session = dragRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      session.x = event.clientX;
      session.y = event.clientY;
      const didDrag = session.started && session.moved;
      const targetDate = didDrag ? dayAtPoint(session.x, session.y) : null;
      const item = session.item;
      resetDrag();
      if (didDrag) {
        suppressClickRef.current = true;
        window.setTimeout(() => { suppressClickRef.current = false; }, 0);
      }
      const schedule = onScheduleRef.current;
      if (!targetDate || !schedule) return;
      setSchedulingId(item.id);
      setScheduleFailure(null);
      try {
        const result = await schedule(item.id, targetDate);
        if (!result.ok) {
          setScheduleFailure(result.message ?? "Không lưu được lịch. Hãy tải lại bài rồi thử lại.");
          setAnnouncement(result.message ?? "Không lưu được lịch.");
          return;
        }
        setMonth(targetDate.slice(0, 7));
        setSelectedDate(targetDate);
        setAnnouncement(result.message ?? `Đã chuyển lịch sang ngày ${targetDate}.`);
      } catch {
        const message = "Chưa xác nhận được lịch mới. Làm mới danh sách trước khi thử lại.";
        setScheduleFailure(message);
        setAnnouncement(message);
      } finally {
        setSchedulingId(null);
      }
    }
    function onWindowPointerCancel(event: PointerEvent) {
      if (dragRef.current?.pointerId === event.pointerId) resetDrag();
    }
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("pointermove", onWindowPointerMove);
    window.addEventListener("pointerup", onWindowPointerUp);
    window.addEventListener("pointercancel", onWindowPointerCancel);
    return () => {
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerCancel);
      document.body.style.touchAction = "";
    };
  }, []);

  function navigateMonth(amount: number) {
    const nextMonth = shiftCalendarMonth(month, amount);
    setMonth(nextMonth);
    setSelectedDate(`${nextMonth}-01`);
  }

  function dayAtPoint(x: number, y: number): string | null {
    return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-calendar-drop-date]")?.dataset.calendarDropDate ?? null;
  }

  function startDrag(session: CalendarDragSession) {
    if (dragRef.current !== session) return;
    session.started = true;
    if (session.pointerType !== "mouse") document.body.style.touchAction = "none";
    try { session.source.setPointerCapture(session.pointerId); } catch { /* The pointer may already have ended. */ }
    setDraggingItem(session.item);
    setDragPoint({ x: session.x, y: session.y });
    setDropDate(dayAtPoint(session.x, session.y));
    setAnnouncement(`Đang kéo ${session.item.title}. Thả vào ngày đăng mong muốn.`);
  }

  function pointerDown(item: CalendarPost, event: ReactPointerEvent<HTMLButtonElement>) {
    if (!onSchedule || !item.canSchedule || item.locked || schedulingId || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    const source = event.currentTarget;
    const fromHandle = Boolean((event.target as HTMLElement | null)?.closest("[data-drag-handle='true']"));
    const session: CalendarDragSession = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      item,
      source,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      started: false,
      moved: false,
      timer: null,
    };
    dragRef.current = session;
    setScheduleFailure(null);
    if (event.pointerType === "mouse") {
      event.preventDefault();
      try { source.setPointerCapture(event.pointerId); } catch { /* The pointer may already have ended. */ }
      return;
    }
    if (fromHandle) {
      event.preventDefault();
      startDrag(session);
      return;
    }
    session.timer = window.setTimeout(() => startDrag(session), LONG_PRESS_MS);
  }

  function resetDrag() {
    const session = dragRef.current;
    if (session?.timer !== null && session?.timer !== undefined) window.clearTimeout(session.timer);
    document.body.style.touchAction = "";
    dragRef.current = null;
    setDraggingItem(null);
    setDragPoint(null);
    setDropDate(null);
  }

  const cardProps = {
    now,
    dragHintId,
    onSelect: (id: string) => {
      if (!suppressClickRef.current) onSelect(id);
    },
    onPointerDown: pointerDown,
  };

  return <>
    <section aria-labelledby={titleId} aria-busy={loading} className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface">
      <div className={cn("flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5", open && "border-b border-line")}>
        <div>
          <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold tracking-tight text-fg"><CalendarDays aria-hidden="true" size={18} className="text-accent" />Lịch bài đăng</h2>
          <p className="mt-1 text-xs text-fg-2">Giờ Việt Nam (GMT+7) · {loading ? "Đang tải bài viết…" : `${monthCount} bài trong tháng`}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {open && <>
            <button type="button" onClick={() => {
              const currentDay = vietnamDateKey(Date.now())!;
              setMonth(currentDay.slice(0, 7));
              setSelectedDate(currentDay);
            }} className="min-h-10 rounded-xl border border-line px-3 text-xs font-medium text-fg-2 hover:border-line-strong hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">Hôm nay</button>
            <div className="flex items-center rounded-xl border border-line bg-canvas">
              <button type="button" aria-label="Tháng trước" onClick={() => navigateMonth(-1)} className="flex size-10 items-center justify-center rounded-l-xl text-fg-2 hover:bg-elevated hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"><ChevronLeft aria-hidden="true" size={16} /></button>
              <span aria-live="polite" className="min-w-32 px-1 text-center text-xs font-semibold tabular-nums text-fg">{monthLabel}</span>
              <button type="button" aria-label="Tháng sau" onClick={() => navigateMonth(1)} className="flex size-10 items-center justify-center rounded-r-xl text-fg-2 hover:bg-elevated hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"><ChevronRight aria-hidden="true" size={16} /></button>
            </div>
          </>}
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setOpen((prev) => !prev)}
            className={cn(
              "inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
              open ? "border-line-accent bg-accent-muted text-accent" : "border-line bg-canvas text-fg-2 hover:border-line-strong hover:text-fg",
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
        <div className="px-4 pb-3 text-xs text-fg-3 sm:px-5">
          <p>Lịch dùng giờ Việt Nam. Bài đã đăng không thể kéo đổi lịch.{items.some((item) => item.locked) ? " Bài chờ nội bộ duyệt chưa thể mở." : ""}</p>
          {canDragPosts && <p id={dragHintId} className="mt-1">Máy tính: kéo thẻ bài. Điện thoại/tablet: kéo biểu tượng nắm ở góc thẻ hoặc nhấn giữ thẻ rồi thả vào ngày muốn đăng.</p>}
        </div>
        {scheduleFailure && <p role="alert" className="mx-4 mb-3 rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-sm text-red-300 sm:mx-5">{scheduleFailure}</p>}
        <p className="sr-only" aria-live="polite">{announcement}</p>

        <div className="hidden border-t border-line lg:block">
          <div className="grid grid-cols-7 border-b border-line bg-canvas/50">
            {weekdays.map((day) => <div key={day} className="px-3 py-3 text-xs font-semibold text-fg-2">{day}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {days.map((day, index) => {
              const posts = grouped.byDate.get(day.key) ?? [];
              const isToday = day.key === today;
              const isDropTarget = draggingItem !== null && dropDate === day.key;
              return <div
                key={day.key}
                data-calendar-drop-date={day.key}
                aria-label={`${day.day}/${Number(day.key.slice(5, 7))}, ${posts.length} bài`}
                className={cn("min-h-40 min-w-0 border-b border-line p-2 transition-colors", index % 7 !== 6 && "border-r", !day.inMonth && "bg-canvas/70", isToday && "bg-accent-muted/30", isDropTarget && "bg-accent-muted ring-2 ring-inset ring-accent")}
              >
                <div className="mb-2 flex h-7 items-center justify-between gap-1">
                  <time dateTime={day.key} aria-current={isToday ? "date" : undefined} className={cn("inline-flex size-7 items-center justify-center rounded-full text-xs font-semibold tabular-nums", isToday ? "bg-accent text-canvas" : day.inMonth ? "text-fg" : "text-fg-3")}>{day.day}</time>
                  {posts.length > 0 && <span className="pr-1 text-[10px] tabular-nums text-fg-3">{posts.length} bài</span>}
                </div>
                {isDropTarget && <p aria-hidden="true" className="mb-2 rounded-lg border border-dashed border-accent px-2 py-1 text-center text-[10px] font-semibold text-accent">Thả để đặt lịch</p>}
                <div className="space-y-2">{posts.map((item) => <CalendarPostCard key={item.id} item={item} dragging={draggingItem?.id === item.id} scheduling={schedulingId === item.id} {...cardProps} />)}</div>
              </div>;
            })}
          </div>
        </div>

        <div className="border-t border-line lg:hidden">
          <div className="grid grid-cols-7 border-b border-line bg-canvas/50">
            {shortWeekdays.map((day) => <span key={day} className="py-2 text-center text-xs font-semibold text-fg-2">{day}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-px bg-line">
            {days.map((day) => {
              const posts = grouped.byDate.get(day.key) ?? [];
              const isToday = day.key === today;
              const isSelected = day.key === selectedDate;
              const isDropTarget = draggingItem !== null && dropDate === day.key;
              return <button
                key={day.key}
                type="button"
                data-calendar-drop-date={day.key}
                aria-label={`${day.day}/${Number(day.key.slice(5, 7))}, ${posts.length} bài${isSelected ? ", đang chọn" : ""}`}
                aria-pressed={isSelected}
                onClick={() => selectDay(day.key)}
                className={cn("flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 bg-surface px-0.5 py-1.5 text-xs font-semibold tabular-nums focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-accent", !day.inMonth && "bg-canvas/70 text-fg-3", isSelected && "bg-accent-muted text-accent", isToday && !isSelected && "text-accent", isDropTarget && "bg-accent-muted ring-2 ring-inset ring-accent")}
              >
                <span>{day.day}</span>
                <span aria-hidden="true" className="flex h-1.5 items-center justify-center gap-0.5">{posts.length > 0 && posts.slice(0, 3).map((post) => <i key={post.id} className={cn("size-1 rounded-full not-italic", tones[calendarPostState(post, now).tone].dot)} />)}</span>
              </button>;
            })}
          </div>
          <section aria-labelledby={`${bodyId}-day`} aria-live="polite" className="space-y-2 p-3 sm:p-4">
            <h3 id={`${bodyId}-day`} className="text-sm font-semibold text-fg">{new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${selectedDate}T12:00:00+07:00`))}</h3>
            {selectedPosts.length > 0
              ? <div className="space-y-2">{selectedPosts.map((item) => <CalendarPostCard key={item.id} item={item} dragging={draggingItem?.id === item.id} scheduling={schedulingId === item.id} {...cardProps} />)}</div>
              : <div data-calendar-drop-date={selectedDate} className={cn("flex min-h-12 items-center justify-center rounded-xl border border-dashed border-line px-3 text-center text-xs text-fg-3", draggingItem && dropDate === selectedDate && "border-accent bg-accent-muted text-accent")}>{draggingItem && dropDate === selectedDate ? "Thả để đặt lịch ngày này" : "Chưa có bài trong ngày này."}</div>}
          </section>
        </div>

        {!loading && monthCount === 0 && <p className="border-t border-line px-4 py-3 text-xs text-fg-2 sm:px-5">Tháng này chưa có bài được xếp lịch.</p>}
        {grouped.unscheduled.length > 0 && <details className="border-t border-line" open>
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-fg-2 marker:text-accent sm:px-5">Chưa xếp lịch <span className="ml-1 rounded-full bg-elevated px-2 py-0.5 tabular-nums text-fg">{grouped.unscheduled.length}</span></summary>
          <div className="grid grid-cols-1 gap-2 px-4 pb-4 sm:grid-cols-2 sm:px-5 lg:grid-cols-4 xl:grid-cols-5">{grouped.unscheduled.map((item) => <CalendarPostCard key={item.id} item={item} dragging={draggingItem?.id === item.id} scheduling={schedulingId === item.id} {...cardProps} />)}</div>
        </details>}
      </m.div>}
      </AnimatePresence>
    </section>
    {draggingItem && dragPoint && typeof document !== "undefined" && createPortal(
      <div aria-hidden="true" className="pointer-events-none fixed z-[100] max-w-[min(18rem,70vw)] -translate-y-1/2 rounded-xl border border-accent bg-surface px-3 py-2 text-sm font-semibold text-fg shadow-2xl" style={{ left: dragPoint.x + 14, top: dragPoint.y + 14 }}>
        <span className="block line-clamp-2">{draggingItem.title}</span>
        <span className="mt-1 block text-xs font-medium text-accent">{dropDate ? `Thả vào ${dropDate}` : "Kéo tới ngày đăng"}</span>
      </div>,
      document.body,
    )}
  </>;
}
