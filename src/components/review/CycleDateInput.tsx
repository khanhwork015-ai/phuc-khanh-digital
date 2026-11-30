"use client";
import { useEffect, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import { formatCycleDate, parseCycleDate } from "@/lib/cycle-dates";

export function CycleDateInput({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const calendar = useRef<HTMLInputElement>(null);
  useEffect(() => { if (value) setDraft(null); }, [value]);
  const invalid = draft !== null && !parseCycleDate(draft);
  return <div className="relative mt-1 flex min-h-10 items-center rounded-xl border border-line bg-canvas focus-within:border-accent focus-within:ring-1 focus-within:ring-accent/30">
    <input type="text" name="startsOn" autoComplete="off" aria-label="Ngày bắt đầu chu kỳ" aria-invalid={invalid || undefined} aria-describedby={invalid ? "cycle-date-error" : undefined}
      placeholder="dd/mm/yyyy" maxLength={10} disabled={disabled} value={draft ?? formatCycleDate(value)}
      onChange={(event) => { setDraft(event.target.value); onChange(parseCycleDate(event.target.value)); }}
      className="min-h-10 w-full min-w-0 rounded-xl bg-transparent px-3 text-sm tabular-nums text-fg outline-none disabled:opacity-50" />
    <button type="button" aria-label="Mở lịch chọn ngày bắt đầu" disabled={disabled} onClick={() => calendar.current?.showPicker()}
      className="flex size-10 shrink-0 items-center justify-center rounded-lg text-accent hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"><CalendarDays aria-hidden="true" size={16} /></button>
    <input ref={calendar} type="date" tabIndex={-1} aria-hidden="true" disabled={disabled} value={value}
      onChange={(event) => { setDraft(null); onChange(event.target.value); }} className="pointer-events-none absolute bottom-0 right-0 size-px opacity-0" />
    {invalid && <span id="cycle-date-error" className="absolute left-0 top-full mt-1 text-[11px] text-red-400">Nhập ngày hợp lệ theo dd/mm/yyyy.</span>}
  </div>;
}
