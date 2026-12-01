"use client";

import { RefreshCw, Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ContentRequestDetail, ContentRequestStatus, RequestPagination, requestButtonClass, requestInputClass, requestTime } from "@/components/content/ContentRequestDetail";
import { contentRequestStatuses, contentRequestStatusLabels, type ContentRequest, type ContentRequestAssignee, type ContentRequestList } from "@/lib/content-request-types";
import { cn } from "@/lib/utils";
import { SelectDropdown } from "@/components/ui/SelectDropdown";

function RequestEditor({ request, assignees, onSaved, onDirty }: { request: ContentRequest; assignees: ContentRequestAssignee[]; onSaved: (request: ContentRequest) => void; onDirty: (dirty: boolean) => void }) {
  const [status, setStatus] = useState(request.status), [assignedTo, setAssignedTo] = useState(request.assignedTo || "");
  const [note, setNote] = useState(request.internalNote || ""), [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null), inFlight = useRef(false);
  const dirty = status !== request.status || assignedTo !== (request.assignedTo || "") || note !== (request.internalNote || "") || Boolean(reply);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try {
      const res = await fetch("/api/admin/content-requests/" + request.id, { method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: request.version, status, assignedTo: assignedTo || null, internalNote: note, reply }) });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message || "Chưa lưu được yêu cầu. Vui lòng thử lại.");
      onSaved(json.request);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Lỗi kết nối. Vui lòng thử lại."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <form onSubmit={save} className="mt-6 space-y-4 border-t border-line pt-5" aria-label="Xử lý yêu cầu">
    <h3 className="font-semibold">Xử lý yêu cầu</h3>
    <div className="grid gap-4 sm:grid-cols-2"><div><label htmlFor="request-status" className="mb-2 block text-sm font-medium">Trạng thái</label>
      <SelectDropdown id="request-status" ariaLabel="Trạng thái" value={status} onChange={(value) => setStatus(value as ContentRequest["status"])} disabled={busy}
        options={contentRequestStatuses.map((value) => ({ value, label: contentRequestStatusLabels[value] }))} className="w-full [&>button]:h-11" /></div>
      <div><label htmlFor="request-assignee" className="mb-2 block text-sm font-medium">Người phụ trách</label>
        <SelectDropdown id="request-assignee" ariaLabel="Người phụ trách" value={assignedTo} onChange={setAssignedTo} disabled={busy}
          options={[{ value: "", label: "Chưa phân công" },
            ...(assignedTo && !assignees.some((user) => user.id === assignedTo) ? [{ value: assignedTo, label: "Người phụ trách cũ (cần phân công lại)" }] : []),
            ...assignees.filter((user) => user.role === "ADMIN" || user.customerIds.includes(request.customerId)).map((user) => ({ value: user.id, label: user.username }))]}
          className="w-full [&>button]:h-11" />
      </div></div>
    <div><label htmlFor="request-public-reply" className="mb-2 block text-sm font-medium">Phản hồi cho khách</label>
      <textarea id="request-public-reply" name="reply" autoComplete="off" rows={3} maxLength={2000} required={status !== request.status && (status === "needs_info" || status === "completed")} minLength={3}
        value={reply} onChange={(event) => setReply(event.target.value)} disabled={busy} placeholder="Thông tin cần bổ sung, kế hoạch thực hiện hoặc kết quả xử lý…" className={requestInputClass} />
      <p className="mt-1 text-xs text-fg-3">Khách xem được phản hồi này. Bắt buộc khi chuyển sang “Cần bổ sung thông tin” hoặc “Hoàn tất”.</p></div>
    <div><label htmlFor="request-internal-note" className="mb-2 block text-sm font-medium">Ghi chú nội bộ</label><textarea id="request-internal-note" name="internalNote" autoComplete="off" rows={3} maxLength={3000} value={note} onChange={(event) => setNote(event.target.value)} disabled={busy} className={requestInputClass} />
      <p className="mt-1 text-xs text-fg-3">Chỉ hiển thị cho đội ngũ quản trị.</p></div>
    {error && <p ref={errorRef} tabIndex={-1} role="alert" className="text-sm text-red-300">{error}</p>}
    <button type="submit" disabled={busy || !dirty} className={cn(requestButtonClass, "border-transparent bg-accent text-canvas hover:bg-accent-hover")}>{busy ? "Đang lưu…" : "Lưu xử lý yêu cầu"}</button>
  </form>;
}

