"use client";

import { ExternalLink, LogOut, RefreshCw } from "lucide-react";
import { m } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatPostTime } from "@/components/content/FacebookPostPreview";
import { PostReviewModal, type ActionResult, type ReviewAction } from "@/components/content/PostReviewModal";
import { useToast } from "@/components/ui/ToastProvider";
import { brandAvatar } from "@/lib/brand-avatar";
import { BrandKitButton } from "@/components/review/BrandKitButton";
import { CustomerContentRequests } from "@/components/review/CustomerContentRequests";
import { ContentCalendar } from "@/components/review/ContentCalendar";
import { FloatingReviewMenu } from "@/components/review/FloatingReviewMenu";
import { PostScheduleEditor } from "@/components/review/PostScheduleEditor";
import { calendarScheduleForDate, isPostOverdue, type CalendarPost } from "@/lib/content-calendar";
import { Logo } from "@/components/ui/Logo";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { SelectDropdown } from "@/components/ui/SelectDropdown";

import { easeOutExpo } from "@/lib/theme";
import { cn } from "@/lib/utils";
import type { PostContentEdit } from "@/lib/approval-bridge";

type PortalOverview = {
  customers: Array<{ id: string; code: string; businessName: string }>;
  selectedCustomerId: string;
  customer: {
    code: string;
    businessName: string;
    fullName: string;
    plan: string;
    contractStatus: string;
    fanpageUrl: string | null;
  };
  brandAssets: Array<{
    id: string;
    title: string;
    assetType: string;
    fileUrl: string | null;
    metadata?: {
      content?: string | null;
      relativePath?: string;
      colors?: string[];
      hotline?: string | null;
      address?: string | null;
      pronouns?: string | null;
      tone?: string | null;
      style?: string | null;
      avoidWords?: string[];
      pricingLines?: Array<{ name: string; price: string }>;
    } | null;
    updatedAt: string;
  }>;
  contentItems: Array<{
    id: string;
    title: string;
    caption: string;
    mediaUrls: string[];
    status: string;
    rawStatus: string;
    customerApproved?: boolean;
    clientFeedback: string | null;
    customerReturned?: boolean;
    scheduledAt: string | null;
    publishedAt: string | null;
    publishedUrl: string | null;
    fanpageName: string;
    logoUrl: string | null;
    actions: ReviewAction[];
  }>;
  internalReadyCount?: number;
  calendarItems?: CalendarPost[];
  fanpageConnected?: boolean;
};

const contentStatusLabel: Record<string, string> = {
  pending_review: "Chờ nội bộ duyệt",
  pending_client: "Chờ bạn duyệt",
  approved: "Đã duyệt · Cần đặt giờ",
  changes_requested: "Đang chỉnh sửa theo góp ý",
  scheduled: "Đã lên lịch đăng",
  published: "Đã đăng",
};

