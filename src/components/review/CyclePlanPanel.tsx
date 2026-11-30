"use client";
import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Plus, Save, Wand2 } from "lucide-react";
import { monthlyCycleEnd } from "@/lib/cycle-dates";

type Slot = { id: string; scheduledAt: string; contentItemId: string | null; title: string | null; status: string | null };
type Plan = { id: string; startsOn: string; endsOn: string; targetCount: number; version: number; months: number | null; forever: number; slots: Slot[]; assigned: number; published: number; missed: number };
const today = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const after = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86400000).toISOString().slice(0, 10);
const showTime = (time: string) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(time));
const stateLabel: Record<string, string> = { pending_review: "Chờ duyệt", pending_client: "Chờ khách", approved: "Đã duyệt", scheduled: "Chờ đăng", published: "Đã đăng", changes_requested: "Đang sửa" };

export function CyclePlanPanel({ customerId, brandName, overdue, onChanged }: { customerId?: string; brandName?: string; overdue: number; onChanged: () => Promise<void> }) {
  const [plans, setPlans] = useState<Plan[]>([]), [selected, setSelected] = useState("");
  const [startsOn, setStartsOn] = useState(today), [endsOn, setEndsOn] = useState(() => monthlyCycleEnd(today())), [target, setTarget] = useState(10);
  const [months, setMonths] = useState(1), [forever, setForever] = useState(false);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const current = plans.find((plan) => plan.id === selected);
  const select = useCallback((plan?: Plan) => {
    setSelected(plan?.id ?? ""); setStartsOn(plan?.startsOn ?? today()); setEndsOn(plan?.endsOn ?? monthlyCycleEnd(today())); setTarget(plan?.targetCount ?? 10); setMonths(plan?.months ?? 1); setForever(Boolean(plan?.forever));
  }, []);
  useEffect(() => {
    if (!customerId) return;
    const controller = new AbortController();
    setLoading(true); setMessage("");
    void fetch(`/api/review/cycles?customerId=${encodeURIComponent(customerId)}`, { signal: controller.signal, cache: "no-store" })
      .then((response) => response.json()).then((data) => {
        if (!data.ok) throw new Error(data.message ?? "Không tải được kế hoạch.");
        setPlans(data.cycles);
        const active = data.cycles.find((plan: Plan) => plan.startsOn <= today() && plan.endsOn >= today()) ?? data.cycles.find((plan: Plan) => plan.startsOn > today()) ?? data.cycles[0];
        select(active);
      }).catch((error) => { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Lỗi kết nối."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [customerId, select, reload]);
  async function submit(action: "save" | "apply") {
    if (!customerId || busy || (action === "apply" && !current)) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/review/cycles", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, customerId,
        ...(action === "save" ? { id: selected || undefined, startsOn, endsOn, months: current && current.months === null && startsOn === current.startsOn && endsOn === current.endsOn ? undefined : months, forever, targetCount: target, version: current?.version } : { id: selected }) }) });
      const data = await response.json();
      setMessage(data.message ?? "Không xử lý được kế hoạch.");
      if (!response.ok || !data.ok) return;
      setPlans((previous) => [data.cycle, ...previous.filter((plan) => plan.id !== data.cycle.id)]); select(data.cycle);
      await onChanged();
    } catch { setMessage("Chưa xác nhận được kết quả. Tải lại kế hoạch trước khi thử lại."); }
    finally { setBusy(false); }
  }
  if (!customerId) return <div className="rounded-xl border border-accent/25 bg-accent/5 px-4 py-3 text-sm text-fg-2"><CalendarDays aria-hidden="true" className="mr-2 inline text-accent" size={16} />Chọn một Brand bên dưới để lập kế hoạch và sắp đều trong chu kỳ. Mỗi Brand có chỉ tiêu riêng.</div>;
  return <section aria-label={`Kế hoạch chu kỳ ${brandName ?? "Brand"}`} className="space-y-4 rounded-2xl border border-accent/25 bg-surface p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="flex items-center gap-2 text-base font-bold text-fg"><CalendarDays aria-hidden="true" size={18} className="text-accent" />Kế hoạch chu kỳ · {brandName}</h2>
        <p className="mt-1 text-xs leading-relaxed text-fg-2">Trải đều theo chỉ tiêu, giữ chỗ cho bài chưa viết. Chỉ áp dụng Brand này; tối thiểu 4 giờ giữa hai bài.</p></div>
      <button type="button" disabled={busy || loading} onClick={() => { const day = current ? after(current.endsOn, 1) : today(); select(); setStartsOn(day); setEndsOn(monthlyCycleEnd(day)); setMessage(""); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-xs text-fg-2 disabled:opacity-40"><Plus aria-hidden="true" size={14} />Chu kỳ mới</button>
    </div>
    {loading ? <p role="status" className="text-sm text-fg-2">Đang tải kế hoạch…</p> : <>
      {plans.length > 0 && <label className="block text-xs text-fg-2">Chọn kế hoạch<select name="cycleId" aria-label="Chọn kế hoạch chu kỳ" disabled={busy} value={selected} onChange={(event) => select(plans.find((plan) => plan.id === event.target.value))} className="mt-1 min-h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-fg"><option value="">Tạo kế hoạch mới</option>{plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.startsOn} → {plan.endsOn} · {plan.forever ? "Vĩnh viễn · " : ""}{plan.targetCount} {plan.forever ? "bài/tháng" : "bài"}</option>)}</select></label>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs text-fg-2">Ngày bắt đầu<input type="date" name="startsOn" autoComplete="off" aria-label="Ngày bắt đầu chu kỳ" value={startsOn} disabled={busy || Boolean(current?.assigned)} onChange={(event) => { setStartsOn(event.target.value); setEndsOn(monthlyCycleEnd(event.target.value, forever ? 1 : months)); }} className="mt-1 min-h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-fg disabled:opacity-50" /></label>
        <div className="space-y-2 text-xs text-fg-2"><label className="block">Thời hạn<select aria-label="Thời hạn chu kỳ" value={forever ? "forever" : "months"} disabled={busy || (Boolean(current?.assigned) && !current?.forever && current?.months !== 1)} onChange={(event) => { const value = event.target.value === "forever"; setForever(value); if (!current?.assigned) setEndsOn(monthlyCycleEnd(startsOn, value ? 1 : months)); }} className="mt-1 min-h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-fg"><option value="months">Theo số tháng</option><option value="forever">Vĩnh viễn</option></select></label>{!forever && <label className="block">Số tháng<input type="number" aria-label="Số tháng chạy" name="months" min={1} max={120} inputMode="numeric" value={months} disabled={busy || Boolean(current?.assigned)} onChange={(event) => { const value = Number(event.target.value); setMonths(value); setEndsOn(monthlyCycleEnd(startsOn, value)); }} className="mt-1 min-h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-fg" /></label>}</div>
        <label className="text-xs text-fg-2">{forever ? "Ngày kết thúc" : "Kết thúc chu kỳ · tự tính"}<input type={forever ? "text" : "date"} name="endsOn" aria-label="Ngày kết thúc chu kỳ tự tính" value={forever ? "Không giới hạn" : endsOn} readOnly className="mt-1 min-h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-fg" /></label>
        <label className="text-xs text-fg-2">{forever ? "Số bài mỗi tháng" : "Số bài trong toàn chu kỳ"}<input type="number" name="targetCount" inputMode="numeric" autoComplete="off" aria-label="Chỉ tiêu bài trong chu kỳ" min={1} max={120} value={target} disabled={busy} onChange={(event) => setTarget(Number(event.target.value))} className="mt-1 min-h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-fg" /></label>
      </div>
      {current && <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Chỉ tiêu", current.targetCount], ["Đã gắn bài", current.assigned], ["Chỗ chưa có nội dung", current.targetCount - current.assigned], ["Đã đăng", current.published]].map(([label, value]) => <div key={label} className="rounded-xl border border-line bg-canvas p-3"><p className="text-xs text-fg-2">{label}</p><p className="mt-1 text-xl font-bold tabular-nums text-accent">{value}</p></div>)}</div>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !startsOn || !endsOn || !target} onClick={() => void submit("save")} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-xs font-semibold text-fg disabled:opacity-40"><Save aria-hidden="true" size={14} />Lưu kế hoạch</button>
        <button type="button" disabled={busy || !current || current.endsOn < today() || startsOn !== current.startsOn || endsOn !== current.endsOn || target !== current.targetCount || forever !== Boolean(current.forever) || (current.months !== null && months !== current.months)} onClick={() => void submit("apply")} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-accent px-4 text-xs font-bold text-canvas disabled:opacity-40"><Wand2 aria-hidden="true" size={14} />{busy ? "Đang xử lý…" : "Sắp đều trong chu kỳ"}</button>
      </div>
      <p className="text-xs leading-relaxed text-fg-2">{forever ? `Vĩnh viễn: ${target} bài mỗi tháng. Tự tạo kế hoạch tháng hiện tại khi mở trang; bấm Sắp đều để gắn bài, không tự duyệt/đăng. Chọn Theo số tháng rồi lưu để dừng lặp. Kỳ đang xem: ${startsOn}–${endsOn}. ` : "Chỉ tiêu tính cho toàn bộ số tháng đã chọn. "}Nếu vượt chỉ tiêu (ví dụ 12 bài/10 chỗ), bài dư giữ làm dự phòng chưa có lịch. Tăng chỉ tiêu hoặc tạo chu kỳ sau để xếp tiếp. Gồm cả bài chưa đăng có lịch quá hạn. Giữ lịch đã đăng/chờ đăng tương lai; không tự duyệt bài. {overdue > 0 ? `${overdue} bài của Brand đang quá hạn.` : ""} {current?.missed ? `${current.missed} chỗ đã qua hạn; cần theo dõi phần thiếu.` : ""}</p>
      {message && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/25 bg-accent/5 p-3 text-sm text-fg"><p role="status" aria-live="polite">{message}</p><button type="button" disabled={busy} onClick={() => setReload((value) => value + 1)} className="min-h-10 rounded-lg border border-line px-3 text-xs text-fg-2">Tải lại kế hoạch</button></div>}
      {current && <details className="rounded-xl border border-line bg-canvas p-3"><summary className="cursor-pointer text-sm font-semibold text-fg">Xem {current.slots.length} chỗ trong kế hoạch</summary><ol className="mt-3 grid gap-2 sm:grid-cols-2">{current.slots.map((slot) => <li key={slot.id} className="rounded-lg border border-line p-3 text-xs [content-visibility:auto]"><span className="font-mono text-accent">{showTime(slot.scheduledAt)}</span><p className="mt-1 font-semibold text-fg">{slot.title ?? "Chưa có nội dung · đã giữ chỗ"}</p><p className="mt-1 text-fg-2">{slot.status ? stateLabel[slot.status] ?? slot.status : Date.parse(slot.scheduledAt) < Date.now() ? "Chỗ trống đã qua hạn" : "Chờ viết bài"}</p></li>)}</ol></details>}
    </>}
  </section>;
}
