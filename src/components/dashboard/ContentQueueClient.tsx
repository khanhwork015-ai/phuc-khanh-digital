"use client";

import { CalendarClock, ChevronDown, RefreshCw, Search, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatPostTime } from "@/components/content/FacebookPostPreview";
import { PostReviewModal, type ReviewAction } from "@/components/content/PostReviewModal";
import { easeOutExpo } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { scheduleError } from "@/lib/publish-policy";
import { toMediaVariant } from "@/lib/media-url";
import { brandAvatar } from "@/lib/brand-avatar";
import { CyclePlanPanel } from "@/components/review/CyclePlanPanel";
import { BrandKitButton } from "@/components/review/BrandKitButton";

type ContentRow = {
  id: string;
  code: string;
  title: string;
  caption: string;
  mediaUrls: string[];
  status: string;
  rawStatus: string;
  scheduledAt: string | null;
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
  pending_review: "Chờ duyệt (Nội bộ)",
  pending_client: "Chờ khách duyệt",
  approved: "Đã duyệt",
  changes_requested: "Đang sửa lại",
  scheduled: "Chờ đăng",
  published: "Đã đăng",
};

const connectedTabs = [
  { value: "all", label: "Tất cả" },
  { value: "pending_review", label: "Chờ duyệt (Nội bộ)" },
  { value: "pending_client", label: "Chờ khách duyệt" },
  { value: "changes_requested", label: "Đang sửa lại" },
  { value: "approved", label: "Đã duyệt" },
  { value: "scheduled", label: "Chờ đăng" },
  { value: "published", label: "Đã đăng" },
];

const demoTabs = [
  { value: "all", label: "Tất cả" },
  { value: "pending_review", label: "Chờ duyệt (Nội bộ)" },
  { value: "pending_client", label: "Chờ khách duyệt" },
  { value: "changes_requested", label: "Đang sửa lại" },
  { value: "approved", label: "Đã duyệt" },
];