export function ContentRequestsClient({ canEdit }: { canEdit: boolean }) {
  const params = useSearchParams(), pathname = usePathname(), router = useRouter();
  const selectedId = params.get("id") || "", filter = params.get("status") || "", q = params.get("q") || "", page = Number(params.get("page") || 0);
  const [data, setData] = useState<ContentRequestList | null>(null), [detail, setDetail] = useState<ContentRequest | null>(null);
  const [assignees, setAssignees] = useState<ContentRequestAssignee[]>([]), [loading, setLoading] = useState(true), [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState(""), [detailError, setDetailError] = useState(""), [notice, setNotice] = useState(""), [dirty, setDirty] = useState(false);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const loadList = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const query = new URLSearchParams({ page: String(page), ...(filter ? { status: filter } : {}), ...(q ? { q } : {}) });
      const res = await fetch("/api/admin/content-requests?" + query, { cache: "no-store", signal });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message || "Không tải được yêu cầu. Vui lòng thử lại.");
      if (!signal?.aborted) setData(json);
    } catch (failure) { if (!signal?.aborted) setError(failure instanceof Error ? failure.message : "Lỗi kết nối. Vui lòng thử lại."); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [filter, page, q]);
  const loadDetail = useCallback(async (signal?: AbortSignal) => {
    if (!selectedId) { setDetail(null); setDetailLoading(false); setDetailError(""); return; }
    setDetailLoading(true); setDetailError(""); setNotice("");
    try {
      const res = await fetch("/api/admin/content-requests?id=" + encodeURIComponent(selectedId), { cache: "no-store", signal });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message || "Không tải được chi tiết yêu cầu.");
      if (!signal?.aborted) { setDetail(json.request); setAssignees(json.assignees); }
    } catch (failure) { if (!signal?.aborted) { setDetail(null); setDetailError(failure instanceof Error ? failure.message : "Lỗi kết nối. Vui lòng thử lại."); } }
    finally { if (!signal?.aborted) setDetailLoading(false); }
  }, [selectedId]);
  useEffect(() => { const controller = new AbortController(); void loadList(controller.signal); return () => controller.abort(); }, [loadList]);
  useEffect(() => { setDetail(null); const controller = new AbortController(); void loadDetail(controller.signal); return () => controller.abort(); }, [loadDetail]);
  const detailId = detail?.id;
  useEffect(() => {
    if (detailId && window.matchMedia("(max-width: 1279px)").matches) detailHeading.current?.focus();
  }, [detailId]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function href(changes: Record<string, string>) {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
    return pathname + (next.size ? "?" + next : "");
  }
  function mayDiscard() { return !dirty || window.confirm("Bạn có thay đổi chưa lưu. Bỏ thay đổi và tiếp tục?"); }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    router.replace(href({ q: String(form.get("q") || "").trim(), page: "" }), { scroll: false });
  }
  function onSaved(request: ContentRequest) {
    setDetail(request); setDirty(false); setNotice("Đã lưu thay đổi và cập nhật tiến độ cho khách.");
    void loadList(); window.dispatchEvent(new Event("content-requests-updated"));
  }
  return <div className="space-y-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-bold tracking-tight">Yêu cầu nội dung</h1><p className="mt-2 max-w-2xl text-sm leading-relaxed text-fg-2">Tiếp nhận mong muốn từ khách, chốt đầu bài và phân công thực hiện.</p></div>
      <button type="button" disabled={loading || detailLoading} onClick={() => { if (!mayDiscard()) return; void loadList(); void loadDetail(); }} className={requestButtonClass}><RefreshCw aria-hidden="true" size={16} />Làm mới</button></div>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-line py-3 text-sm text-fg-2" aria-live="polite">
      <span>Chưa tiếp nhận <strong className="ml-1 tabular-nums text-accent">{data?.counts.new ?? "—"}</strong></span>
      <span>Đã tiếp nhận <strong className="ml-1 tabular-nums text-fg">{data?.counts.received ?? "—"}</strong></span>
      <span>Cần bổ sung <strong className="ml-1 tabular-nums text-amber-300">{data?.counts.needs_info ?? "—"}</strong></span>
      <span>Đang thực hiện <strong className="ml-1 tabular-nums text-fg">{data?.counts.in_progress ?? "—"}</strong></span>
    </div>
    <div className="flex flex-col gap-3 sm:flex-row"><form onSubmit={search} className="flex min-w-0 flex-1 gap-2" role="search"><label htmlFor="requests-search" className="sr-only">Tìm theo mã, Brand, tài khoản hoặc nội dung</label>
      <input key={q} id="requests-search" name="q" type="search" autoComplete="off" defaultValue={q} maxLength={200} placeholder="Tìm mã yêu cầu, Brand, tài khoản…" className={requestInputClass} />
      <button type="submit" className={requestButtonClass} aria-label="Tìm yêu cầu"><Search aria-hidden="true" size={18} /></button></form>
      <div className="sm:w-56"><label htmlFor="requests-filter" className="sr-only">Lọc trạng thái</label>
        <SelectDropdown id="requests-filter" ariaLabel="Lọc trạng thái" value={filter} onChange={(value) => router.replace(href({ status: value, page: "" }), { scroll: false })}
          options={[{ value: "", label: "Tất cả trạng thái" }, ...contentRequestStatuses.map((value) => ({ value, label: contentRequestStatusLabels[value] }))]}
          className="w-full [&>button]:h-11" />
      </div></div>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    <div className={"grid items-start gap-6 " + (selectedId ? "xl:grid-cols-[minmax(260px,0.85fr)_minmax(0,1.4fr)]" : "")}>
      <section aria-label="Danh sách yêu cầu" aria-busy={loading} className="min-w-0">
        {loading ? <p role="status" className="py-10 text-sm text-fg-2">Đang tải yêu cầu…</p> : data?.requests.length ? <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
          {data.requests.map((request) => <li key={request.id}><Link href={href({ id: request.id })} scroll={false} aria-current={selectedId === request.id ? "true" : undefined}
            onClick={(event) => { if (!mayDiscard()) event.preventDefault(); }}
            className={"block rounded-xl p-4 transition-colors hover:bg-elevated focus-visible:outline-2 focus-visible:outline-accent " + (selectedId === request.id ? "bg-accent-muted" : "")}>
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-semibold">{request.code} · {request.brandName}</span><ContentRequestStatus status={request.status} /></div>
            <p className="mt-2 line-clamp-2 break-words text-sm leading-relaxed text-fg-2">{request.content}</p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-3"><span className="break-all">{request.requesterUsername}{request.assigneeUsername ? " · Phụ trách: " + request.assigneeUsername : ""}</span><time dateTime={request.createdAt} className="tabular-nums">{requestTime(request.createdAt)}</time></div>
          </Link></li>)}
        </ul> : !error && <p className="rounded-2xl border border-dashed border-line-strong p-8 text-sm leading-relaxed text-fg-2">{filter || q ? "Không có yêu cầu khớp bộ lọc. Hãy thử trạng thái hoặc từ khóa khác." : "Chưa có yêu cầu nội dung. Khi khách gửi từ trang duyệt, yêu cầu sẽ xuất hiện tại đây."}</p>}
        {data && <RequestPagination page={page} pageSize={data.pageSize} total={data.total} onPage={(next) => router.replace(href({ page: String(next) }), { scroll: false })} />}
      </section>
      {selectedId && <section aria-labelledby="request-detail-title" aria-busy={detailLoading} className="min-w-0 rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <div className="mb-5 flex items-center justify-between gap-3"><h2 ref={detailHeading} id="request-detail-title" tabIndex={-1} className="scroll-mt-20 text-lg font-semibold">Chi tiết yêu cầu</h2><Link href={href({ id: "" })} scroll={false} onClick={(event) => { if (!mayDiscard()) event.preventDefault(); }} className="text-sm text-fg-2 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-accent">Đóng</Link></div>
        {detailLoading ? <p role="status" className="text-sm text-fg-2">Đang tải chi tiết…</p> : detailError ? <p role="alert" className="text-sm text-red-300">{detailError}</p> : detail && <>
          {notice && <p role="status" className="mb-4 text-sm text-emerald-300">{notice}</p>}
          <ContentRequestDetail request={detail} />
          {detail.notification && <p className="mt-5 border-t border-line pt-4 text-xs leading-relaxed text-fg-3">Thông báo Discord: {detail.notification.status === "sent" ? "Đã gửi vào kênh yêu cầu mới từ khách." : detail.notification.status === "sending" ? "Đang gửi…" : detail.notification.lastError || "Đang chờ gửi vào kênh yêu cầu mới từ khách."}</p>}
          {canEdit && detail.editable !== false ? <RequestEditor key={detail.id + ":" + detail.version} request={detail} assignees={assignees} onSaved={onSaved} onDirty={setDirty} /> : detail.internalNote && <section className="mt-5 border-t border-line pt-5"><h3 className="text-sm font-semibold">Ghi chú nội bộ</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm text-fg-2">{detail.internalNote}</p></section>}
        </>}
      </section>}
    </div>
  </div>;
}