export function PortalClient({ username, embedded = false }: { username: string; embedded?: boolean }) {
  const router = useRouter();
  const [data, setData] = useState<PortalOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [contentFilter, setContentFilter] = useState<"pending" | "approved" | "published" | "all">("all");
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [calendarSelection, setCalendarSelection] = useState<{ id: string; customerId: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const requestVersion = useRef(0);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadOverview = useCallback(async (quiet = false) => {
    const version = ++requestVersion.current;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const query = selectedCustomerId ? `?customerId=${encodeURIComponent(selectedCustomerId)}` : "";
      const res = await fetch(`/api/portal/overview${query}`, { cache: "no-store" });
      const json = (await res.json()) as PortalOverview & { ok?: boolean; message?: string };
      if (version !== requestVersion.current) return false;
      if (!res.ok || !json.ok) {
        setError(json.message ?? "Không thể tải dữ liệu cổng khách hàng.");
        return false;
      }
      setData(json);
      setCalendarSelection((current) => {
        if (!current || current.customerId !== json.selectedCustomerId) return null;
        const summary = json.calendarItems?.find((item) => item.id === current.id);
        const post = json.contentItems.find((item) => item.id === current.id);
        return post && (!summary || !summary.locked) ? current : null;
      });
      return true;
    } catch {
      if (version === requestVersion.current) setError("Lỗi kết nối máy chủ.");
      return false;
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [selectedCustomerId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const isCustomerPending = (i: PortalOverview["contentItems"][number]) =>
    i.status === "pending_client" || (i.status === "pending_review" && !i.customerApproved);

  const counts = useMemo(() => {
    const items = data?.contentItems ?? [];
    return {
      pending: items.filter(isCustomerPending).length,
      approved: items.filter((i) => i.status === "approved" || i.status === "scheduled" || (i.status === "pending_review" && i.customerApproved)).length,
      published: items.filter((i) => i.status === "published").length,
      all: items.length,
    };
  }, [data]);

  const pendingItems = useMemo(
    () => (data?.contentItems ?? []).filter(isCustomerPending),
    [data],
  );

  const filteredItems = useMemo(() => {
    const items = data?.contentItems ?? [];
    if (contentFilter === "pending") return items.filter(isCustomerPending);
    if (contentFilter === "approved") return items.filter((i) => i.status === "approved" || i.status === "scheduled" || (i.status === "pending_review" && i.customerApproved));
    if (contentFilter === "published") return items.filter((i) => i.status === "published");
    return pendingItems.length > 0 ? items.filter((i) => !isCustomerPending(i)) : items;
  }, [data, contentFilter, pendingItems.length]);

  const calendarItems: CalendarPost[] = data?.calendarItems ?? data?.contentItems ?? [];
  const calendarPost = calendarSelection?.customerId === data?.selectedCustomerId
    && !calendarItems.find((item) => item.id === calendarSelection?.id)?.locked
    ? data?.contentItems.find((item) => item.id === calendarSelection?.id)
    : undefined;

  function openCalendarPost(id: string) {
    if (!data) return;
    const summary = calendarItems.find((item) => item.id === id);
    const post = data.contentItems.find((item) => item.id === id);
    if (!summary || summary.locked || !post) return;
    setCalendarSelection({ id, customerId: data.selectedCustomerId });
  }

  async function decide(itemId: string, action: ReviewAction, feedback?: string) {
    const post = data?.contentItems.find((item) => item.id === itemId);
    if (!post || calendarItems.find((item) => item.id === itemId)?.locked) return { ok: false, message: "Bài không còn được phép thao tác. Hãy làm mới danh sách." };
    const res = await fetch(`/api/portal/content/${itemId}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, feedback }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    if (!res.ok || !json.ok) return { ok: false, message: json.message ?? "Thao tác thất bại." };
    setNotice(
      json.message || (action === "approve"
        ? "Cảm ơn bạn đã duyệt. Bài viết đã được ghi nhận."
        : "Đã gửi yêu cầu chỉnh sửa. Đội ngũ sẽ sửa theo góp ý của bạn và gửi lại để duyệt."),
    );
    await loadOverview(true);
    return { ok: true };
  }

  const toast = useToast();

  async function scheduleFromCalendar(itemId: string, dateKey: string): Promise<ActionResult> {
    const item = data?.contentItems.find((row) => row.id === itemId);
    const summary = calendarItems.find((row) => row.id === itemId);
    const otherDates = (data?.contentItems ?? [])
      .filter((row) => row.id !== itemId)
      .map((row) => (row.status === "published" ? row.publishedAt || row.scheduledAt : row.scheduledAt));
    const scheduledAt = calendarScheduleForDate(dateKey, item?.scheduledAt, { otherDates });
    if (!item || !summary?.canSchedule || summary.locked || data?.fanpageConnected === false || item.status === "published") {
      return { ok: false, message: "Bài này hiện chưa thể đổi lịch." };
    }
    if (!scheduledAt) return { ok: false, message: "Ngày đăng không hợp lệ. Hãy chọn lại ngày." };
    const tid = toast.loading("Đang lưu lịch đăng…");
    try {
      const response = await fetch(`/api/portal/content/${item.id}/schedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduledAt }),
      });
      const result = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (!response.ok || !result.ok) {
        const message = result.message ?? "Không lưu được lịch. Hãy tải lại bài và thử lại.";
        toast.update(tid, { type: "error", title: "Không lưu được lịch", description: message });
        return { ok: false, message };
      }
      const message = result.message ?? "Đã cập nhật lịch đăng.";
      setNotice(message);
      await loadOverview(true);
      toast.update(tid, { type: "success", title: message });
      return { ok: true, message };
    } catch {
      const message = "Chưa xác nhận được lịch mới. Làm mới để kiểm tra trước khi thử lại.";
      toast.update(tid, { type: "error", title: "Lỗi kết nối", description: message });
      return { ok: false, message };
    }
  }

  function renderPost(item: PortalOverview["contentItems"][number], inline = true) {
    const overdue = isPostOverdue(item, now);
    const isLocked = Boolean(calendarItems.find((entry) => entry.id === item.id)?.locked);
    return <PostReviewModal
      key={`${inline ? "list" : "calendar"}-${item.id}`}
      inline={inline}
      onClose={inline ? undefined : () => setCalendarSelection(null)}
      title={item.title}
      statusLabel={overdue ? "Quá hạn · cần xếp lại lịch" : item.status === "approved" && item.scheduledAt && Number.isFinite(Date.parse(item.scheduledAt)) ? "Đã duyệt · Chưa xếp đăng" : item.status === "pending_review" && item.customerApproved ? "Bạn đã duyệt · Chờ Admin" : data?.fanpageConnected === false && (item.status === "pending_client" || item.status === "pending_review") ? "Bài mẫu demo" : contentStatusLabel[item.status] ?? item.status}
      pageName={item.fanpageName || data?.customer.businessName || "Fanpage"}
      logoUrl={brandAvatar(item.fanpageName || data?.customer.businessName || "Fanpage", item.logoUrl)}
      scheduleDisabledReason={undefined}
      scheduleControl={data?.fanpageConnected !== false && !isLocked && item.status !== "published"
        ? <PostScheduleEditor key={`${item.id}-${item.scheduledAt}`} item={item} endpoint={`/api/portal/content/${item.id}/schedule`} onSaved={async (message) => { setNotice(message); await loadOverview(true); }} />
        : undefined}
      timeLabel={formatPostTime(item.publishedAt || item.scheduledAt)}
      caption={item.caption}
      mediaUrls={item.mediaUrls}
      actions={item.actions}
      approveLabel="Duyệt bài này"
      approveHint={item.status === "pending_review"
        ? "Bạn có thể duyệt trước; bài sẽ chưa lên lịch đăng ngay mà vẫn chờ Admin duyệt bước cuối trước khi chuyển sang Chờ đăng."
        : "Sau khi bạn duyệt, bài có lịch hợp lệ sẽ vào hàng chờ đăng; bài quá hạn hoặc chưa có lịch sẽ chờ đặt lại giờ."}
      readOnlyNote={item.status === "published" ? "Bài đã đăng." : item.status === "pending_review" && item.customerApproved ? "Bạn đã duyệt bài này. Đang chờ Admin duyệt bước cuối trước khi chuyển sang Chờ đăng." : "Bài đang được xử lý, không cần thao tác."}
      onAction={(action, feedback) => decide(item.id, action, feedback)}
      editStatus={item.rawStatus}
      onReload={() => loadOverview(true)}
      onSave={item.status === "pending_client" ? (edit) => saveContent(item.id, edit) : undefined}
      notes={<>
        {item.status === "pending_review" && item.customerApproved && <div role="status" className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
          Bạn đã duyệt bài này trước. Bài sẽ chưa lên lịch đăng ngay mà đang chờ Admin vào duyệt để chuyển sang Chờ đăng.
        </div>}
        {overdue && <div role="status" className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
          Lịch đăng đã quá hạn. Đội ngũ cần xếp lại lịch tương lai trước khi bạn duyệt bài.
        </div>}
        {item.clientFeedback && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300">
          <span className="font-semibold">{item.customerReturned ? "Lý do bạn trả bài" : "Góp ý của bạn"}:</span> {item.clientFeedback}
        </div>}
        {item.publishedUrl && <a href={item.publishedUrl} target="_blank" rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
          Xem trên Facebook <ExternalLink size={12} />
        </a>}
      </>}
    />;
  }

  async function saveContent(itemId: string, edit: PostContentEdit) {
    if (!data?.contentItems.some((item) => item.id === itemId && item.status === "pending_client") || calendarItems.find((item) => item.id === itemId)?.locked) {
      return { ok: false, message: "Bài không còn cho phép sửa. Hãy làm mới danh sách để kiểm tra." };
    }
    const res = await fetch(`/api/portal/content/${itemId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(edit),
    });
    const json = await res.json().catch(() => ({})) as { ok?: boolean; message?: string };
    if (!res.ok || !json.ok) {
      if (res.status === 409) {
        return { ok: false, message: "Bài đã thay đổi hoặc không còn cho phép sửa. Hãy sao chép phần bạn cần giữ trước khi bấm Bỏ bản sửa và tải lại bài." };
      }
      return { ok: false, message: json.message ?? "Không lưu được bài viết. Vui lòng thử lại." };
    }
    setData((current) => current ? { ...current, contentItems: current.contentItems.map((item) =>
      item.id === itemId ? { ...item, title: edit.title.trim(), caption: edit.caption.replace(/\r\n?/g, "\n").trim() } : item) } : current);
    setNotice("Đã lưu nội dung. Bạn có thể kiểm tra lại và duyệt bài khi sẵn sàng.");
    await loadOverview(true);
    return { ok: true };
  }

  return (
    <div className={embedded ? "text-fg" : "min-h-dvh bg-canvas text-fg"}>
      {!embedded && <header className="sticky top-0 z-30 border-b border-line bg-canvas/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <Link href="/">
            <Logo />
          </Link>
          <div className="flex items-center gap-2.5 sm:gap-3">
            <ThemeToggle />
            <span className="hidden text-xs text-fg-2 sm:inline">{username}</span>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Đăng xuất"
              title="Đăng xuất"
              className="inline-flex h-9 w-9 items-center justify-center gap-1.5 rounded-xl border border-line-strong bg-elevated text-fg hover:border-line-accent text-xs font-medium sm:w-auto sm:px-3"
            >
              <LogOut size={14} />
              <span className="hidden sm:inline">Đăng xuất</span>
            </button>
          </div>
        </div>
      </header>}

      <section className={embedded ? "space-y-5" : "mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8"}>
        {loading ? (
          <div className="space-y-4">
            <div className="h-28 animate-pulse rounded-2xl border border-line bg-surface" />
            <div className="h-48 animate-pulse rounded-2xl border border-line bg-surface" />
          </div>
        ) : !data ? (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-200">
            {error ?? "Không có dữ liệu."}
          </div>
        ) : (
          <div className="space-y-6">
            {error && <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>}
            {data.customers.length > 1 && (
              <div className="rounded-xl border border-line bg-surface p-4">
                <label htmlFor="portal-fanpage" className="mb-2 block text-xs font-semibold text-fg-2">Fanpage đang duyệt</label>
                <SelectDropdown
                  id="portal-fanpage"
                  ariaLabel="Fanpage đang duyệt"
                  value={data.selectedCustomerId}
                  onChange={(value) => { setNotice(null); setCalendarSelection(null); setSelectedCustomerId(value); }}
                  options={data.customers.map((page) => ({ value: page.id, label: `${page.code} · ${page.businessName}` }))}
                  className="w-full [&>button]:h-11"
                />
              </div>
            )}
            <m.section
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: easeOutExpo }}
              className="rounded-2xl border border-line bg-surface/80 p-5 sm:p-6"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <span className="font-mono text-xs text-accent">{data.customer.code}</span>
                  <h1 className="mt-1 text-2xl font-bold tracking-tight text-fg">{data.customer.businessName}</h1>
                </div>
                <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4 sm:gap-3">
                  <div className="rounded-xl border border-line bg-canvas px-3 py-2">
                    <p className="text-lg font-bold text-accent">{counts.pending}</p>
                    <p className="text-[11px] text-fg-3">Chờ bạn duyệt</p>
                  </div>
                  <div className="rounded-xl border border-line bg-canvas px-3 py-2">
                    <p className="text-lg font-bold text-fg-2">{data.internalReadyCount ?? 0}</p>
                    <p className="text-[11px] text-fg-3">Chờ nội bộ duyệt</p>
                  </div>
                  <div className="rounded-xl border border-line bg-canvas px-3 py-2">
                    <p className="text-lg font-bold text-fg">{counts.approved}</p>
                    <p className="text-[11px] text-fg-3">Đã duyệt</p>
                  </div>
                  <div className="rounded-xl border border-line bg-canvas px-3 py-2">
                    <p className="text-lg font-bold text-emerald-300">{counts.published}</p>
                    <p className="text-[11px] text-fg-3">Đã đăng</p>
                  </div>
                </div>
              </div>
            </m.section>

            {notice && (
              <div className="flex items-start justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
                <span>{notice}</span>
                <button type="button" onClick={() => setNotice(null)} className="text-xs text-emerald-300 hover:underline">
                  Ẩn
                </button>
              </div>
            )}

            <FloatingReviewMenu>
              <BrandKitButton customerId={data.selectedCustomerId} />
              <CustomerContentRequests key={data.selectedCustomerId} customerId={data.selectedCustomerId} brandName={data.customer.businessName} />
              <button type="button" onClick={() => void loadOverview(true)}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-xs font-medium text-fg hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                <RefreshCw size={14} aria-hidden="true" />Làm mới
              </button>
            </FloatingReviewMenu>
            <ContentCalendar key={data.selectedCustomerId} items={calendarItems} onSelect={openCalendarPost} onSchedule={scheduleFromCalendar} />
              <div className="space-y-5">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { value: "pending" as const, label: `Chờ duyệt (${counts.pending})` },
                    { value: "approved" as const, label: `Đã duyệt (${counts.approved})` },
                    { value: "published" as const, label: `Đã đăng (${counts.published})` },
                    { value: "all" as const, label: `Tất cả (${counts.all})` },
                  ].map((tab) => (
                    <button
                      key={tab.value}
                      type="button"
                      onClick={() => setContentFilter(tab.value)}
                      className={cn(
                        "rounded-xl px-3 py-1.5 text-xs font-medium transition-colors",
                        contentFilter === tab.value
                          ? "bg-accent text-canvas"
                          : "border border-line bg-surface text-fg-2 hover:text-fg",
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {(data.internalReadyCount ?? 0) > 0 && (
                  <div className="rounded-2xl border border-line bg-surface/80 px-4 py-3 text-xs text-fg-2 sm:text-sm">
                    Có <span className="font-semibold text-fg">{data.internalReadyCount} bài viết</span> đang chờ nội bộ duyệt. Các ô xám trên lịch chỉ để theo dõi; bạn có thể mở và duyệt bài sau khi đội ngũ chuyển sang{" "}
                    <span className="font-medium text-fg">Chờ bạn duyệt</span>.
                  </div>
                )}

                {data.fanpageConnected === false && (
                  <div className="rounded-2xl border border-line-accent bg-accent-muted/20 px-4 py-3 text-xs text-fg-2 sm:text-sm">
                    <span className="font-semibold text-accent">Chế độ xem bài mẫu (Demo):</span> Fanpage chưa kết nối nên bạn chỉ xem trước bài viết và gửi{" "}
                    <span className="font-medium text-fg">Yêu cầu sửa</span> nếu cần, chưa cần bấm duyệt đăng.
                  </div>
                )}

                {contentFilter === "all" && pendingItems.length > 0 && (
                  <section className="space-y-4 rounded-2xl border border-line-accent bg-accent-muted/20 p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-accent">
                        {data.fanpageConnected === false
                          ? `Bài mẫu demo (${pendingItems.length})`
                          : `Bài đang chờ bạn duyệt (${pendingItems.length})`}
                      </h2>
                      <span className="text-xs text-fg-3">
                        {data.fanpageConnected === false ? "Xem trước và góp ý chỉnh sửa" : "Ưu tiên xử lý trước giờ đăng"}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                      {pendingItems.map((item) => renderPost(item))}
                    </div>
                  </section>
                )}

                {filteredItems.length === 0 ? (
                  <div className="rounded-2xl border border-line bg-surface/60 p-8 text-center text-sm text-fg-3">
                    {contentFilter === "all"
                      ? "Hiện chưa có bài viết nào được đồng bộ lên cổng duyệt."
                      : "Không có bài viết nào trong mục này."}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    {filteredItems.map((item) => renderPost(item))}
                  </div>
                )}
              </div>

          </div>
        )}
      </section>

      {calendarPost && renderPost(calendarPost, false)}

    </div>
  );
}
