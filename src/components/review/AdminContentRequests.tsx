"use client";

import { ArrowLeft, CheckCircle2, Inbox, MessageSquarePlus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ContentRequestDetail,
  ContentRequestStatus,
  RequestPagination,
  requestButtonClass,
  requestInputClass,
  requestTime,
} from "@/components/content/ContentRequestDetail";
import type { ContentRequest, ContentRequestList } from "@/lib/content-request-types";
import { cn } from "@/lib/utils";

export function AdminContentRequests({
  customerId,
  brandName,
  canCreate,
}: {
  customerId?: string;
  brandName?: string;
  canCreate: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"create" | "list" | "detail">("list");
  const [content, setContent] = useState("");
  const [requestedFor, setRequestedFor] = useState("");
  const [references, setReferences] = useState("");
  const [submissionKey, setSubmissionKey] = useState("");
  const [page, setPage] = useState(0);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [brandOnly, setBrandOnly] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [list, setList] = useState<ContentRequestList | null>(null);
  const [detail, setDetail] = useState<ContentRequest | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reply, setReply] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const detailVersion = useRef(0);

  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const loadUnreadCount = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/admin/content-requests?countOnly=1", { cache: "no-store", signal });
      const json = (await res.json()) as { ok?: boolean; counts?: { new?: number } };
      if (!signal?.aborted && res.ok && json.ok) {
        setUnreadCount(json.counts?.new ?? 0);
      }
    } catch {
      /* Ignore transient background polling errors. */
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadUnreadCount(controller.signal);
    const refresh = () => { void loadUnreadCount(); };
    const interval = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("content-requests-updated", refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("content-requests-updated", refresh);
    };
  }, [loadUnreadCount]);

  const loadList = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(page) });
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (brandOnly && customerId) params.set("customerId", customerId);
      const res = await fetch("/api/admin/content-requests?" + params, { cache: "no-store", signal });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message || "Không tải được danh sách yêu cầu.");
      if (!signal?.aborted) {
        setList(json);
        setUnreadCount(json.counts?.new ?? 0);
      }
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : "Lỗi kết nối. Vui lòng thử lại.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [brandOnly, customerId, page, statusFilter]);

  useEffect(() => {
    if (!open || mode !== "list") return;
    const controller = new AbortController();
    void loadList(controller.signal);
    return () => controller.abort();
  }, [open, mode, loadList]);

  function openModal(initialMode: "create" | "list") {
    detailVersion.current++;
    setMode(initialMode);
    setError("");
    setNotice("");
    setOpen(true);
  }

  function changeMode(next: "create" | "list") {
    detailVersion.current++;
    setLoading(false);
    setMode(next);
    setError("");
    setNotice("");
  }

  function close() {
    detailVersion.current++;
    setLoading(false);
    setOpen(false);
  }

  async function showDetail(id: string) {
    if (inFlight.current) return;
    const version = ++detailVersion.current;
    setError("");
    setNotice("");
    setLoading(true);
    try {
      const res = await fetch("/api/admin/content-requests?id=" + encodeURIComponent(id), { cache: "no-store" });
      const json = await res.json();
      if (version !== detailVersion.current) return;
      if (!res.ok || !json.ok) throw new Error(json.message || "Không tải được yêu cầu.");
      setDetail(json.request);
      setMode("detail");
      setReply("");
    } catch (failure) {
      if (version === detailVersion.current) setError(failure instanceof Error ? failure.message : "Lỗi kết nối. Vui lòng thử lại.");
    } finally {
      if (version === detailVersion.current) setLoading(false);
    }
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !customerId) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const key = submissionKey || crypto.randomUUID();
    setSubmissionKey(key);
    try {
      const res = await fetch("/api/admin/content-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, submissionKey: key, content, requestedFor, references }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message || "Chưa gửi được yêu cầu. Vui lòng thử lại.");
      setDetail(json.request);
      setMode("detail");
      setNotice(json.message);
      setContent("");
      setRequestedFor("");
      setReferences("");
      setSubmissionKey("");
      setPage(0);
      window.dispatchEvent(new Event("content-requests-updated"));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Kết nối bị gián đoạn. Vui lòng thử lại.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function acknowledgeRequest(target: ContentRequest) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/content-requests/" + target.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: target.version, status: "received" }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message || "Chưa xác nhận được yêu cầu.");
      setDetail(json.request);
      setNotice("Đã xác nhận tiếp nhận yêu cầu.");
      window.dispatchEvent(new Event("content-requests-updated"));
      void loadUnreadCount();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Lỗi kết nối. Vui lòng thử lại.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/content-requests/" + detail.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: detail.version, reply }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message || "Chưa gửi được phản hồi.");
      setDetail(json.request);
      setReply("");
      setNotice("Đã gửi phản hồi.");
      window.dispatchEvent(new Event("content-requests-updated"));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Lỗi kết nối. Vui lòng thử lại.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      {canCreate && customerId && (
        <button
          type="button"
          onClick={() => openModal("create")}
          className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-fg hover:border-line-accent hover:text-accent"
        >
          <MessageSquarePlus aria-hidden="true" size={14} className="shrink-0" />
          <span className="truncate">Yêu cầu bài</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => openModal("list")}
        aria-label={unreadCount > 0 ? `Xem yêu cầu (${unreadCount} chưa nhận)` : "Xem yêu cầu"}
        className={cn(
          "relative inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border bg-surface px-3 text-xs font-medium transition-colors",
          unreadCount > 0
            ? "border-line-accent text-accent hover:bg-accent-muted/40"
            : "border-line text-fg hover:border-line-strong",
        )}
      >
        <Inbox aria-hidden="true" size={14} className="shrink-0" />
        <span className="truncate">Yêu cầu</span>
        {unreadCount > 0 && (
          <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <dialog
          ref={dialog}
          aria-labelledby="admin-content-request-heading"
          onCancel={(event) => { if (busy) event.preventDefault(); else close(); }}
          onClose={close}
          className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_1.5rem)] max-w-2xl overflow-y-auto overscroll-contain rounded-2xl bg-surface p-4 text-fg shadow-xl backdrop:bg-black/75 sm:p-6"
        >
          <div className="mb-2 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="admin-content-request-heading" className="text-lg font-bold sm:text-xl">Yêu cầu bài viết</h2>
              {brandName && <p className="mt-1 truncate text-xs text-fg-2 sm:text-sm">{brandName}</p>}
            </div>
            <button type="button" disabled={busy} aria-label="Đóng" onClick={close} className={cn(requestButtonClass, "px-3")}>
              <X aria-hidden="true" size={18} />
            </button>
          </div>

          <div className="mb-4 mt-4 flex flex-wrap gap-2 border-b border-line pb-3">
            <button
              type="button"
              disabled={busy}
              aria-pressed={mode !== "create"}
              onClick={() => changeMode("list")}
              className={cn(requestButtonClass, "gap-2", mode !== "create" && "border-line-accent bg-accent-muted text-accent")}
            >
              <span>Danh sách yêu cầu</span>
              {unreadCount > 0 && (
                <span className="rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>
            {canCreate && customerId && (
              <button
                type="button"
                disabled={busy}
                aria-pressed={mode === "create"}
                onClick={() => changeMode("create")}
                className={cn(requestButtonClass, mode === "create" && "border-line-accent bg-accent-muted text-accent")}
              >
                Gửi yêu cầu mới
              </button>
            )}
          </div>

          {error && <p ref={errorRef} tabIndex={-1} role="alert" className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}
          {notice && <p role="status" className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">{notice}</p>}

          {mode === "create" && (
            <form onSubmit={submitCreate} className="space-y-4">
              <p className="text-sm leading-relaxed text-fg-2">
                Gửi yêu cầu nội dung cho Brand <strong className="text-fg">{brandName}</strong>. Yêu cầu sẽ được đưa lên Dashboard và thông báo về Discord.
              </p>
              <div>
                <label htmlFor="admin-req-content" className="mb-2 block text-sm font-semibold">
                  Nội dung mong muốn <span className="text-fg-3">(bắt buộc)</span>
                </label>
                <textarea
                  id="admin-req-content"
                  name="content"
                  autoComplete="off"
                  required
                  minLength={10}
                  maxLength={3000}
                  rows={5}
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  disabled={busy}
                  placeholder="Mô tả chủ đề, sản phẩm, góc khai thác cho bài viết sắp tới…"
                  className={requestInputClass}
                />
                <p className="mt-1 text-right text-xs tabular-nums text-fg-3">{content.length}/3.000 ký tự</p>
              </div>
              <div>
                <label htmlFor="admin-req-date" className="mb-2 block text-sm font-semibold">
                  Ngày mong muốn <span className="font-normal text-fg-3">(không bắt buộc)</span>
                </label>
                <input
                  id="admin-req-date"
                  name="requestedFor"
                  type="date"
                  min={new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)}
                  value={requestedFor}
                  onChange={(event) => setRequestedFor(event.target.value)}
                  disabled={busy}
                  className={requestInputClass}
                />
              </div>
              <div>
                <label htmlFor="admin-req-refs" className="mb-2 block text-sm font-semibold">
                  Liên kết tham khảo <span className="font-normal text-fg-3">(không bắt buộc)</span>
                </label>
                <textarea
                  id="admin-req-refs"
                  name="references"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={1000}
                  rows={2}
                  value={references}
                  onChange={(event) => setReferences(event.target.value)}
                  disabled={busy}
                  placeholder="https://…"
                  className={requestInputClass}
                />
              </div>
              <div className="flex justify-end border-t border-line pt-4">
                <button type="submit" disabled={busy} className={cn(requestButtonClass, "border-transparent bg-accent text-canvas hover:bg-accent-hover")}>
                  {busy ? "Đang gửi…" : "Gửi yêu cầu"}
                </button>
              </div>
            </form>
          )}

          {mode === "list" && (
            <div aria-busy={loading} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { value: "all", label: "Tất cả" },
                    { value: "new", label: `Chưa nhận${list?.counts?.new ? ` (${list.counts.new})` : ""}` },
                    { value: "received", label: "Đã nhận" },
                    { value: "in_progress", label: "Đang làm" },
                    { value: "completed", label: "Xong" },
                  ].map((tab) => (
                    <button
                      key={tab.value}
                      type="button"
                      onClick={() => { setPage(0); setStatusFilter(tab.value); }}
                      className={cn(
                        "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                        statusFilter === tab.value
                          ? "bg-accent text-canvas"
                          : "border border-line bg-canvas text-fg-2 hover:text-fg",
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                {customerId && (
                  <button
                    type="button"
                    onClick={() => { setPage(0); setBrandOnly((prev) => !prev); }}
                    className={cn(
                      "rounded-lg border px-2.5 py-1 text-xs font-medium",
                      brandOnly ? "border-line-accent bg-accent-muted text-accent" : "border-line text-fg-2 hover:text-fg",
                    )}
                  >
                    {brandOnly ? "Đang lọc Brand này" : "Tất cả Brand"}
                  </button>
                )}
              </div>

              {loading ? (
                <p role="status" className="py-8 text-sm text-fg-2">Đang tải yêu cầu…</p>
              ) : list?.requests.length ? (
                <ul className="divide-y divide-line">
                  {list.requests.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => void showDetail(item.id)}
                        className="w-full rounded-xl p-3 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-2">
                            <strong className="text-sm">{item.code}</strong>
                            <span className="truncate text-xs text-fg-2">{item.brandName}</span>
                          </span>
                          <ContentRequestStatus status={item.status} />
                        </div>
                        <p className="mt-1.5 line-clamp-2 break-words text-sm text-fg-2">{item.content}</p>
                        <p className="mt-1.5 text-xs tabular-nums text-fg-3">
                          {item.requesterUsername} · {requestTime(item.createdAt)}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : !error && (
                <p className="py-8 text-center text-sm text-fg-2">Không có yêu cầu nào phù hợp bộ lọc.</p>
              )}
              {error && <button type="button" onClick={() => void loadList()} className={requestButtonClass}>Thử tải lại</button>}
              {list && <RequestPagination page={page} pageSize={list.pageSize} total={list.total} onPage={setPage} />}
            </div>
          )}

          {mode === "detail" && detail && (
            <div>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => changeMode("list")}
                  className="inline-flex min-h-10 items-center gap-1 text-sm text-fg-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <ArrowLeft aria-hidden="true" size={16} />Danh sách yêu cầu
                </button>
                {detail.status === "new" && detail.editable !== false && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void acknowledgeRequest(detail)}
                    className={cn(requestButtonClass, "gap-1.5 border-transparent bg-accent text-canvas hover:bg-accent-hover")}
                  >
                    <CheckCircle2 aria-hidden="true" size={15} />
                    <span>{busy ? "Đang xác nhận…" : "Xác nhận đã nhận"}</span>
                  </button>
                )}
              </div>
              <ContentRequestDetail request={detail} />
              {detail.editable !== false && detail.status !== "completed" && (
                <form onSubmit={submitReply} className="mt-5 space-y-3 border-t border-line pt-5">
                  <label htmlFor="admin-req-reply" className="block text-sm font-semibold">Phản hồi / ghi chú trao đổi</label>
                  <textarea
                    id="admin-req-reply"
                    name="reply"
                    autoComplete="off"
                    required
                    minLength={3}
                    maxLength={2000}
                    rows={3}
                    value={reply}
                    onChange={(event) => setReply(event.target.value)}
                    disabled={busy}
                    className={requestInputClass}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button type="button" disabled={busy} onClick={() => void showDetail(detail.id)} className={requestButtonClass}>
                      Tải lại
                    </button>
                    <button type="submit" disabled={busy} className={cn(requestButtonClass, "border-transparent bg-accent text-canvas hover:bg-accent-hover")}>
                      {busy ? "Đang gửi…" : "Gửi phản hồi"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </dialog>
      )}
    </>
  );
}
