"use client";

import { CalendarClock, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Loader2, RefreshCw, Save, Search, Wand2, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatPostTime } from "@/components/content/FacebookPostPreview";
import { PostReviewModal, type ActionResult, type ReviewAction } from "@/components/content/PostReviewModal";
import { useToast } from "@/components/ui/ToastProvider";
import { easeOutExpo } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { scheduleError } from "@/lib/publish-policy";
import { toMediaVariant } from "@/lib/media-url";
import { brandAvatar } from "@/lib/brand-avatar";
import { AdminContentRequests } from "@/components/review/AdminContentRequests";
import { ContentCalendar } from "@/components/review/ContentCalendar";
import { CreateContentButton } from "@/components/review/CreateContentButton";
import { BrandKitButton } from "@/components/review/BrandKitButton";
import { FloatingReviewMenu } from "@/components/review/FloatingReviewMenu";
import { calendarMonthDays, calendarScheduleForDate, isPostOverdue, shiftCalendarMonth, vietnamDateKey } from "@/lib/content-calendar";
import { formatVietnamSchedule } from "@/lib/auto-schedule";
import { formatCycleDate, parseCycleDate } from "@/lib/cycle-dates";
import type { PostContentEdit } from "@/lib/approval-bridge";

type ContentRow = {
  id: string;
  code: string;
  title: string;
  caption: string;
  mediaUrls: string[];
  status: string;
  rawStatus: string;
  customerApproved?: boolean;
  scheduledAt: string | null;
  publishedAt?: string | null;
  customerName: string;
  customerSlug: string | null;
  customerId: string;
  fanpageConnected?: boolean;
  logoUrl: string | null;
  feedback: string;
  feedbackHistory: string;
  scheduleError: string;
  editRequestedByRole: string;
  postId: string;
  editable: boolean;
  actions: ReviewAction[];
};

const BATCH_SIZE = 6;

const statusLabel: Record<string, string> = {
  pending_review: "Chờ duyệt",
  pending_client: "Chờ khách",
  approved: "Cần đặt giờ",
  changes_requested: "Đang sửa",
  scheduled: "Chờ đăng",
  published: "Đã đăng",
};

const connectedTabs = [
  { value: "all", label: "Tất cả" },
  { value: "pending_review", label: "Chờ duyệt" },
  { value: "pending_client", label: "Chờ khách" },
  { value: "changes_requested", label: "Đang sửa" },
  { value: "approved", label: "Cần đặt giờ" },
  { value: "scheduled", label: "Chờ đăng" },
  { value: "published", label: "Đã đăng" },
];

const demoTabs = [
  { value: "all", label: "Tất cả" },
  { value: "pending_review", label: "Chờ duyệt" },
  { value: "pending_client", label: "Chờ khách" },
  { value: "changes_requested", label: "Đang sửa" },
  { value: "approved", label: "Cần đặt giờ" },
];

const pickerWeekdays = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

