"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import { CalendarDays, ChevronDown, Loader2, Save, Sparkles, Wand2 } from "lucide-react";
import { monthlyCycleEnd, formatCycleDate } from "@/lib/cycle-dates";

import { SelectDropdown } from "@/components/ui/SelectDropdown";
import { useToast } from "@/components/ui/ToastProvider";
import { CycleDateInput } from "./CycleDateInput";
import { ReviewContentStudioButton } from "./ReviewContentStudioButton";

type Slot = { id: string; position: number; scheduledAt: string; contentItemId: string | null; title: string | null; status: string | null };
type Plan = { id: string; startsOn: string; endsOn: string; targetCount: number; version: number; months: number | null; forever: number; slots: Slot[]; assigned: number; published: number };
type AvailablePost = { id: string; title: string; status: string };
type GenerationProgress = { creating: number; created: number };
const today = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const showTime = (time: string) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(time));
const stateLabel: Record<string, string> = { pending_review: "Chờ duyệt", pending_client: "Chờ khách", approved: "Đã duyệt", scheduled: "Chờ đăng", published: "Đã đăng", changes_requested: "Đang sửa" };
const editableStatus = ["pending_review", "pending_client", "changes_requested", "approved"];
const inputTime = (time: string) => new Date(Date.parse(time) + 7 * 3600000).toISOString().slice(0, 16);

