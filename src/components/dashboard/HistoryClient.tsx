"use client";

import { ChevronDown, Clock3, Loader2, RefreshCw, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { activityActions, activityRoleLabels, type ActivityEvent, type ActivityGroup } from "@/lib/activity-types";

const timeFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "medium", timeZone: "Asia/Bangkok" });
const dayFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "long", timeZone: "Asia/Bangkok" });
const controlClass = "min-h-10 rounded-xl border border-line bg-surface px-3 text-sm text-fg focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-45";

function HistoryGroupRow({ group }: { group: ActivityGroup }) {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [page, setPage] = useState(-1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);

  async function loadDetails(nextPage = 0) {
    if (pending.current) return;
    pending.current = true;
    setLoading(true); setError(null);
    try {
      const response = await fetch(`/api/admin/history?groupId=${group.id}&page=${nextPage}`, { cache: "no-store" });
      const data = await response.json() as { ok?: boolean; events?: ActivityEvent[]; total?: number; message?: string };
      if (!response.ok || !data.ok || !data.events) throw new Error(data.message ?? "Không tải được chi tiết.");
      setEvents((previous) => nextPage === 0 ? data.events! : [...previous, ...data.events!.filter((item) => !previous.some((old) => old.id === item.id))]);
      setTotal(data.total ?? 0); setPage(nextPage);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Lỗi kết nối. Hãy thử lại."); }
    finally { setLoading(false); pending.current = false; }
  }

  const summary = `${activityRoleLabels[group.actorRole]} ${group.actorName} đã ${activityActions[group.action]} ${group.postCount > 0 ? `${group.postCount} bài` : `(${group.eventCount} thao tác)`}${group.brandName ? ` cho ${group.brandName}` : ""}`;
  return (
    <details className="group border-b border-line last:border-b-0"
      onToggle={(event) => { if (event.currentTarget.open && page === -1) void loadDetails(); }}>
      <summary className="flex cursor-pointer list-none items-start gap-3 px-4 py-4 transition-colors hover:bg-elevated/50 focus-visible:outline-2 focus-visible:outline-accent sm:px-5 [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" size={18} className="mt-1 shrink-0 text-accent transition-transform group-open:rotate-180" />
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold leading-relaxed text-fg">{summary}</p>
          <p className="mt-1 text-xs leading-relaxed text-fg-2">
            {dayFormat.format(new Date(`${group.day}T00:00:00+07:00`))} · {group.eventCount} log · Gần nhất {timeFormat.format(new Date(group.latestAt))}
          </p>
        </div>
        <span className="shrink-0 rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs tabular-nums text-accent">{group.postCount || group.eventCount}</span>
      </summary>
      <div className="border-t border-line bg-canvas/50 px-4 pb-4 sm:px-5 sm:pl-12">
        <ol className="divide-y divide-line">
          {events.map((event) => (
            <li key={event.id} className="space-y-1.5 py-4">
              <p className="break-words text-sm font-medium text-fg">{event.postTitle || "Thao tác hệ thống"}</p>
              <p className="flex items-start gap-1.5 text-xs leading-relaxed text-fg-2">
                <Clock3 aria-hidden="true" size={13} className="mt-0.5 shrink-0" />
                {event.occurredAt
                  ? event.timePrecision === "date" ? `${dayFormat.format(new Date(event.occurredAt))} (không có giờ gốc)` : timeFormat.format(new Date(event.occurredAt))
                  : `Không có thời gian gốc · Ghi nhận ${timeFormat.format(new Date(event.recordedAt))}`}
              </p>
              {event.postFile && <p className="break-all font-mono text-[11px] text-fg-3">{event.postFile}</p>}
              {event.detail && <p className="max-w-prose whitespace-pre-line break-words text-xs leading-relaxed text-fg-2">{event.detail}</p>}
              <p className="text-[11px] text-fg-3">Nguồn: {event.source === "engine" ? "Log Javis" : event.source === "metadata" ? "Thông tin file bài" : event.source === "integration" ? "AI / Javis" : "Hệ thống web"}</p>
            </li>
          ))}
        </ol>
        {error && <p role="alert" className="my-3 text-xs text-red-300">{error}</p>}
        {loading ? <p role="status" className="flex items-center gap-2 py-3 text-xs text-fg-2"><Loader2 aria-hidden="true" size={14} className="animate-spin" />Đang tải chi tiết…</p>
          : error ? <button type="button" className={controlClass} onClick={() => void loadDetails(Math.max(0, page + 1))}>Thử lại</button>
          : events.length < total ? <button type="button" className={controlClass} onClick={() => void loadDetails(page + 1)}>Xem thêm log ({events.length}/{total})</button> : null}
      </div>
    </details>
  );
}

export function HistoryClient() {
  const [groups, setGroups] = useState<ActivityGroup[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true); setError(null);
      try {
        const query = new URLSearchParams({ page: String(page), ...(search ? { q: search } : {}), ...(action ? { action } : {}) });
        const response = await fetch(`/api/admin/history?${query}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json() as { ok?: boolean; groups?: ActivityGroup[]; total?: number; warning?: string | null; message?: string };
        if (!response.ok || !data.ok || !data.groups) throw new Error(data.message ?? "Không tải được lịch sử.");
        if (!controller.signal.aborted) { setGroups(data.groups); setTotal(data.total ?? 0); setWarning(data.warning ?? null); }
      } catch (failure) { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Lỗi kết nối máy chủ."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [page, search, action, refresh]);

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight text-fg">Lịch sử hoạt động</h1>
          <p className="mt-2 max-w-prose text-sm leading-relaxed text-fg-2">Các thao tác được gom theo tài khoản, Brand và ngày. Mở từng nhóm để xem bài viết, lý do và thời gian chi tiết.</p></div>
        <button type="button" disabled={loading} onClick={() => { setPage(0); setRefresh((value) => value + 1); }} className={`${controlClass} inline-flex items-center gap-2`}><RefreshCw aria-hidden="true" size={14} />Làm mới</button>
      </header>
      <form onSubmit={(event) => { event.preventDefault(); setSearch(searchDraft.trim()); setPage(0); }} className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-64"><label htmlFor="history-search" className="mb-1.5 block text-xs font-medium text-fg-2">Tìm trong lịch sử</label>
          <input id="history-search" type="search" name="q" autoComplete="off" maxLength={160} value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} placeholder="Tài khoản, Brand hoặc tên bài…" className={`${controlClass} w-full`} /></div>
        <div><label htmlFor="history-action" className="mb-1.5 block text-xs font-medium text-fg-2">Thao tác</label>
          <select id="history-action" value={action} onChange={(event) => { setAction(event.target.value); setPage(0); }} className={controlClass}>
            <option value="">Tất cả thao tác</option>{Object.entries(activityActions).map(([value, label]) => <option key={value} value={value}>{label.charAt(0).toUpperCase() + label.slice(1)}</option>)}
          </select></div>
        <button type="submit" className={`${controlClass} inline-flex items-center gap-2`}><Search aria-hidden="true" size={14} />Tìm kiếm</button>
      </form>
      {warning && <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200">{warning}</p>}
      <p className="text-xs leading-relaxed text-fg-3">Bài thiếu thông tin tác giả được ghi là “đồng bộ”, không tự gán cho AI. Lịch sử cũ hiển thị theo phần dữ liệu nguồn còn lưu.</p>
      {error ? <p role="alert" className="rounded-xl border border-red-500/30 px-4 py-4 text-sm text-red-300">{error} Bấm Làm mới để thử lại.</p>
        : loading ? <p role="status" className="flex items-center gap-2 py-8 text-sm text-fg-2"><Loader2 aria-hidden="true" size={16} className="animate-spin" />Đang tải lịch sử…</p>
        : groups.length === 0 ? <p className="rounded-xl border border-line bg-surface p-8 text-center text-sm text-fg-2">Chưa có lịch sử phù hợp. Các thao tác mới sẽ xuất hiện tại đây.</p>
        : <div className="overflow-hidden rounded-2xl border border-line bg-surface">{groups.map((group) => <HistoryGroupRow key={`${group.id}:${group.eventCount}:${group.latestAt}`} group={group} />)}</div>}
      <nav aria-label="Phân trang lịch sử" className="flex flex-wrap items-center justify-between gap-3">
        <p aria-live="polite" className="text-xs text-fg-2">{total} nhóm · Trang {page + 1}/{Math.max(1, Math.ceil(total / 30))}</p>
        <div className="flex gap-2"><button type="button" disabled={loading || page === 0} onClick={() => setPage((value) => value - 1)} className={controlClass}>Mới hơn</button>
          <button type="button" disabled={loading || (page + 1) * 30 >= total} onClick={() => setPage((value) => value + 1)} className={controlClass}>Cũ hơn</button></div>
      </nav>
    </div>
  );
}