function PostScheduleEditor({ item, onSaved }: { item: ContentRow; onSaved: (message: string) => Promise<void> }) {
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
      const response = await fetch(`/api/admin/content/${item.id}/schedule`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scheduledAt: value }),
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
    }
    finally { setBusy(false); }
  }
  return <form ref={pickerRef} onSubmit={(event) => { event.preventDefault(); void save(); }} className="space-y-2 rounded-xl border border-line bg-canvas/80 p-3">
    <label htmlFor={`schedule-${item.id}`} className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg">
      <CalendarClock size={14} className="text-accent" aria-hidden="true" />Lịch đăng · Giờ Việt Nam
    </label>
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative flex min-h-11 min-w-36 flex-1 items-center rounded-lg border border-line bg-surface focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
        <input id={`schedule-${item.id}`} type="text" autoComplete="off" placeholder="dd/mm/yyyy" maxLength={10} required disabled={busy}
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
          className="min-h-11 w-full min-w-0 rounded-lg bg-transparent px-2.5 text-sm tabular-nums text-fg outline-none disabled:opacity-50" />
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
      <input type="time" aria-label="Giờ đăng" required value={timePart} disabled={busy}
        onChange={(event) => { setTimePart(event.target.value); setError(null); }}
        className="min-h-11 w-36 shrink-0 rounded-lg border border-line bg-surface px-2.5 text-sm tabular-nums text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50" />
      <button type="submit" disabled={busy || !value || value === savedValue}
        className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-bold text-canvas hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45">
        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}{busy ? "Đang lưu…" : "Lưu lịch"}
      </button>
    </div>
        <AnimatePresence>
          {pickerOpen && (
            <m.div
              initial={{ opacity: 0, y: 6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ duration: 0.16, ease: easeOutExpo }}
              role="group" aria-label="Lịch chọn ngày đăng"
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
                      aria-label={"Chọn ngày "+formatCycleDate(day.key)}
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
  </form>;
}

export function ContentQueueClient({
  canEdit = false,
  mode = "connected",
  initialFilter,
  studioEnabled=false,
}: {
  canEdit?: boolean;
  isAdmin?: boolean;
  mode?: "connected" | "demo" | "all";
  initialFilter?: string;
  studioEnabled?: boolean;
}) {
  const isDemo = mode === "demo";
  const tabs = isDemo ? demoTabs : connectedTabs;
  const toast = useToast();
  const [items, setItems] = useState<ContentRow[]>([]);
  const requestVersion = useRef(0);
  const [reviewBrands, setReviewBrands] = useState<Array<{ id: string; slug: string | null; businessName: string; editable?: boolean }>>([]);
  useEffect(() => {
    if (mode !== "all") return;
    const controller = new AbortController();
    void fetch("/api/review/brand-kit", { signal: controller.signal, cache: "no-store" }).then((res) => res.json()).then((data) => {
      if (data.ok && Array.isArray(data.customers)) setReviewBrands(data.customers);
    }).catch(() => { /* Content-derived brands remain available if the supplementary list fails. */ });
    return () => controller.abort();
  }, [mode]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>(
    initialFilter && tabs.some((t) => t.value === initialFilter) ? initialFilter : "all",
  );
  const [brandFilter, setBrandFilter] = useState<string>("");
  const [brandMenuOpen, setBrandMenuOpen] = useState(false);
  const [brandSearch, setBrandSearch] = useState("");
  const brandDropdownRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState<string>("");
  const [syncInfo, setSyncInfo] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [jumpTargetId, setJumpTargetId] = useState<string | null>(null);
  const preserveVisibleCount = useRef(false);
  const [scheduling, setScheduling] = useState(false);
  const [scheduleFailure, setScheduleFailure] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);

  useEffect(() => {
    if (!brandMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!brandDropdownRef.current?.contains(e.target as Node)) {
        setBrandMenuOpen(false);
        setBrandSearch("");
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setBrandMenuOpen(false);
        setBrandSearch("");
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [brandMenuOpen]);

  const loadContent = useCallback(async (quiet = false) => {
    const version = ++requestVersion.current;
    if (!quiet) setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/admin/content", { cache: "no-store" });
      const json = (await res.json()) as {
        ok?: boolean;
        message?: string;
        items?: ContentRow[];
        syncResult?: { enabled: boolean; customersSynced: number; contentSynced: number; error?: string };
      };
      if (version !== requestVersion.current) return false;
      if (res.ok && json.ok && json.items) {
        setItems(json.items);
        if (json.syncResult?.error) setSyncInfo(`Lỗi đồng bộ: ${json.syncResult.error}`);
        else if (json.syncResult?.enabled)
          setSyncInfo(`Đồng bộ trực tiếp từ Javis: ${json.syncResult.contentSynced} bài.`);
        return true;
      }
      setLoadError(json.message ?? "Không thể tải danh sách bài. Bấm Làm mới để thử lại.");
      return false;
    } catch {
      if (version === requestVersion.current) setLoadError("Lỗi kết nối máy chủ. Bấm Làm mới để thử lại.");
      return false;
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, []);
  const refreshContent = useCallback(async () => { await loadContent(true); }, [loadContent]);

  useEffect(() => {
    void loadContent();
  }, [loadContent]);

  const scopedItems = useMemo(
    () => items.filter((item) => mode === "all" || (isDemo ? item.fanpageConnected === false : item.fanpageConnected !== false)),
    [items, isDemo, mode],
  );

  const brands = useMemo(() => {
    const map = new Map<string, { key: string; name: string; logoUrl: string | null; total: number; pending: number; editable: boolean }>();
    for (const item of scopedItems) {
      const key = item.customerSlug || item.customerName;
      const existing = map.get(key);
      if (existing) {
        existing.total += 1;
        if (item.status === "pending_review") existing.pending += 1;
        existing.editable ||= item.editable;
      } else {
        map.set(key, {
          key,
          name: item.customerName,
          logoUrl: brandAvatar(item.customerName, item.logoUrl),
          total: 1,
          pending: item.status === "pending_review" ? 1 : 0,
          editable: item.editable,
        });
      }
    }
    for (const brand of reviewBrands) {
      const key = brand.slug || brand.businessName;
      if (!map.has(key)) map.set(key, { key, name: brand.businessName, logoUrl: brandAvatar(brand.businessName), total: 0, pending: 0, editable: Boolean(brand.editable) });
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, "vi"));
  }, [scopedItems, reviewBrands]);

  const defaultBrandKey = brands[0]?.key ?? "";
  const effectiveBrandFilter = brands.some((b) => b.key === brandFilter) ? brandFilter : defaultBrandKey;

  useEffect(() => {
    if (defaultBrandKey && brandFilter !== effectiveBrandFilter) {
      setBrandFilter(defaultBrandKey);
    }
  }, [defaultBrandKey, brandFilter, effectiveBrandFilter]);

  const brandAndSearchFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedItems.filter((item) => {
      const key = item.customerSlug || item.customerName;
      if (effectiveBrandFilter && key !== effectiveBrandFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        item.customerName.toLowerCase().includes(q) ||
        item.caption.toLowerCase().includes(q)
      );
    });
  }, [scopedItems, effectiveBrandFilter, search]);
  const calendarItems = useMemo(() => brandAndSearchFiltered.map((item) => ({
    ...item,
    canSchedule: canEdit && !isDemo && item.editable && item.fanpageConnected !== false && item.status !== "published",
  })), [brandAndSearchFiltered, canEdit, isDemo]);

  const filtered = useMemo(
    () =>
      filter === "all"
        ? brandAndSearchFiltered
        : brandAndSearchFiltered.filter((i) => i.status === filter),
    [brandAndSearchFiltered, filter],
  );
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const visibleItems = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);

  useEffect(() => {
    if (!jumpTargetId) return;
    const target = document.getElementById(`review-post-${jumpTargetId}`);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    target.querySelector<HTMLInputElement>('input[id^="schedule-"]')?.focus({ preventScroll: true });
    setJumpTargetId(null);
  }, [jumpTargetId, filtered, visibleCount]);

  useEffect(() => {
    if (preserveVisibleCount.current) { preserveVisibleCount.current = false; return; }
    setVisibleCount(BATCH_SIZE);
  }, [filter, brandFilter, search]);

  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node || visibleCount >= filtered.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(filtered.length, prev + BATCH_SIZE));
        }
      },
      { rootMargin: "400px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visibleCount, filtered.length]);

  const countOf = (v: string) =>
    v === "all" ? brandAndSearchFiltered.length : brandAndSearchFiltered.filter((i) => i.status === v).length;

  const activeBrand = brands.find((b) => b.key === effectiveBrandFilter) ?? null;
  const selectedItem = brandAndSearchFiltered.find((item) => item.id === selectedId) ?? null;
  const activeCustomerId = reviewBrands.find((brand) => (brand.slug || brand.businessName) === effectiveBrandFilter)?.id
    ?? scopedItems.find((item) => (item.customerSlug || item.customerName) === effectiveBrandFilter)?.customerId;
  const brandSearchTerm = brandSearch.trim().toLocaleLowerCase("vi");
  const searchableBrands = brands.filter((brand) => brand.name.toLocaleLowerCase("vi").includes(brandSearchTerm));

  const hasActiveFilter = filter !== "all" || (defaultBrandKey !== "" && effectiveBrandFilter !== defaultBrandKey) || search.trim() !== "";

  function resetFilters() {
    setFilter("all");
    setBrandFilter(defaultBrandKey);
    setBrandSearch("");
    setSearch("");
  }

  async function decide(item: ContentRow, action: ReviewAction, feedback?: string) {
    if (item.fanpageConnected !== false && action === "retry_schedule") {
      const issue = scheduleError(item.scheduledAt);
      if (issue) return { ok: false, message: issue };
    }
    const res = await fetch(`/api/admin/content/${item.id}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, feedback }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    if (!res.ok || !data.ok) return { ok: false, message: data.message ?? "Thao tác thất bại." };
    if (action === "delete") setItems((current) => current.filter((row) => row.id !== item.id));
    setNotice(data.message ?? "Đã ghi nhận.");
    await loadContent(true);
    return { ok: true };
  }

  async function autoSchedule() {
    if (scheduling || !activeCustomerId || !activeBrand?.editable) return;
    setScheduling(true);
    setScheduleFailure(null);
    const tid = toast.loading("Đang xếp lịch tự động…");
    try {
      const response = await fetch("/api/admin/content/schedule-all", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customerId: activeCustomerId }),
      });
      const result = await response.json().catch(() => ({})) as { ok?: boolean; message?: string };
      if (!response.ok || !result.ok) {
        const msg = result.message ?? "Không xếp được lịch. Hãy làm mới và thử lại.";
        setScheduleFailure(msg);
        toast.update(tid, { type: "error", title: "Không xếp được lịch", description: msg });
        return;
      }
      const okMsg = result.message ?? "Đã xếp lịch cho Brand.";
      setNotice(okMsg);
      await loadContent(true);
      toast.update(tid, { type: "success", title: okMsg });
    } catch {
      const msg = "Chưa xác nhận được kết quả xếp lịch. Làm mới để kiểm tra trước khi thử lại.";
      setScheduleFailure(msg);
      toast.update(tid, { type: "error", title: "Lỗi xếp lịch tự động", description: msg });
    }
    finally { setScheduling(false); }
  }

  async function scheduleFromCalendar(itemId: string, dateKey: string): Promise<ActionResult> {
    const item = brandAndSearchFiltered.find((row) => row.id === itemId);
    const scheduledAt = calendarScheduleForDate(dateKey, item?.scheduledAt);
    if (!item || !canEdit || isDemo || !item.editable || item.fanpageConnected === false || item.status === "published")
      return { ok: false, message: "Chỉ xếp lịch được bài chưa đăng và được cấp quyền thao tác." };
    if (!scheduledAt) return { ok: false, message: "Ngày đăng không hợp lệ. Hãy chọn lại ngày." };
    const tid = toast.loading("Đang lưu lịch đăng…");
    try {
      const response = await fetch(`/api/admin/content/${item.id}/schedule`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scheduledAt }),
      });
      const result = await response.json().catch(() => ({})) as { ok?: boolean; message?: string };
      if (!response.ok || !result.ok) {
        const message = result.message ?? "Không lưu được lịch. Hãy tải lại bài và thử lại.";
        toast.update(tid, { type: "error", title: "Không lưu được lịch", description: message });
        return { ok: false, message };
      }
      const message = result.message ?? "Đã cập nhật lịch đăng.";
      setNotice(message);
      await loadContent(true);
      toast.update(tid, { type: "success", title: message });
      return { ok: true, message };
    } catch {
      const message = "Chưa xác nhận được lịch mới. Làm mới để kiểm tra trước khi thử lại.";
      toast.update(tid, { type: "error", title: "Lỗi kết nối", description: message });
      return { ok: false, message };
    }
  }

  async function saveContent(item: ContentRow, edit: PostContentEdit): Promise<ActionResult> {
    const res = await fetch(`/api/admin/content/${item.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(edit),
    });
    const result = await res.json().catch(() => ({})) as { ok?: boolean; message?: string };
    if (!res.ok || !result.ok) return { ok: false, message: result.message ?? "Không cập nhật được bài viết." };
    setItems((rows) => rows.map((row) => row.id === item.id ? { ...row, title: edit.title.trim(), caption: edit.caption.trim() } : row));
    setNotice(result.message ?? "Đã cập nhật bài viết.");
    await loadContent(true);
    return { ok: true };
  }

  function renderReview(item: ContentRow, inline: boolean) {
    const editable = canEdit && item.editable;
    const overdue = isPostOverdue(item, now);
    const invalidSchedule = item.fanpageConnected !== false && ["approved", "scheduled"].includes(item.status)
      ? scheduleError(item.scheduledAt, [], now) ?? undefined : undefined;
    return <PostReviewModal
      inline={inline}
      title={item.title} code={item.code}
      statusLabel={overdue ? "Quá hạn · cần đặt lại" : item.status === "pending_review" && item.customerApproved ? "Chờ duyệt (Khách đã duyệt)" : statusLabel[item.status] || item.rawStatus || item.status}
      pageName={item.customerName} logoUrl={brandAvatar(item.customerName, item.logoUrl)}
      timeLabel={formatPostTime(item.publishedAt || item.scheduledAt)} caption={item.caption} mediaUrls={item.mediaUrls}
      actions={editable ? item.actions.filter((action) => !(invalidSchedule && action === "retry_schedule")) : []}
      approveLabel="Duyệt bài" scheduleDisabledReason={invalidSchedule}
      approveHint={isDemo
        ? "Duyệt bài demo để khách xem mẫu. Chưa hẹn đăng Facebook khi chưa gắn Fanpage."
        : "Duyệt bài trước, sau đó đặt thời điểm đăng để chuyển bài sang hàng chờ xuất bản."}
      scheduleControl={item.fanpageConnected !== false && editable && item.status !== "published"
        ? <PostScheduleEditor key={`${item.id}-${item.scheduledAt}`} item={item} onSaved={async (message) => { setNotice(message); await loadContent(true); }} /> : undefined}
      readOnlyNote={editable ? undefined : "Chế độ chỉ xem (Brand này chưa được cấp quyền thao tác)."}
      onAction={(action, feedback) => decide(item, action, feedback)}
      onSave={editable && ["pending_review", "pending_client"].includes(item.status) ? (edit) => saveContent(item, edit) : undefined}
      editStatus={item.rawStatus} onReload={() => loadContent(true)} onClose={inline ? undefined : () => setSelectedId(null)}
      notes={<>
        {item.status === "pending_review" && item.customerApproved && <div role="status" className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
          Khách hàng đã duyệt trước bài này. Khi Admin duyệt, bài sẽ chuyển thẳng sang Đã duyệt / Chờ đăng (nếu đã có lịch hợp lệ).
        </div>}
        {overdue && <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
          Lịch đăng đã qua. Vẫn có thể duyệt bài, nhưng cần sửa lại lịch tương lai trước khi xếp lịch chờ đăng.
        </div>}
        {!inline && editable && item.status !== "published" && <button type="button" onClick={() => {
          const index = brandAndSearchFiltered.findIndex((entry) => entry.id === item.id);
          preserveVisibleCount.current = filter !== "all";
          setSelectedId(null); setFilter("all"); setVisibleCount(Math.max(BATCH_SIZE, index + 1)); setJumpTargetId(item.id);
        }} className="min-h-11 rounded-xl border border-line px-3 text-xs font-semibold text-accent hover:border-line-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">Đi tới bài để đổi lịch</button>}
        {item.feedback && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300">
          <span className="font-semibold">Yêu cầu sửa gần nhất{item.editRequestedByRole === "customer" ? " (từ khách)" : ""}:</span> {item.feedback}
        </div>}
        {item.scheduleError && <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"><span className="font-semibold">Lỗi hẹn đăng:</span> {item.scheduleError}</div>}
        {item.feedbackHistory && <details className="rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-xs text-fg-2">
          <summary className="cursor-pointer font-semibold text-fg">Lịch sử góp ý</summary><p className="mt-2 whitespace-pre-line">{item.feedbackHistory}</p>
        </details>}
      </>}
    />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.18em] text-accent">
            {isDemo ? "Bài mẫu khách mới" : "Đồng bộ Javis OS"}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-fg">
            {mode === "all" ? "Duyệt bài" : isDemo ? "Bài Demo (Chưa gắn Fanpage)" : "Sổ Duyệt Bài"}
          </h1>
          <p className="mt-1 text-xs text-fg-2">
            {isDemo
              ? "Bài viết mẫu cho khách chưa kết nối Fanpage. Admin xem, yêu cầu sửa hoặc duyệt cho khách xem demo trên Portal; sau khi gắn Fanpage ở tab Kết nối, bài sẽ chuyển sang Sổ Duyệt Bài."
              : mode === "all" ? "Mỗi Fanpage cách tối thiểu 4 giờ/bài, tính từ giờ đăng thực tế. Lịch quá hạn phải sắp lại trước khi duyệt." : "Chỉ hiển thị bài viết của khách hàng đã kết nối Fanpage Meta."}
          </p>
          {syncInfo && mode !== "all" && <p className="mt-1 text-xs text-emerald-300">{syncInfo}</p>}
        </div>
      </div>

      <FloatingReviewMenu>
        <BrandKitButton customerId={activeCustomerId} customerSlug={effectiveBrandFilter || null} />
        {canEdit && activeBrand?.editable && activeCustomerId && <CreateContentButton customerId={activeCustomerId} brandName={activeBrand.name} onChanged={refreshContent} studioEnabled={studioEnabled} />}
        <AdminContentRequests customerId={activeCustomerId} brandName={activeBrand?.name} canCreate={Boolean(canEdit && activeBrand?.editable && activeCustomerId)} />
        {canEdit && !isDemo && <button type="button" disabled={scheduling || loading || !activeBrand?.editable || !activeCustomerId}
          onClick={() => void autoSchedule()} title={activeBrand ? "Xếp bài chưa có lịch hoặc quá hạn, giữ các lịch tương lai" : "Chọn một Brand để xếp lịch"}
          className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3.5 text-xs font-bold text-canvas hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45">
          {scheduling ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Wand2 size={14} aria-hidden="true" />}{scheduling ? "Đang sắp…" : "Sắp lịch"}
        </button>}
        <button
          type="button"
          onClick={() => void loadContent()}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-xs font-medium text-fg hover:border-line-strong"
        >
          <RefreshCw size={14} />
          <span>{mode === "all" ? "Làm mới" : "Quét lại từ Javis"}</span>
        </button>
      </FloatingReviewMenu>

      {(loadError || scheduleFailure) && <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{loadError || scheduleFailure}</div>}

      {notice && (
        <div role="status" className="flex items-start justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs text-emerald-300 hover:underline">
            Ẩn
          </button>
        </div>
      )}

      <div className="space-y-3 rounded-2xl border border-line bg-surface/60 p-3.5 sm:p-4">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tiêu đề, mã bài, nội dung..."
              className="h-9 w-full rounded-xl border border-line bg-canvas pl-9 pr-3 text-sm text-fg placeholder:text-fg-3 focus:border-accent focus:outline-none"
            />
          </div>

          <div className="flex min-w-0 items-center gap-2">
            <div ref={brandDropdownRef} className="relative min-w-0 flex-1 sm:flex-none">
              <button
                type="button"
                aria-expanded={brandMenuOpen}
                onClick={() => {
                  if (brandMenuOpen) setBrandSearch("");
                  setBrandMenuOpen((prev) => !prev);
                }}
                className={cn(
                  "inline-flex h-9 w-full max-w-full items-center justify-between gap-2 overflow-hidden rounded-xl border bg-canvas px-3 text-xs font-medium transition-colors sm:min-w-52 sm:max-w-72",
                  brandMenuOpen
                    ? "border-line-accent text-fg"
                    : "border-line text-fg-2 hover:border-line-strong hover:text-fg",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {activeBrand ? (
                    activeBrand.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={toMediaVariant(activeBrand.logoUrl, "thumb")} alt="" loading="lazy" decoding="async" className="size-4 shrink-0 rounded-full bg-white object-cover" />
                    ) : (
                      <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-elevated text-[10px] font-bold text-accent">
                        {activeBrand.name.charAt(0).toUpperCase()}
                      </span>
                    )
                  ) : null}
                  <span className="truncate">
                    {activeBrand ? activeBrand.name : loading ? "Đang tải Brand..." : "Chưa có Brand"}
                  </span>
                </span>
                <ChevronDown
                  size={14}
                  className={cn("shrink-0 text-fg-3 transition-transform duration-200", brandMenuOpen && "rotate-180")}
                />
              </button>

              <AnimatePresence>
                {brandMenuOpen && (
                  <m.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: easeOutExpo }}
                    className="absolute right-0 z-30 mt-1.5 w-[min(20rem,calc(100vw-2.5rem))] rounded-xl border border-line-strong bg-surface p-1.5 shadow-2xl"
                  >
                    <div className="sticky top-0 z-10 bg-surface pb-1.5">
                      <div className="relative">
                        <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-3" />
                        <input
                          type="search"
                          autoFocus
                          aria-label="Tìm Brand"
                          value={brandSearch}
                          onChange={(event) => setBrandSearch(event.target.value)}
                          placeholder="Tìm Brand..."
                          className="h-9 w-full rounded-lg border border-line bg-canvas pl-8 pr-2.5 text-xs text-fg placeholder:text-fg-3 focus:border-accent focus:outline-none"
                        />
                      </div>
                    </div>
                    <div className="max-h-[min(16rem,calc(100dvh-12rem))] overflow-y-auto">
                    {searchableBrands.map((b) => (
                      <button
                        key={b.key}
                        type="button"
                        onClick={() => {
                          setBrandFilter(b.key);
                          setBrandMenuOpen(false);
                          setBrandSearch("");
                        }}
                        className={cn(
                          "mt-0.5 flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors",
                          effectiveBrandFilter === b.key
                            ? "bg-accent-muted text-accent"
                            : "text-fg-2 hover:bg-elevated hover:text-fg",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {b.logoUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={toMediaVariant(b.logoUrl, "thumb")} alt="" loading="lazy" decoding="async" className="size-4 shrink-0 rounded-full bg-white object-cover" />
                          ) : (
                            <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-elevated text-[10px] font-bold text-accent">
                              {b.name.charAt(0).toUpperCase()}
                            </span>
                          )}
                          <span className="truncate">{b.name}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className="font-mono text-[11px] opacity-75">{b.total}</span>
                          {b.pending > 0 && (
                            <span className="rounded-full bg-accent px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-canvas">
                              {b.pending}
                            </span>
                          )}
                        </span>
                      </button>
                    ))}
                    {searchableBrands.length === 0 && <p className="px-2.5 py-3 text-xs text-fg-3">Không tìm thấy Brand.</p>}
                    </div>
                  </m.div>
                )}
              </AnimatePresence>
            </div>

            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-line bg-canvas px-2.5 text-xs text-fg-2 transition-colors hover:border-line-strong hover:text-fg"
              >
                <X size={13} />
                <span>Đặt lại</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-nowrap gap-1.5 overflow-x-auto border-t border-line pt-3 pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
          {tabs.map((tab) => {
            const active = filter === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                onClick={() => setFilter(tab.value)}
                className={cn(
                  "relative shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
                  active ? "text-canvas" : "border border-line bg-canvas/80 text-fg-2 hover:text-fg",
                )}
              >
                {active && (
                  <m.span
                    layoutId="admin-content-status-pill"
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-accent"
                  />
                )}
                <span className="relative z-10">
                  {tab.label} <span className="opacity-75">({countOf(tab.value)})</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <ContentCalendar items={calendarItems} onSelect={setSelectedId} onSchedule={scheduleFromCalendar} loading={loading} />
      {canEdit && !isDemo && !loading && !activeBrand && <p className="text-xs text-fg-2">Chọn một Brand trong bộ lọc để dùng Xếp lịch tự động. Bạn có thể lưu lịch riêng tại từng bài bên dưới.</p>}

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl border border-line bg-surface" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface/60 p-8 text-center text-sm text-fg-3">
          <p>Chưa có bài viết nào phù hợp bộ lọc hiện tại.</p>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="mt-3 inline-flex h-9 items-center rounded-xl border border-line bg-canvas px-4 text-xs font-medium text-accent hover:border-line-accent"
            >
              Xóa bộ lọc để xem tất cả
            </button>
          )}
        </div>
      ) : (
        <>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          {visibleItems.map((item) => (
            <div key={item.id} id={`review-post-${item.id}`} className="scroll-mt-6">
              {renderReview(item, true)}
            </div>
          ))}
        </div>
        {visibleCount < filtered.length && (
          <div ref={loadMoreRef} className="flex justify-center py-4">
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => Math.min(filtered.length, prev + BATCH_SIZE))}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-surface px-5 text-xs font-semibold text-fg hover:border-line-strong"
            >
              Xem thêm ({filtered.length - visibleItems.length} bài còn lại)
            </button>
          </div>
        )}
        </>
      )}
      {selectedItem && <div key={selectedItem.id}>{renderReview(selectedItem, false)}</div>}
    </div>
  );
}