export function CyclePlanPanel({ customerId, brandName, onJumpToPost, onChanged, revision = 0,studioEnabled=false }: { customerId?: string; brandName?: string; onJumpToPost?: (id: string) => void; onChanged: (changedIds?: string[]) => Promise<void>; revision?: number;studioEnabled?:boolean }) {
  const [plans, setPlans] = useState<Plan[]>([]), [selected, setSelected] = useState("");
  const toast = useToast();
  const selectedRef = useRef("");
  const [availablePosts, setAvailablePosts] = useState<AvailablePost[]>([]);
  const [startsOn, setStartsOn] = useState(today), [endsOn, setEndsOn] = useState(() => monthlyCycleEnd(today())), [target, setTarget] = useState(10);
  const [months, setMonths] = useState(1), [forever, setForever] = useState(false);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [collapsed, setCollapsed] = useState(false), [createOpen, setCreateOpen] = useState(false);
  const [createCount, setCreateCount] = useState(1), [createNote, setCreateNote] = useState("");
  const [createBusy, setCreateBusy] = useState(false), [generationError, setGenerationError] = useState("");
  const [replaceSlot, setReplaceSlot] = useState<Slot | null>(null), [replacePostId, setReplacePostId] = useState(""), [replaceBusy, setReplaceBusy] = useState(false), [replaceError, setReplaceError] = useState("");
  const [moveSlot, setMoveSlot] = useState<Slot | null>(null), [moveTime, setMoveTime] = useState(""), [moveBusy, setMoveBusy] = useState(false), [moveError, setMoveError] = useState("");
  const [generation, setGeneration] = useState<GenerationProgress>({ creating: 0, created: 0 });
  const generationRef = useRef(generation), dialogRef = useRef<HTMLDialogElement>(null), replaceDialogRef = useRef<HTMLDialogElement>(null);
  const moveDialogRef = useRef<HTMLDialogElement>(null);
  const modalOpen = createOpen || Boolean(replaceSlot) || Boolean(moveSlot);
  const current = plans.find((plan) => plan.id === selected);
  const assignedIds = new Set((current?.slots ?? []).map((slot) => slot.contentItemId).filter(Boolean));
  const selectableAvailablePosts = availablePosts.filter((post) => !assignedIds.has(post.id));
  const targetSlot = current?.slots.find((slot) => slot.id !== moveSlot?.id && inputTime(slot.scheduledAt) === moveTime);
  const select = useCallback((plan?: Plan) => {
    selectedRef.current = plan?.id ?? "";
    setSelected(plan?.id ?? ""); setStartsOn(plan?.startsOn ?? today()); setEndsOn(plan?.endsOn ?? monthlyCycleEnd(today())); setTarget(plan?.targetCount ?? 10); setMonths(plan?.months ?? 1); setForever(Boolean(plan?.forever));
  }, []);
  useEffect(() => {
    if (!customerId) return;
    const controller = new AbortController();
    setLoading(true); setMessage("");
    void fetch(`/api/review/cycles?customerId=${encodeURIComponent(customerId)}`, { signal: controller.signal, cache: "no-store" })
      .then((response) => response.json()).then((data) => {
        if (!data.ok) throw new Error(data.message ?? "Không tải được kế hoạch.");
        setPlans(data.cycles); setAvailablePosts(Array.isArray(data.availablePosts) ? data.availablePosts : []);
        const active = data.cycles.find((plan: Plan) => plan.startsOn <= today() && plan.endsOn >= today()) ?? data.cycles.find((plan: Plan) => plan.startsOn > today()) ?? data.cycles[0];
        select(data.cycles.find((plan: Plan) => plan.id === selectedRef.current) ?? active);
      }).catch((error) => { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Lỗi kết nối."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [customerId, select, reload, revision]);
  const refreshGeneration = useCallback(async () => {
    if (!customerId) return;
    try {
      const response = await fetch(`/api/review/content-generation?customerId=${encodeURIComponent(customerId)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message ?? "Chưa tải được tiến độ tạo bài.");
      const next = { creating: Number(data.creating) || 0, created: Number(data.created) || 0 };
      const newPostsArrived = next.created > generationRef.current.created;
      generationRef.current = next;
      setGeneration(next);
      setGenerationError("");
      if (newPostsArrived) await onChanged();
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "Chưa tải được tiến độ tạo bài.");
    }
  }, [customerId, onChanged]);
  useEffect(() => { void refreshGeneration(); }, [refreshGeneration]);
  useEffect(() => {
    if (!generation.creating) return;
    const timer = window.setInterval(() => { void refreshGeneration(); }, 12_000);
    return () => window.clearInterval(timer);
  }, [generation.creating, refreshGeneration]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (createOpen && !dialog.open) dialog.showModal();
    else if (!createOpen && dialog.open) dialog.close();
  }, [createOpen]);
  useEffect(() => {
    const dialog = replaceDialogRef.current;
    if (!dialog) return;
    if (replaceSlot && !dialog.open) dialog.showModal();
    else if (!replaceSlot && dialog.open) dialog.close();
  }, [replaceSlot]);
  useEffect(() => {
    const dialog = moveDialogRef.current;
    if (!dialog) return;
    if (moveSlot && !dialog.open) dialog.showModal();
    else if (!moveSlot && dialog.open) dialog.close();
  }, [moveSlot]);
  useEffect(() => {
    if (!modalOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [modalOpen]);
  async function submit(action: "save" | "apply") {
    if (!customerId || busy || (action === "apply" && !current)) return;
    setBusy(true); setMessage("");
    const tid = toast.loading(action === "save" ? "Đang lưu kế hoạch…" : "Đang áp dụng kế hoạch…");
    try {
      const response = await fetch("/api/review/cycles", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, customerId,
        ...(action === "save" ? { id: selected || undefined, startsOn, endsOn, months: current && current.months === null && startsOn === current.startsOn && endsOn === current.endsOn ? undefined : months, forever, targetCount: target, version: current?.version } : { id: selected }) }) });
      const data = await response.json();
      const msg = data.message ?? "Không xử lý được kế hoạch.";
      setMessage(msg);
      if (!response.ok || !data.ok) { toast.update(tid, { type: "error", title: "Thao tác thất bại", description: msg }); return; }
      setPlans((previous) => [data.cycle, ...previous.filter((plan) => plan.id !== data.cycle.id)]); select(data.cycle);
      if (Array.isArray(data.availablePosts)) setAvailablePosts(data.availablePosts);
      await onChanged();
      toast.update(tid, { type: "success", title: msg });
    } catch {
      const msg = "Chưa xác nhận được kết quả. Tải lại kế hoạch trước khi thử lại.";
      setMessage(msg);
      toast.update(tid, { type: "error", title: "Lỗi lưu kế hoạch", description: msg });
    }
    finally { setBusy(false); }
  }
  async function createContent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customerId || createBusy) return;
    setCreateBusy(true); setGenerationError("");
    try {
      const response = await fetch("/api/review/content-generation", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: crypto.randomUUID(), customerId, count: createCount, note: createNote.trim() }) });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message ?? "Không giao được yêu cầu tạo bài.");
      setMessage(data.message ?? "Đã giao việc cho Cộng sự Sản xuất Content.");
      setCreateOpen(false); setCreateNote(""); setCreateCount(1);
      await Promise.all([refreshGeneration(), onChanged()]);
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "Chưa xác nhận được kết quả giao việc.");
    } finally { setCreateBusy(false); }
  }
  async function replaceContent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customerId || !current || !replaceSlot || !replacePostId || replaceBusy) return;
    setReplaceBusy(true); setReplaceError(""); setMessage("");
    const tid = toast.loading("Đang cập nhật bài trong kế hoạch…");
    try {
      const response = await fetch("/api/review/cycles", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "replace", customerId, id: current.id, slotId: replaceSlot.id, contentItemId: replacePostId, version: current.version }) });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message ?? "Không đổi được bài trong kế hoạch.");
      const okMsg = data.message ?? "Đã đổi bài trong kế hoạch.";
      setMessage(okMsg);
      setPlans((previous) => previous.map((plan) => plan.id === data.cycle.id ? data.cycle : plan));
      select(data.cycle);
      setAvailablePosts(Array.isArray(data.availablePosts) ? data.availablePosts : []);
      setReplaceSlot(null); setReplacePostId(""); setReplaceError("");
      await onChanged();
      toast.update(tid, { type: "success", title: okMsg });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Chưa xác nhận được kết quả đổi bài.";
      setReplaceError(msg);
      toast.update(tid, { type: "error", title: "Không đổi được bài", description: msg });
    } finally { setReplaceBusy(false); }
  }
  async function moveContent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customerId || !current || !moveSlot || !moveTime || moveBusy) return;
    setMoveBusy(true); setMoveError("");
    const tid = toast.loading("Đang lưu lịch mới…");
    try {
      const response = await fetch("/api/review/cycles", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "move", customerId, id: current.id, slotId: moveSlot.id, contentItemId: moveSlot.contentItemId ?? undefined, scheduledAt: moveTime, version: current.version }) });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message ?? "Không đổi được lịch. Tải lại kế hoạch trước khi thử lại.");
      setPlans((previous) => previous.map((plan) => plan.id === data.cycle.id ? data.cycle : plan));
      select(data.cycle);
      setAvailablePosts(Array.isArray(data.availablePosts) ? data.availablePosts : []);
      setMessage(data.message); setMoveSlot(null);
      await onChanged(Array.isArray(data.items) ? data.items.map((item: { id: string }) => item.id) : []);
      toast.update(tid, { type: "success", title: data.message ?? "Đã lưu lịch mới." });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Chưa xác nhận được lịch mới. Đóng cửa sổ và tải lại kế hoạch trước khi thử lại.";
      setMoveError(msg);
      toast.update(tid, { type: "error", title: "Không đổi được lịch", description: msg });
    } finally { setMoveBusy(false); }
  }
  if (!customerId) return <div className="rounded-xl border border-accent/25 bg-accent/5 px-4 py-3 text-sm text-fg-2"><CalendarDays aria-hidden="true" className="mr-2 inline text-accent" size={16} />Chọn một Brand trong bộ lọc để xem kế hoạch chu kỳ.</div>;
  return <section aria-label={`Kế hoạch chu kỳ ${brandName ?? "Brand"}`} className="space-y-4 rounded-2xl border border-accent/25 bg-surface p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="flex items-center gap-2 text-base font-bold text-fg"><CalendarDays aria-hidden="true" size={18} className="text-accent" />Kế hoạch chu kỳ · {brandName}</h2>
        <p className="mt-1 hidden text-xs leading-relaxed text-fg-2 md:block">Trải đều theo chỉ tiêu, giữ chỗ cho bài chưa viết. Chỉ áp dụng Brand này; tối thiểu 4 giờ giữa hai bài.</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="hidden text-xs text-fg-2 sm:block">Đang tạo: <strong className="text-fg">{generation.creating}</strong> · Đã tạo xong: <strong className="text-fg">{generation.created}</strong></p>
        <button type="button" aria-expanded={!collapsed} aria-controls="cycle-plan-content" onClick={() => setCollapsed((value) => !value)} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-xs text-fg-2 hover:text-fg">
          <ChevronDown aria-hidden="true" size={14} className={`transition-transform duration-200 ${collapsed ? "" : "rotate-180"}`} />{collapsed ? "Mở rộng" : "Thu gọn"}
        </button>
      </div>
    </div>
    <AnimatePresence initial={false}>
    {!collapsed && <m.div id="cycle-plan-content" initial={{ opacity: 0, height: 0, y: -7 }} animate={{ opacity: 1, height: "auto", y: 0 }} exit={{ opacity: 0, height: 0, y: -7 }} transition={{ duration: 0.22, ease: "easeOut" }} className="space-y-4 overflow-hidden">
    {loading ? <p role="status" className="text-sm text-fg-2">Đang tải kế hoạch…</p> : <>
      {plans.length > 0 && <div className="space-y-1 text-xs text-fg-2"><p>Chọn kế hoạch</p><SelectDropdown ariaLabel="Chọn kế hoạch chu kỳ" disabled={busy} value={selected} onChange={(value) => select(plans.find((plan) => plan.id === value))} options={[{ value: "", label: "Tạo kế hoạch mới" }, ...plans.map((plan) => ({ value: plan.id, label: `${formatCycleDate(plan.startsOn)} → ${formatCycleDate(plan.endsOn)} · ${plan.forever ? "Vĩnh viễn · " : ""}${plan.targetCount} ${plan.forever ? "bài/tháng" : "bài"}` }))]} /></div>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="text-xs text-fg-2"><p>Ngày bắt đầu</p><CycleDateInput key={selected} value={startsOn} disabled={busy || Boolean(current?.assigned)} onChange={(value) => { setStartsOn(value); setEndsOn(monthlyCycleEnd(value, forever ? 1 : months)); }} /></div>
        <div className="space-y-2 text-xs text-fg-2"><div className="space-y-1"><p>Thời hạn</p><SelectDropdown ariaLabel="Thời hạn chu kỳ" value={forever ? "forever" : "months"} disabled={busy || (Boolean(current?.assigned) && !current?.forever && current?.months !== 1)} onChange={(choice) => { const value = choice === "forever"; setForever(value); if (!current?.assigned) setEndsOn(monthlyCycleEnd(startsOn, value ? 1 : months)); }} options={[{ value: "months", label: "Theo số tháng" }, { value: "forever", label: "Vĩnh viễn" }]} /></div>{!forever && <label className="block">Số tháng<input type="number" aria-label="Số tháng chạy" name="months" min={1} max={120} inputMode="numeric" value={months} disabled={busy || Boolean(current?.assigned)} onChange={(event) => { const value = Number(event.target.value); setMonths(value); setEndsOn(monthlyCycleEnd(startsOn, value)); }} className="mt-1 min-h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-fg" /></label>}</div>
        <label className="text-xs text-fg-2">{forever ? "Ngày kết thúc" : "Kết thúc chu kỳ · tự tính"}<input type="text" name="endsOn" aria-label="Ngày kết thúc chu kỳ tự tính" value={forever ? "Không giới hạn" : formatCycleDate(endsOn)} readOnly className="mt-1 min-h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-fg" /></label>
        <label className="text-xs text-fg-2">{forever ? "Số bài mỗi tháng" : "Số bài trong toàn chu kỳ"}<input type="number" name="targetCount" inputMode="numeric" autoComplete="off" aria-label="Chỉ tiêu bài trong chu kỳ" min={1} max={120} value={target} disabled={busy} onChange={(event) => setTarget(Number(event.target.value))} className="mt-1 min-h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-fg" /></label>
      </div>
      <div className={`grid grid-cols-2 gap-2 ${current ? "sm:grid-cols-3 xl:grid-cols-6" : "sm:grid-cols-2"}`}>
        {current && [["Chỉ tiêu", current.targetCount], ["Đã gắn bài", current.assigned], ["Chỗ chưa có nội dung", current.targetCount - current.assigned], ["Đã đăng", current.published]].map(([label, value]) => <div key={label} className="rounded-xl border border-line bg-canvas p-3"><p className="text-xs text-fg-2">{label}</p><p className="mt-1 text-xl font-bold tabular-nums text-accent">{value}</p></div>)}
        {[["Số bài đang tạo", generation.creating], ["Số bài đã tạo xong", generation.created]].map(([label, value]) => <div key={label} className="rounded-xl border border-line bg-canvas p-3"><p className="text-xs text-fg-2">{label}</p><p className="mt-1 text-xl font-bold tabular-nums text-accent">{value}</p></div>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !startsOn || !endsOn || !target} onClick={() => void submit("save")} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-xs font-semibold text-fg disabled:opacity-40"><Save aria-hidden="true" size={14} />Lưu kế hoạch</button>
        <button type="button" disabled={busy || !current || current.endsOn < today() || startsOn !== current.startsOn || endsOn !== current.endsOn || target !== current.targetCount || forever !== Boolean(current.forever) || (current.months !== null && months !== current.months)} onClick={() => void submit("apply")} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-accent px-4 text-xs font-bold text-canvas disabled:opacity-40"><Wand2 aria-hidden="true" size={14} />{busy ? "Đang xử lý…" : "Sắp đều trong chu kỳ"}</button>
        {studioEnabled&&customerId?<ReviewContentStudioButton key={customerId} customerId={customerId} brandName={brandName} onChanged={()=>onChanged()} compact/>:<button type="button" onClick={() => { setGenerationError(""); setCreateOpen(true); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-4 text-xs font-bold text-accent hover:bg-accent/15"><Sparkles aria-hidden="true" size={14} />Tạo bài</button>}
      </div>
      {generationError && <p role="status" aria-live="polite" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">{generationError}</p>}
      {message && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/25 bg-accent/5 p-3 text-sm text-fg"><p role="status" aria-live="polite">{message}</p><button type="button" disabled={busy} onClick={() => setReload((value) => value + 1)} className="min-h-10 rounded-lg border border-line px-3 text-xs text-fg-2">Tải lại kế hoạch</button></div>}
      {current && <details className="rounded-xl border border-line bg-canvas p-3">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm font-semibold text-fg">
          <span>Xem {current.slots.length} chỗ trong kế hoạch</span>
          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${selectableAvailablePosts.length > 0 ? "bg-accent/15 text-accent" : "bg-surface text-fg-2"}`}>
            {selectableAvailablePosts.length > 0 ? `${selectableAvailablePosts.length} bài chưa xếp lịch` : "Chưa có bài dự bị"}
          </span>
        </summary>
        <ol className="mt-3 grid gap-2 sm:grid-cols-2">{current.slots.map((slot) => {
        const future = Date.parse(slot.scheduledAt) > Date.now() + 2 * 60_000;
        const hasPost = Boolean(slot.contentItemId);
        const canPick = !hasPost && future;
        const canReplace = hasPost && slot.status !== "published" && future && selectableAvailablePosts.length > 0;
        const canMove = hasPost ? editableStatus.includes(slot.status ?? "") : true;
        return <li key={slot.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-3 text-xs [content-visibility:auto] ${!hasPost && !future ? "opacity-55" : ""}`}>
          <div className="min-w-0 flex-1"><span className="font-mono text-accent">{showTime(slot.scheduledAt)}</span><p className="mt-1 font-semibold text-fg">{slot.title ?? "Chỗ trống · chưa có bài"}</p><p className="mt-1 text-fg-2">{slot.status ? stateLabel[slot.status] ?? slot.status : future ? "Chỗ trống" : "Đã qua hạn"}</p></div>
          {(canPick || canReplace || canMove || (hasPost && onJumpToPost)) && <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            {canPick && <button type="button" disabled={busy || selectableAvailablePosts.length === 0} title={selectableAvailablePosts.length === 0 ? "Chưa có bài chưa xếp lịch" : "Chọn bài đưa vào chỗ trống này"} onClick={() => { setReplaceSlot(slot); setReplacePostId(selectableAvailablePosts[0]?.id ?? ""); setReplaceError(""); }} className="inline-flex min-h-9 items-center justify-center rounded-lg border border-accent/40 bg-accent/10 px-3 text-[11px] font-semibold text-accent hover:bg-accent/15 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45">Chọn bài</button>}
            {hasPost && onJumpToPost && <button type="button" onClick={() => onJumpToPost(slot.contentItemId!)} className="inline-flex min-h-9 items-center justify-center rounded-lg border border-line px-2.5 text-[11px] font-semibold text-fg-2 hover:text-fg">Đi đến</button>}
            {canMove && <button type="button" disabled={busy || moveBusy} onClick={() => { setMoveSlot(slot); setMoveTime(inputTime(slot.scheduledAt)); setMoveError(""); }} className="inline-flex min-h-9 items-center justify-center rounded-lg border border-accent/40 bg-accent/10 px-2.5 text-[11px] font-semibold text-accent hover:bg-accent/15 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50">Đổi lịch</button>}
            {canReplace && <button type="button" disabled={busy} onClick={() => { setReplaceSlot(slot); setReplacePostId(selectableAvailablePosts[0]?.id ?? ""); setReplaceError(""); }} className="inline-flex min-h-9 items-center justify-center rounded-lg border border-line px-2.5 text-[11px] font-semibold text-fg-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50">Đổi bài</button>}
          </div>}
        </li>;
      })}</ol></details>}
    </>}
    </m.div>}
    </AnimatePresence>
    <dialog ref={moveDialogRef} aria-label="Đổi lịch trong kế hoạch" onCancel={(event) => { event.preventDefault(); if (!moveBusy) setMoveSlot(null); }} onClick={(event) => { if (event.target === event.currentTarget && !moveBusy) setMoveSlot(null); }} className="m-auto max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),34rem)] overflow-y-auto rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/70">
      <form onSubmit={moveContent} className="space-y-4 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="text-lg font-bold">Đổi lịch trong kế hoạch</h3><p className="mt-1 break-words text-sm text-fg-2">{moveSlot?.title ?? (moveSlot ? `Chỗ trống #${moveSlot.position + 1} · chưa có bài` : "")}</p></div><button type="button" disabled={moveBusy} onClick={() => setMoveSlot(null)} aria-label="Đóng cửa sổ đổi lịch" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-line text-fg-2 hover:text-fg disabled:opacity-50"><span aria-hidden="true">×</span></button></div>
        {moveSlot?.contentItemId && <div><label htmlFor="cycle-target-slot" className="block text-sm font-medium">Chuyển sang chỗ có sẵn</label><SelectDropdown id="cycle-target-slot" ariaLabel="Chỗ đích trong kế hoạch" value={targetSlot?.id ?? ""} disabled={moveBusy} onChange={(id) => { const slot = current?.slots.find((slot) => slot.id === id); if (slot) setMoveTime(inputTime(slot.scheduledAt)); setMoveError(""); }}
          className="mt-2 [&>button]:min-h-11" menuClassName="static mt-2 max-h-[min(12rem,30dvh)] min-w-0"
          placeholder="Chọn chỗ để chuyển hoặc hoán đổi"
          options={(current?.slots ?? []).filter((slot) => slot.id !== moveSlot?.id && Date.parse(slot.scheduledAt) > Date.now() + 2 * 60_000 && (!slot.contentItemId || editableStatus.includes(slot.status ?? ""))).map((slot) => ({ value: slot.id, label: showTime(slot.scheduledAt), sublabel: slot.title ?? "Chỗ trống · chuyển bài vào đây" }))} /></div>}
        <label className="block text-sm font-medium">{moveSlot?.contentItemId ? "Hoặc nhập ngày giờ mới · giờ Việt Nam" : "Chọn ngày giờ mới cho chỗ này · giờ Việt Nam"}<input type="datetime-local" required value={moveTime} min={current ? `${current.startsOn}T00:00` : undefined} max={current ? `${current.endsOn}T23:59` : undefined} disabled={moveBusy} onChange={(event) => { setMoveTime(event.target.value); setMoveError(""); }} className="mt-2 min-h-11 w-full min-w-0 rounded-lg border border-line bg-canvas px-3 text-sm text-fg focus-visible:outline-2 focus-visible:outline-accent" /></label>
        <p className="text-sm leading-relaxed text-fg-2">{moveSlot?.contentItemId && targetSlot?.contentItemId ? `Sẽ hoán đổi lịch với “${targetSlot.title}”. Cả hai bài giữ nguyên trạng thái duyệt.` : moveSlot?.contentItemId && targetSlot ? "Bài sẽ chuyển sang chỗ trống đã chọn; chỗ cũ được để trống." : "Lịch mới phải từ hiện tại trở đi, trong chu kỳ và cách các bài, chỗ đã giữ khác ít nhất 4 giờ."}</p>
        {moveError && <div className="space-y-2"><p role="alert" className="text-sm text-fg">{moveError}</p><button type="button" disabled={moveBusy} onClick={() => { setMoveSlot(null); setReload((value) => value + 1); }} className="min-h-11 rounded-lg border border-line px-3 text-xs text-fg-2">Tải lại kế hoạch</button></div>}
        <div className="flex justify-end gap-2 border-t border-line pt-4"><button type="button" disabled={moveBusy} onClick={() => setMoveSlot(null)} className="min-h-11 rounded-lg border border-line px-4 text-xs font-semibold text-fg-2 disabled:opacity-50">Hủy</button><button type="submit" disabled={moveBusy || !moveTime || Boolean(moveSlot && inputTime(moveSlot.scheduledAt) === moveTime)} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-accent px-4 text-xs font-bold text-canvas disabled:opacity-50">{moveBusy && <Loader2 aria-hidden="true" size={14} className="animate-spin" />}{moveBusy ? "Đang lưu…" : targetSlot?.contentItemId ? "Xác nhận hoán đổi" : "Lưu lịch mới"}</button></div>
      </form>
    </dialog>
    <dialog ref={dialogRef} aria-label="Tạo bài cho Brand" onCancel={(event) => { event.preventDefault(); if (!createBusy) setCreateOpen(false); }} onClick={(event) => { if (event.target === event.currentTarget && !createBusy) setCreateOpen(false); }} className="m-auto w-[min(92vw,34rem)] rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/70">
      <form onSubmit={createContent} className="space-y-4 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3"><div><h3 className="text-lg font-bold">Tạo bài · {brandName}</h3><p className="mt-1 text-xs leading-relaxed text-fg-2">Giao việc cho Cộng sự Sản xuất Content. Bài sẽ được đưa vào giao diện duyệt khi Javis đồng bộ xong.</p></div>
          <button type="button" disabled={createBusy} onClick={() => setCreateOpen(false)} aria-label="Đóng cửa sổ tạo bài" className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-line text-fg-2 hover:text-fg disabled:opacity-40"><span aria-hidden="true">×</span></button></div>
        <label className="block text-sm font-medium text-fg">Số lượng bài
          <input type="number" min={1} max={30} step={1} required value={createCount} disabled={createBusy} onChange={(event) => setCreateCount(Math.max(1, Math.min(30, Number(event.target.value) || 1)))} className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-fg focus:border-accent focus:outline-none" />
          <span className="mt-1 block text-xs font-normal text-fg-3">Tạo từ 1 đến 30 bài trong một lượt.</span>
        </label>
        <label className="block text-sm font-medium text-fg">Prompt hoặc ghi chú thêm
          <textarea value={createNote} maxLength={2_000} rows={5} disabled={createBusy} onChange={(event) => setCreateNote(event.target.value)} placeholder="Ví dụ: ưu tiên nội dung giới thiệu sản phẩm mới, giọng gần gũi, tránh nhắc giá..." className="mt-1.5 w-full resize-y rounded-xl border border-line bg-canvas px-3 py-2.5 text-sm text-fg placeholder:text-fg-3 focus:border-accent focus:outline-none" />
          <span className="mt-1 block text-right text-xs font-normal text-fg-3">{createNote.length}/2000</span>
        </label>
        {generationError && <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">{generationError}</p>}
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" disabled={createBusy} onClick={() => setCreateOpen(false)} className="inline-flex min-h-10 items-center rounded-lg border border-line px-4 text-xs font-semibold text-fg-2 disabled:opacity-40">Hủy</button>
          <button type="submit" disabled={createBusy} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-accent px-4 text-xs font-bold text-canvas disabled:opacity-50">{createBusy ? <Loader2 aria-hidden="true" size={14} className="animate-spin" /> : <Sparkles aria-hidden="true" size={14} />}{createBusy ? "Đang giao việc…" : "Giao tạo bài"}</button>
        </div>
      </form>
    </dialog>
    <dialog ref={replaceDialogRef} aria-label={replaceSlot?.contentItemId ? "Đổi bài trong kế hoạch" : "Chọn bài vào chỗ trống"} onCancel={(event) => { event.preventDefault(); if (!replaceBusy) setReplaceSlot(null); }} onClick={(event) => { if (event.target === event.currentTarget && !replaceBusy) setReplaceSlot(null); }} className="m-auto max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),34rem)] overflow-y-auto rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/70">
      <form onSubmit={replaceContent} className="space-y-4 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-lg font-bold">{replaceSlot?.contentItemId ? "Đổi bài trong kế hoạch" : "Chọn bài vào chỗ trống"}</h3>
            <p className="mt-1 text-xs leading-relaxed text-fg-2">
              {replaceSlot?.contentItemId
                ? `Chọn một bài dự bị chưa đăng để thay cho “${replaceSlot.title}”. Bài hiện tại sẽ trở thành bài dự bị.`
                : `Chọn một bài chưa xếp lịch để đưa vào chỗ ${replaceSlot ? replaceSlot.position + 1 : ""}${replaceSlot ? ` (${showTime(replaceSlot.scheduledAt)})` : ""}.`}
            </p>
          </div>
          <button type="button" disabled={replaceBusy} onClick={() => setReplaceSlot(null)} aria-label="Đóng cửa sổ chọn bài" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-line text-fg-2 hover:text-fg disabled:opacity-40"><span aria-hidden="true">×</span></button>
        </div>
        <div>
          <label htmlFor="cycle-replacement-post" className="block text-sm font-medium text-fg">{replaceSlot?.contentItemId ? "Bài thay thế" : "Bài đưa vào chỗ trống"}</label>
          <SelectDropdown id="cycle-replacement-post" ariaLabel={replaceSlot?.contentItemId ? "Bài thay thế" : "Bài đưa vào chỗ trống"} value={replacePostId} disabled={replaceBusy} onChange={(value) => { setReplacePostId(value); setReplaceError(""); }}
            className="mt-2 [&>button]:min-h-11" menuClassName="static mt-2 max-h-[min(8rem,20dvh)] min-w-0"
            options={selectableAvailablePosts.map((post) => ({ value: post.id, label: post.title, sublabel: stateLabel[post.status] ?? post.status }))} />
        </div>
        {replaceError && <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3"><p role="alert" className="text-xs text-amber-200">{replaceError}</p><button type="button" disabled={replaceBusy} onClick={() => { setReplaceSlot(null); setReplaceError(""); setReload((value) => value + 1); }} className="min-h-9 rounded-lg border border-line px-3 text-xs text-fg-2 hover:text-fg">Tải lại kế hoạch</button></div>}
        <div className="flex justify-end gap-2 border-t border-line pt-4"><button type="button" disabled={replaceBusy} onClick={() => setReplaceSlot(null)} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-line px-4 text-xs font-semibold text-fg-2 disabled:opacity-40">Hủy</button><button type="submit" disabled={replaceBusy || !replacePostId} className="inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-4 text-xs font-bold text-canvas disabled:opacity-50">{replaceBusy ? "Đang lưu…" : replaceSlot?.contentItemId ? "Xác nhận đổi" : "Gắn bài vào chỗ này"}</button></div>
      </form>
    </dialog>
  </section>;
}
