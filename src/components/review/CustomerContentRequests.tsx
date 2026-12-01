"use client";

import { ArrowLeft, MessageSquarePlus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ContentRequestDetail, ContentRequestStatus, RequestPagination, requestButtonClass, requestInputClass, requestTime } from "@/components/content/ContentRequestDetail";
import type { ContentRequest, ContentRequestList } from "@/lib/content-request-types";
import { cn } from "@/lib/utils";

export function CustomerContentRequests({ customerId, brandName }: { customerId: string; brandName: string }) {
  const [open, setOpen] = useState(false), [mode, setMode] = useState<"create" | "history" | "detail">("create");
  const [content, setContent] = useState(""), [requestedFor, setRequestedFor] = useState(""), [references, setReferences] = useState("");
  const [submissionKey, setSubmissionKey] = useState(""), [page, setPage] = useState(0);
  const [history, setHistory] = useState<ContentRequestList | null>(null), [detail, setDetail] = useState<ContentRequest | null>(null);
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [reply, setReply] = useState("");
  const dialog = useRef<HTMLDialogElement>(null), inFlight = useRef(false), errorRef = useRef<HTMLParagraphElement>(null), detailVersion = useRef(0);
  useEffect(() => { if (open && !dialog.current?.open) dialog.current?.showModal(); }, [open]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => {
    if (!content && !references && !reply) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [content, references, reply]);
  const loadHistory = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const res = await fetch("/api/portal/content-requests?" + new URLSearchParams({ customerId, page: String(page) }), { cache: "no-store", signal });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message || "Không tải được lịch sử. Vui lòng thử lại.");
      if (!signal?.aborted) setHistory(json);
    } catch (failure) { if (!signal?.aborted) setError(failure instanceof Error ? failure.message : "Lỗi kết nối. Vui lòng thử lại."); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [customerId, page]);
  useEffect(() => {
    if (!open || mode !== "history") return;
    const controller = new AbortController(); void loadHistory(controller.signal); return () => controller.abort();
  }, [open, mode, loadHistory]);
  function changeMode(next: "create" | "history") { detailVersion.current++; setLoading(false); setMode(next); setError(""); setNotice(""); }
  function close() { detailVersion.current++; setLoading(false); setOpen(false); }
  async function showDetail(id: string) {
    if (inFlight.current) return;
    const version = ++detailVersion.current;
    setError(""); setNotice(""); setLoading(true);
    try {
      const res = await fetch("/api/portal/content-requests?id=" + encodeURIComponent(id), { cache: "no-store" });
      const json = await res.json();
      if (version !== detailVersion.current) return;
      if (!res.ok || !json.ok) throw new Error(json.message || "Không tải được yêu cầu.");
      setDetail(json.request); setMode("detail"); setReply("");
    } catch (failure) { if (version === detailVersion.current) setError(failure instanceof Error ? failure.message : "Lỗi kết nối. Vui lòng thử lại."); }
    finally { if (version === detailVersion.current) setLoading(false); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    const key = submissionKey || crypto.randomUUID(); setSubmissionKey(key);
    try {
      const res = await fetch("/api/portal/content-requests", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, submissionKey: key, content, requestedFor, references }) });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message || "Chưa gửi được yêu cầu. Vui lòng thử lại.");
      setDetail(json.request); setMode("detail"); setNotice(json.message); setContent(""); setRequestedFor(""); setReferences(""); setSubmissionKey(""); setPage(0);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Kết nối bị gián đoạn. Bạn có thể gửi lại hoặc kiểm tra lịch sử yêu cầu."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!detail || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const res = await fetch("/api/portal/content-requests/" + detail.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: detail.version, message: reply }) });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message || "Chưa gửi được thông tin bổ sung.");
      setDetail(json.request); setReply(""); setNotice(json.message);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Lỗi kết nối. Vui lòng thử lại."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <>
    <button type="button" onClick={() => setOpen(true)} className={cn(requestButtonClass, "border-line-accent text-accent")}><MessageSquarePlus aria-hidden="true" size={16} />Yêu cầu nội dung</button>
    {open && <dialog ref={dialog} aria-labelledby="content-request-heading" onCancel={(event) => { if (busy) event.preventDefault(); else close(); }}
      onClose={close} className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-2xl overflow-y-auto overscroll-contain rounded-2xl bg-surface p-5 text-fg shadow-xl backdrop:bg-black/75 sm:p-6">
      <div className="mb-2 flex items-start justify-between gap-3"><div><h2 id="content-request-heading" className="text-xl font-bold">Yêu cầu nội dung</h2><p className="mt-1 break-words text-sm text-fg-2">{brandName}</p></div>
        <button type="button" disabled={busy} aria-label="Đóng yêu cầu nội dung" onClick={close} className={cn(requestButtonClass, "px-3")}><X aria-hidden="true" size={18} /></button></div>
      <div className="mb-5 mt-5 flex gap-2 border-b border-line pb-4">
        <button type="button" disabled={busy} aria-pressed={mode === "create"} onClick={() => changeMode("create")} className={cn(requestButtonClass, mode === "create" && "border-line-accent bg-accent-muted text-accent")}>Gửi yêu cầu mới</button>
        <button type="button" disabled={busy} aria-pressed={mode !== "create"} onClick={() => changeMode("history")} className={cn(requestButtonClass, mode !== "create" && "border-line-accent bg-accent-muted text-accent")}>Yêu cầu đã gửi</button>
      </div>
      {error && <p ref={errorRef} tabIndex={-1} role="alert" className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">{notice}</p>}
      {mode === "create" && <form onSubmit={submit} className="space-y-4">
        <p className="text-sm leading-relaxed text-fg-2">Chia sẻ chủ đề, sản phẩm hoặc mong muốn cho các bài viết sắp tới. Người phụ trách sẽ xem xét và phản hồi kế hoạch thực hiện.</p>
        <div><label htmlFor="request-content" className="mb-2 block text-sm font-semibold">Nội dung mong muốn <span className="text-fg-3">(bắt buộc)</span></label>
          <textarea id="request-content" name="content" autoComplete="off" required minLength={10} maxLength={3000} rows={6} value={content} onChange={(event) => setContent(event.target.value)} disabled={busy}
            placeholder="Ví dụ: Tập trung giới thiệu sản phẩm mới, dành cho nhóm khách văn phòng…" className={requestInputClass} />
          <p className="mt-1 text-right text-xs tabular-nums text-fg-3">{content.length}/3.000 ký tự</p></div>
        <div><label htmlFor="request-date" className="mb-2 block text-sm font-semibold">Ngày mong muốn <span className="font-normal text-fg-3">(không bắt buộc)</span></label>
          <input id="request-date" name="requestedFor" type="date" min={new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)} value={requestedFor} onChange={(event) => setRequestedFor(event.target.value)} disabled={busy} className={requestInputClass} />
          <p className="mt-1 text-xs text-fg-3">Đây là ngày đề xuất; đội ngũ sẽ xác nhận lịch sau khi tiếp nhận.</p></div>
        <div><label htmlFor="request-references" className="mb-2 block text-sm font-semibold">Liên kết tham khảo <span className="font-normal text-fg-3">(không bắt buộc)</span></label>
          <textarea id="request-references" name="references" autoComplete="off" spellCheck={false} maxLength={1000} rows={3} value={references} onChange={(event) => setReferences(event.target.value)} disabled={busy}
            placeholder="https://…" aria-describedby="request-reference-hint" className={requestInputClass} />
          <p id="request-reference-hint" className="mt-1 text-xs text-fg-3">Tối đa 5 liên kết http/https, mỗi liên kết một dòng. Có thể dùng link sản phẩm hoặc thư mục hình ảnh.</p></div>
        <div className="flex justify-end border-t border-line pt-4"><button type="submit" disabled={busy} className={cn(requestButtonClass, "border-transparent bg-accent text-canvas hover:bg-accent-hover")}>{busy ? "Đang gửi…" : "Xác nhận gửi yêu cầu"}</button></div>
      </form>}
      {mode === "history" && <div aria-busy={loading}>
        {loading ? <p role="status" className="py-8 text-sm text-fg-2">Đang tải yêu cầu…</p> : history?.requests.length ? <ul className="divide-y divide-line">{history.requests.map((request) => <li key={request.id}>
          <button type="button" onClick={() => void showDetail(request.id)} className="w-full rounded-xl p-3 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-accent">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">{request.code}</strong><ContentRequestStatus status={request.status} /></div>
            <p className="mt-2 line-clamp-2 break-words text-sm text-fg-2">{request.content}</p><p className="mt-2 text-xs tabular-nums text-fg-3">{requestTime(request.createdAt)}</p>
          </button></li>)}</ul> : !error && <p className="py-8 text-sm text-fg-2">Bạn chưa gửi yêu cầu nào cho Brand này. Chọn “Gửi yêu cầu mới” để chia sẻ mong muốn.</p>}
        {error && <button type="button" onClick={() => void loadHistory()} className={requestButtonClass}>Thử tải lại</button>}
        {history && <RequestPagination page={page} pageSize={history.pageSize} total={history.total} onPage={setPage} />}
      </div>}
      {mode === "detail" && detail && <div>
        <button type="button" disabled={busy} onClick={() => changeMode("history")} className="mb-5 inline-flex min-h-10 items-center gap-1 text-sm text-fg-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"><ArrowLeft aria-hidden="true" size={16} />Lịch sử yêu cầu</button>
        <ContentRequestDetail request={detail} />
        {detail.status !== "completed" && <form onSubmit={submitReply} className="mt-5 space-y-3 border-t border-line pt-5">
          <label htmlFor="request-reply" className="block text-sm font-semibold">Bổ sung thông tin</label><textarea id="request-reply" name="message" autoComplete="off" required minLength={3} maxLength={2000} rows={3} value={reply} onChange={(event) => setReply(event.target.value)} disabled={busy} className={requestInputClass} />
          <div className="flex flex-wrap items-center justify-between gap-2"><button type="button" disabled={busy} onClick={() => void showDetail(detail.id)} className={requestButtonClass}>Tải lại yêu cầu</button><button type="submit" disabled={busy} className={cn(requestButtonClass, "border-transparent bg-accent text-canvas hover:bg-accent-hover")}>{busy ? "Đang gửi…" : "Gửi bổ sung"}</button></div>
        </form>}
      </div>}
    </dialog>}
  </>;
}