export function ContentQueueClient({
  canEdit = false,
  isAdmin = false,
  mode = "connected",
  initialFilter,
}: {
  canEdit?: boolean;
  isAdmin?: boolean;
  mode?: "connected" | "demo" | "all";
  initialFilter?: string;
}) {
  const isDemo = mode === "demo";
  const tabs = isDemo ? demoTabs : connectedTabs;
  const [items, setItems] = useState<ContentRow[]>([]);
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
  const [filter, setFilter] = useState<string>(
    initialFilter && tabs.some((t) => t.value === initialFilter) ? initialFilter : "all",
  );
  const [brandFilter, setBrandFilter] = useState<string>("all");
  const [brandMenuOpen, setBrandMenuOpen] = useState(false);
  const [brandSearch, setBrandSearch] = useState("");
  const brandDropdownRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState<string>("");
  const [syncInfo, setSyncInfo] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [scheduleDrafts, setScheduleDrafts] = useState<Record<string, string>>({});
  const [schedulingId, setSchedulingId] = useState<string | null>(null);
  const [cycleRevision, setCycleRevision] = useState(0);
  const [jumpTargetId, setJumpTargetId] = useState<string | null>(null);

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
    if (!quiet) setLoading(true);
    try {
      const res = await fetch("/api/admin/content", { cache: "no-store" });
      const json = (await res.json()) as {
        ok?: boolean;
        items?: ContentRow[];
        syncResult?: { enabled: boolean; customersSynced: number; contentSynced: number; error?: string };
      };
      if (res.ok && json.ok && json.items) {
        setItems(json.items);
        if (json.syncResult?.error) setSyncInfo(`Lỗi đồng bộ: ${json.syncResult.error}`);
        else if (json.syncResult?.enabled)
          setSyncInfo(`Đồng bộ trực tiếp từ Javis: ${json.syncResult.contentSynced} bài.`);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadContent();
  }, [loadContent]);

  const refreshContent = useCallback(async (changedIds?: string[]) => {
    if (changedIds) {
      const ids = new Set(changedIds);
      setScheduleDrafts((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !ids.has(id))));
    }
    await loadContent(true);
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

  const brandAndSearchFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedItems.filter((item) => {
      const key = item.customerSlug || item.customerName;
      if (brandFilter !== "all" && key !== brandFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        item.customerName.toLowerCase().includes(q) ||
        item.caption.toLowerCase().includes(q)
      );
    });
  }, [scopedItems, brandFilter, search]);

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

  const jumpToReview = useCallback((id: string) => {
    setJumpTargetId(id);
    const idx = filtered.findIndex((item) => item.id === id);
    if (idx >= 0) {
      setVisibleCount((prev) => Math.max(prev, idx + BATCH_SIZE));
    } else {
      setFilter("all");
      setSearch("");
      const allIdx = brandAndSearchFiltered.findIndex((item) => item.id === id);
      if (allIdx >= 0) setVisibleCount((prev) => Math.max(prev, allIdx + BATCH_SIZE));
    }
  }, [filtered, brandAndSearchFiltered]);

  useEffect(() => {
    if (!jumpTargetId) return;
    const target = document.getElementById(`review-post-${jumpTargetId}`);
    if (!target) return;
    const frame = window.requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      setJumpTargetId(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [filtered, jumpTargetId]);

  const countOf = (v: string) =>
    v === "all" ? brandAndSearchFiltered.length : brandAndSearchFiltered.filter((i) => i.status === v).length;

  const activeBrand = brands.find((b) => b.key === brandFilter) ?? null;
  const brandSearchTerm = brandSearch.trim().toLocaleLowerCase("vi");
  const searchableBrands = brands.filter((brand) => brand.name.toLocaleLowerCase("vi").includes(brandSearchTerm));

  const hasActiveFilter = filter !== "all" || brandFilter !== "all" || search.trim() !== "";

  function resetFilters() {
    setFilter("all");
    setBrandFilter("all");
    setBrandSearch("");
    setSearch("");
  }

  async function decide(item: ContentRow, action: ReviewAction, feedback?: string) {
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

  async function saveSchedule(item: ContentRow, payload: { scheduledAt: string }) {
    if (schedulingId) return;
    setSchedulingId(item.id);
    try {
      const res = await fetch(`/api/admin/content/${item.id}/schedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; items?: Array<{ id: string }> };
      if (!res.ok || !data.ok) {
        setNotice(data.message ?? "Không thể cập nhật lịch đăng.");
        return;
      }
      setNotice(data.message ?? "Đã cập nhật lịch đăng.");
      const changedIds = new Set(data.items?.map((entry) => entry.id) ?? [item.id]);
      setScheduleDrafts((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !changedIds.has(id))));
      await loadContent(true);
      setCycleRevision((value) => value + 1);
    } catch {
      setNotice("Chưa xác nhận được lịch mới. Tải lại danh sách trước khi thử lại.");
    } finally {
      setSchedulingId(null);
    }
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
        <div className="fixed right-3 bottom-5 z-30 flex flex-col items-stretch gap-2 rounded-2xl border border-line bg-surface/95 p-2 shadow-xl backdrop-blur-md sm:right-4 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2">
        <BrandKitButton customerId={reviewBrands.find((brand) => (brand.slug || brand.businessName) === brandFilter)?.id} customerSlug={brandFilter === "all" ? null : brandFilter} />
        <button
          type="button"
          onClick={() => void loadContent()}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-xs font-medium text-fg hover:border-line-strong"
        >
          <RefreshCw size={14} />
          <span>{mode === "all" ? "Làm mới" : "Quét lại từ Javis"}</span>
        </button>
        </div>
      </div>

      {canEdit && !isDemo && activeBrand?.editable && <CyclePlanPanel
        key={brandFilter}
        revision={cycleRevision}
        customerId={brandFilter === "all" ? undefined : reviewBrands.find((brand) => (brand.slug || brand.businessName) === brandFilter)?.id ?? scopedItems.find((item) => (item.customerSlug || item.customerName) === brandFilter)?.customerId}
        brandName={activeBrand?.name}
        onJumpToPost={jumpToReview}
        onChanged={refreshContent} /> }

      {notice && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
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

          <div className="flex items-center gap-2">
            <div ref={brandDropdownRef} className="relative flex-1 sm:flex-none">
              <button
                type="button"
                aria-expanded={brandMenuOpen}
                onClick={() => {
                  if (brandMenuOpen) setBrandSearch("");
                  setBrandMenuOpen((prev) => !prev);
                }}
                className={cn(
                  "inline-flex h-9 w-full items-center justify-between gap-2.5 rounded-xl border bg-canvas px-3 text-xs font-medium transition-colors sm:min-w-52",
                  brandMenuOpen || brandFilter !== "all"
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
                    {activeBrand ? activeBrand.name : `Tất cả khách (${scopedItems.length})`}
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
                    <button
                      type="button"
                      onClick={() => {
                        setBrandFilter("all");
                        setBrandMenuOpen(false);
                        setBrandSearch("");
                      }}
                      className={cn(
                        "flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors",
                        brandFilter === "all"
                          ? "bg-accent-muted text-accent"
                          : "text-fg-2 hover:bg-elevated hover:text-fg",
                      )}
                    >
                      <span>Tất cả khách</span>
                      <span className="font-mono text-[11px] opacity-75">{scopedItems.length}</span>
                    </button>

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
                          brandFilter === b.key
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

        <div className="flex flex-wrap gap-1.5 border-t border-line pt-3">
          {tabs.map((tab) => {
            const active = filter === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                onClick={() => setFilter(tab.value)}
                className={cn(
                  "relative rounded-xl px-3 py-1.5 text-xs font-medium transition-colors",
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
              <PostReviewModal
              inline
              title={item.title}
              code={item.code}
              statusLabel={item.rawStatus || statusLabel[item.status] || item.status}
              pageName={item.customerName}
              logoUrl={brandAvatar(item.customerName, item.logoUrl)}
              timeLabel={formatPostTime(item.scheduledAt)}
              caption={item.caption}
              mediaUrls={item.mediaUrls}
              actions={canEdit && item.editable ? item.actions : []}
              approveLabel="Gửi khách duyệt"
              approveDisabledReason={
                item.fanpageConnected !== false && canEdit && item.editable && item.actions.includes("approve") && scheduleError(item.scheduledAt)
                  ? scheduleError(item.scheduledAt) ?? undefined
                  : undefined
              }
              approveHint={
                isDemo
                  ? "Admin duyệt bài demo này. Nếu khách đã có tài khoản Portal, bài chuyển sang Chờ khách duyệt để khách xem mẫu (chưa hẹn đăng Facebook vì chưa gắn Fanpage)."
                  : "Admin duyệt bài này. Nếu fanpage có tài khoản khách, bài chuyển sang Chờ khách duyệt; nếu không, Javis hẹn lịch đăng ngay."
              }
              scheduleControl={
                item.fanpageConnected !== false && canEdit && item.editable && ["pending_review", "pending_client", "changes_requested", "approved"].includes(item.status) ? (
                  <div className="rounded-xl border border-line bg-canvas/80 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg">
                        <CalendarClock size={14} className="text-accent" />
                        Lịch đăng · tối thiểu 4 giờ/bài
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input
                        type="datetime-local"
                        value={
                          scheduleDrafts[item.id] ??
                          (item.scheduledAt
                            ? (() => {
                                const d = new Date(item.scheduledAt);
                                if (Number.isNaN(d.getTime())) return "";
                                return new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 16);
                              })()
                            : "")
                        }
                        onChange={(e) =>
                          setScheduleDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        className="h-8 flex-1 rounded-lg border border-line bg-surface px-2.5 text-xs text-fg focus:border-accent focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={schedulingId === item.id || !(scheduleDrafts[item.id] || item.scheduledAt)}
                        onClick={() => {
                          const val = scheduleDrafts[item.id];
                          if (val) void saveSchedule(item, { scheduledAt: val });
                        }}
                        className="inline-flex h-8 items-center rounded-lg border border-line bg-surface px-3 text-[11px] font-semibold text-fg hover:border-line-strong disabled:opacity-45"
                      >
                        Lưu lịch
                      </button>
                    </div>
                  </div>
                ) : item.fanpageConnected !== false && isAdmin && item.editable && item.status === "scheduled" ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                    <span className="text-xs text-amber-200">
                      Bài đang Chờ đăng. Admin có thể cho đăng liền (bỏ qua giãn cách 4 giờ).
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!window.confirm(`Xác nhận đăng ngay bài "${item.title}" lên Fanpage (bỏ qua giãn cách 4 giờ)?`)) return;
                        void decide(item, "publish_now");
                      }}
                      className="inline-flex h-8 items-center rounded-lg bg-amber-500 px-3 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      Đăng ngay
                    </button>
                  </div>
                ) : undefined
              }
              readOnlyNote={canEdit && item.editable ? undefined : "Chế độ chỉ xem (Brand này chưa được cấp quyền thao tác)."}
              onAction={(action, feedback) => decide(item, action, feedback)}
              onSave={canEdit && item.editable && ["pending_review", "pending_client"].includes(item.status) ? async (edit) => {
                const res = await fetch(`/api/admin/content/${item.id}`, {
                  method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(edit),
                });
                const data = await res.json().catch(() => ({})) as { ok?: boolean; message?: string };
                if (!res.ok || !data.ok) return { ok: false, message: data.message ?? "Không cập nhật được bài viết." };
                setItems((rows) => rows.map((row) => row.id === item.id ? { ...row, title: edit.title.trim(), caption: edit.caption.trim() } : row));
                setNotice(data.message ?? "Đã cập nhật bài viết.");
                await loadContent(true);
                return { ok: true };
              } : undefined}
              notes={
                <>
                  {item.feedback && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300">
                      <span className="font-semibold">
                        Yêu cầu sửa gần nhất{item.editRequestedByRole === "customer" ? " (từ khách)" : ""}:
                      </span>{" "}
                      {item.feedback}
                    </div>
                  )}
                  {item.scheduleError && (
                    <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
                      <span className="font-semibold">Lỗi hẹn đăng:</span> {item.scheduleError}
                    </div>
                  )}
                  {item.feedbackHistory && (
                    <details className="rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-xs text-fg-2">
                      <summary className="cursor-pointer font-semibold text-fg">Lịch sử góp ý</summary>
                      <p className="mt-2 whitespace-pre-line">{item.feedbackHistory}</p>
                    </details>
                  )}
                </>
              }
              />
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
    </div>
  );
}
