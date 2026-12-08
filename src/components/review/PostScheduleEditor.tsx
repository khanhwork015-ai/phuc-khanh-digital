"use client";

import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Loader2, Save } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/ui/ToastProvider";
import { formatVietnamSchedule } from "@/lib/auto-schedule";
import { calendarMonthDays, shiftCalendarMonth, vietnamDateKey } from "@/lib/content-calendar";
import { formatCycleDate, parseCycleDate } from "@/lib/cycle-dates";
import { easeOutExpo } from "@/lib/theme";
import { cn } from "@/lib/utils";

const pickerWeekdays = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

export function PostScheduleEditor({
  item,
  endpoint,
  onSaved,
}: {
  item: { id: string; scheduledAt: string | null };
  endpoint?: string;
  onSaved: (message: string) => Promise<void>;
}) {
  const savedValue = item.scheduledAt && Number.isFinite(Date.parse(item.scheduledAt)) ? formatVietnamSchedule(new Date(item.scheduledAt)).replace(" ", "T") : "";
  const [datePart, setDatePart] = useState(savedValue ? savedValue.slice(0, 10) : "");
  const [timePart, setTimePart] = useState(savedValue ? savedValue.slice(11, 16) : "");
  const [dateDraft, setDateDraft] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMonth, setPickerMonth] = useState(() => (savedValue ? savedValue.slice(0, 7) : vietnamDateKey(Date.now())!.slice(0, 7)));
  const pickerRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const invalidDate = dateDraft !== null && !parseCycleDate(dateDraft);
  const value = datePart && timePart ? `${datePart}T${timePart}` : "";
  const todayKey = vietnamDateKey(Date.now()) ?? "";
  const pickerDays = useMemo(() => calendarMonthDays(pickerMonth), [pickerMonth]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!pickerRef.current?.contains(e.target as Node)) setPickerOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPickerOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pickerOpen]);

  async function save() {
    if (busy || !value) return;
    setBusy(true);
    setError(null);
    const tid = toast.loading("Đang lưu lịch đăng…");
    try {
      const targetUrl = endpoint ?? `/api/admin/content/${item.id}/schedule`;
      const response = await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduledAt: value }),
      });
      const result = await response.json().catch(() => ({})) as { ok?: boolean; message?: string };
      if (!response.ok || !result.ok) {
        const msg = result.message ?? "Không lưu được lịch. Hãy tải lại bài và thử lại.";
        setError(msg);
        toast.update(tid, { type: "error", title: "Không lưu được lịch", description: msg });
        return;
      }
      const okMsg = result.message ?? "Đã lưu lịch đăng.";
      await onSaved(okMsg);
      toast.update(tid, { type: "success", title: okMsg });
    } catch {
      const msg = "Chưa xác nhận được lịch mới. Làm mới để kiểm tra trước khi thử lại.";
      setError(msg);
      toast.update(tid, { type: "error", title: "Lỗi lưu lịch", description: msg });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={pickerRef} onSubmit={(event) => { event.preventDefault(); void save(); }} className="space-y-2 rounded-xl border border-line bg-canvas/80 p-3">
      <label htmlFor={`schedule-${item.id}`} className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg">
        <CalendarClock size={14} className="text-accent" aria-hidden="true" />Lịch đăng · Giờ Việt Nam
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex min-h-11 min-w-36 flex-1 items-center rounded-lg border border-line bg-surface focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
          <input
            id={`schedule-${item.id}`}
            type="text"
            autoComplete="off"
            placeholder="dd/mm/yyyy"
            maxLength={10}
            required
            disabled={busy}
            aria-invalid={invalidDate || undefined}
            value={dateDraft ?? formatCycleDate(datePart)}
            onChange={(event) => {
              const next = event.target.value;
              setDateDraft(next);
              const parsed = parseCycleDate(next);
              setDatePart(parsed);
              if (parsed) {
                setPickerMonth(parsed.slice(0, 7));
                if (!timePart) setTimePart("07:30");
              }
              setError(null);
            }}
            className="min-h-11 w-full min-w-0 rounded-lg bg-transparent px-2.5 text-sm tabular-nums text-fg outline-none disabled:opacity-50"
          />
          <button
            type="button"
            aria-label="Chọn ngày trên lịch"
            aria-expanded={pickerOpen}
            disabled={busy}
            onClick={() => {
              if (!pickerOpen) setPickerMonth(datePart ? datePart.slice(0, 7) : todayKey.slice(0, 7));
              setPickerOpen((prev) => !prev);
            }}
            className="flex size-10 shrink-0 items-center justify-center rounded-lg text-accent transition-colors hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
          >
            <CalendarDays aria-hidden="true" size={16} />
          </button>
        </div>
        <input
          type="time"
          aria-label="Giờ đăng"
          required
          value={timePart}
          disabled={busy}
          onChange={(event) => { setTimePart(event.target.value); setError(null); }}
          className="min-h-11 w-36 shrink-0 rounded-lg border border-line bg-surface px-2.5 text-sm tabular-nums text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={busy || !value || value === savedValue}
          className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-bold text-canvas hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45"
        >
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
          {busy ? "Đang lưu…" : "Lưu lịch"}
        </button>
      </div>
      <AnimatePresence>
        {pickerOpen && (
          <m.div
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: easeOutExpo }}
            role="group"
            aria-label="Lịch chọn ngày đăng"
            className="w-full max-w-72 rounded-xl border border-line-strong bg-surface p-3 shadow-xl"
          >
            <div className="mb-2.5 flex items-center justify-between gap-1">
              <button
                type="button"
                aria-label="Tháng trước"
                onClick={() => setPickerMonth((mth) => shiftCalendarMonth(mth, -1))}
                className="flex size-8 items-center justify-center rounded-lg border border-line bg-canvas text-fg-2 transition-colors hover:border-line-strong hover:text-fg"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="text-xs font-semibold text-fg">
                Tháng {Number(pickerMonth.slice(5))}, {pickerMonth.slice(0, 4)}
              </span>
              <button
                type="button"
                aria-label="Tháng sau"
                onClick={() => setPickerMonth((mth) => shiftCalendarMonth(mth, 1))}
                className="flex size-8 items-center justify-center rounded-lg border border-line bg-canvas text-fg-2 transition-colors hover:border-line-strong hover:text-fg"
              >
                <ChevronRight size={14} />
              </button>
            </div>
            <div className="mb-1 grid grid-cols-7 text-center text-[10px] font-semibold text-fg-3">
              {pickerWeekdays.map((wd) => <span key={wd} className="py-1">{wd}</span>)}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {pickerDays.map((day) => {
                const selected = day.key === datePart;
                const isToday = day.key === todayKey;
                return (
                  <button
                    key={day.key}
                    type="button"
                    aria-label={"Chọn ngày " + formatCycleDate(day.key)}
                    onClick={() => {
                      setDateDraft(null);
                      setDatePart(day.key);
                      if (!timePart) setTimePart("07:30");
                      setPickerOpen(false);
                      setError(null);
                    }}
                    className={cn(
                      "flex h-8 w-full items-center justify-center rounded-lg text-xs tabular-nums transition-colors",
                      selected
                        ? "bg-accent font-bold text-canvas"
                        : isToday
                          ? "border border-accent/60 bg-accent-muted font-semibold text-accent hover:bg-accent/20"
                          : day.inMonth
                            ? "text-fg hover:bg-elevated"
                            : "text-fg-3/50 hover:bg-elevated/50",
                    )}
                  >
                    {day.day}
                  </button>
                );
              })}
            </div>
            <div className="mt-2.5 flex items-center justify-between border-t border-line pt-2 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  if (!todayKey) return;
                  setDateDraft(null);
                  setDatePart(todayKey);
                  setPickerMonth(todayKey.slice(0, 7));
                  if (!timePart) setTimePart("07:30");
                  setPickerOpen(false);
                  setError(null);
                }}
                className="font-semibold text-accent hover:underline"
              >
                Hôm nay
              </button>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="text-fg-2 hover:text-fg"
              >
                Đóng
              </button>
            </div>
          </m.div>
        )}
      </AnimatePresence>
      {invalidDate && <p role="alert" className="text-xs text-red-300">Nhập ngày hợp lệ theo dd/mm/yyyy.</p>}
      <p className="text-[11px] leading-relaxed text-fg-2">Mỗi Fanpage cách ít nhất 4 giờ giữa hai bài. Lưu lịch trước khi duyệt.</p>
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
    </form>
  );
}
