"use client";

import { CheckCircle2, ChevronLeft, ChevronRight, Loader2, MessageSquareWarning, Pencil, RotateCcw, Save, Send, Trash2, Undo2, X } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { FacebookPostPreview } from "@/components/content/FacebookPostPreview";
import { useToast } from "@/components/ui/ToastProvider";
import { toMediaVariant } from "@/lib/media-url";
import { cn } from "@/lib/utils";
import type { PostContentEdit } from "@/lib/approval-bridge";

export type ReviewAction = "approve" | "request_edit" | "return_post" | "retry_schedule" | "publish_now" | "delete" | "recall";

export type ActionResult = { ok: boolean; message?: string };

function useDialogFocus(active: boolean, ref: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const dialog = ref.current;
    if (!active || !dialog) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const controls = () => Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'))
      .filter((element) => element.getClientRects().length > 0);
    (controls()[0] ?? dialog).focus({ preventScroll: true });
    function trapFocus(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      const elements = controls();
      const first = elements[0] ?? dialog!;
      const last = elements.at(-1) ?? dialog!;
      if (!dialog!.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last) || !elements.length) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
    document.addEventListener("keydown", trapFocus, true);
    return () => {
      document.removeEventListener("keydown", trapFocus, true);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [active, ref]);
}

/**
 * Popup that shows only the post itself, Facebook style, plus the actions the
 * engine allows for the current status. "Yêu cầu sửa" and "approve" each open a
 * second, smaller popup on top; the edit reason is what the revision bot receives.
 */
export function PostReviewModal({
  title,
  code,
  statusLabel,
  editStatus,
  pageName,
  logoUrl,
  timeLabel,
  caption,
  mediaUrls,
  notes,
  scheduleControl,
  actions,
  approveLabel,
  approveHint,
  scheduleDisabledReason,
  readOnlyNote,
  onAction,
  onSave,
  onReload,
  onClose,
  inline = false,
}: {
  title: string;
  code?: string;
  statusLabel: string;
  editStatus?: string;
  pageName: string;
  logoUrl?: string | null;
  timeLabel: string;
  caption: string;
  mediaUrls: string[];
  notes?: ReactNode;
  scheduleControl?: ReactNode;
  actions: ReviewAction[];
  approveLabel: string;
  approveHint: string;
  scheduleDisabledReason?: string;
  readOnlyNote?: string;
  onAction: (action: ReviewAction, feedback?: string) => Promise<ActionResult>;
  onSave?: (edit: PostContentEdit) => Promise<ActionResult>;
  onReload?: () => Promise<boolean>;
  onClose?: () => void;
  inline?: boolean;
}) {
  const [dialog, setDialog] = useState<"none" | "edit" | "approve" | "delete" | "recall" | "return">("none");
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [draft, setDraft] = useState<PostContentEdit | null>(null);
  const editorId = useId();
  const postDialogRef = useRef<HTMLDivElement>(null);
  const actionDialogRef = useRef<HTMLDivElement>(null);
  const toast = useToast();
  useDialogFocus(!inline && dialog === "none" && lightbox === null, postDialogRef);
  useDialogFocus(dialog !== "none" && lightbox === null, actionDialogRef);

  async function saveContent() {
    if (!draft || !onSave || busy) return;
    setBusy(true);
    setError(null);
    const tid = toast.loading("Đang lưu bài viết…");
    try {
      const result = await onSave(draft);
      if (result.ok) {
        setDraft(null);
        toast.update(tid, { type: "success", title: result.message ?? "Đã lưu thay đổi bài viết." });
      } else {
        const msg = result.message ?? "Không lưu được bài viết.";
        setError(msg);
        toast.update(tid, { type: "error", title: "Không lưu được bài viết", description: msg });
      }
    } catch {
      const msg = "Chưa xác nhận được cập nhật. Tải lại bài để kiểm tra trước khi thử lại.";
      setError(msg);
      toast.update(tid, { type: "error", title: "Lỗi lưu bài viết", description: msg });
    } finally { setBusy(false); }
  }

  useEffect(() => {
    if (inline) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [inline]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || busy) return;
      if (lightbox !== null) setLightbox(null);
      else if (dialog !== "none") setDialog("none");
      else if (!inline && !draft) onClose?.();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inline, lightbox, busy, dialog, draft, onClose]);

  function openDialog(next: "edit" | "approve" | "delete" | "recall" | "return") {
    setError(null);
    setDialog(next);
  }

  async function run(action: ReviewAction, feedback?: string) {
    if (busy) return;
    if (scheduleDisabledReason && action === "retry_schedule") {
      setError(scheduleDisabledReason);
      toast.error("Chưa thể xếp lịch đăng", scheduleDisabledReason);
      return;
    }
    const loadingText: Record<ReviewAction, string> = {
      approve: "Đang duyệt bài…",
      request_edit: "Đang gửi yêu cầu sửa…",
      return_post: "Đang trả bài về Admin…",
      retry_schedule: "Đang xếp lịch đăng…",
      publish_now: "Đang đăng bài ngay…",
      delete: "Đang xóa bài…",
      recall: "Đang thu hồi bài…",
    };
    const successText: Record<ReviewAction, string> = {
      approve: "Đã duyệt bài.",
      request_edit: "Đã gửi yêu cầu sửa.",
      return_post: "Đã trả bài về cho Admin.",
      retry_schedule: "Đã xếp lịch đăng.",
      publish_now: "Đã gửi lệnh đăng bài.",
      delete: "Đã xóa bài.",
      recall: "Đã thu hồi bài.",
    };
    setBusy(true);
    setError(null);
    const tid = toast.loading(loadingText[action]);
    try {
      const res = await onAction(action, feedback);
      if (!res.ok) {
        const msg = res.message ?? "Thao tác thất bại.";
        setError(msg);
        toast.update(tid, { type: "error", title: "Thao tác thất bại", description: msg });
      } else {
        setDialog("none");
        setReason("");
        toast.update(tid, { type: "success", title: res.message ?? successText[action] });
      }
    } catch {
      const msg = "Lỗi kết nối máy chủ.";
      setError(msg);
      toast.update(tid, { type: "error", title: "Lỗi kết nối", description: msg });
    } finally {
      setBusy(false);
    }
  }

  const canApprove = actions.includes("approve");
  const canEdit = actions.includes("request_edit");
  const canReturn = actions.includes("return_post");
  const canRetry = actions.includes("retry_schedule");
  const canDelete = actions.includes("delete");
  const canRecall = actions.includes("recall");
  const reasonOk = reason.trim().length >= 3;

  const cardBody = (
    <div
      ref={postDialogRef}
      tabIndex={inline ? undefined : -1}
      role={inline ? undefined : "dialog"}
      aria-modal={inline ? undefined : true}
      aria-label={inline ? undefined : `Xem bài đăng ${title}`}
      onClick={inline ? undefined : (e) => e.stopPropagation()}
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border bg-surface",
        inline
          ? "h-full border-line shadow-sm"
          : "max-h-[94dvh] w-full max-w-xl border-line-strong shadow-2xl",
      )}
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {code && <span className="font-mono text-xs text-fg-3">{code}</span>}
            <span className="rounded-full border border-line-accent bg-accent-muted px-2.5 py-0.5 text-[11px] font-semibold text-accent">
              {statusLabel}
            </span>
          </div>
          <h3 className="mt-1.5 break-words text-[15px] font-semibold leading-snug text-fg sm:text-base">{title}</h3>
        </div>
        {!inline && onClose && (
          <button
            type="button"
            aria-label="Đóng"
            disabled={busy}
            onClick={onClose}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-line text-fg-2 hover:text-fg"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <div
        data-lenis-prevent={inline ? undefined : true}
        className={cn(
          "min-h-0 flex-1 space-y-4 p-3 sm:p-5",
          !inline && "overflow-y-auto overscroll-contain",
        )}
      >
        {draft ? (
          <form id={editorId} onSubmit={(event) => { event.preventDefault(); void saveContent(); }} className="space-y-4">
            <div>
              <label htmlFor={`${editorId}-title`} className="mb-2 block text-sm font-semibold text-fg">Tiêu đề bài viết</label>
              <input id={`${editorId}-title`} autoFocus required maxLength={300} disabled={busy} value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                className="w-full rounded-xl border border-line bg-canvas px-3 py-2.5 text-sm text-fg focus:border-accent focus:outline-none disabled:opacity-50" />
            </div>
            <div>
              <label htmlFor={`${editorId}-caption`} className="mb-2 block text-sm font-semibold text-fg">Nội dung bài viết</label>
              <textarea id={`${editorId}-caption`} data-lenis-prevent required rows={12} maxLength={50000} disabled={busy} value={draft.caption}
                onChange={(event) => setDraft({ ...draft, caption: event.target.value })}
                className="max-h-[55dvh] min-h-40 w-full resize-y rounded-xl border border-line bg-canvas p-3 text-sm leading-relaxed text-fg focus:border-accent focus:outline-none disabled:opacity-50" />
            </div>
            <p className="text-xs text-fg-2">Lưu để cập nhật ngay nội dung và bản xem trước. Hình ảnh và trạng thái duyệt được giữ nguyên.</p>
          </form>
        ) : <FacebookPostPreview
          pageName={pageName}
          logoUrl={logoUrl}
          timeLabel={timeLabel}
          caption={caption}
          mediaUrls={mediaUrls}
          onOpenImage={setLightbox}
        />}
        {notes}
        {!draft && scheduleControl}
        {error && dialog === "none" && (
          <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
            {error}
            {draft && onReload && <button type="button" disabled={busy} onClick={async () => {
              setBusy(true);
              try { if (await onReload()) { setDraft(null); setError(null); } }
              finally { setBusy(false); }
            }} className="mt-2 block min-h-10 rounded-lg border border-line px-3 font-semibold disabled:opacity-50">Bỏ bản sửa và tải lại bài</button>}
          </div>
        )}
      </div>

      <div className="mt-auto grid shrink-0 grid-cols-2 items-center gap-2 border-t border-line bg-elevated/50 px-4 py-3 sm:flex sm:flex-wrap sm:justify-end sm:px-5">
        {draft ? <>
          <button type="button" disabled={busy} onClick={() => { setDraft(null); setError(null); }}
            className="inline-flex h-10 items-center justify-center rounded-xl border border-line px-4 text-xs font-semibold text-fg-2 hover:text-fg disabled:opacity-50">Huỷ sửa</button>
          <button type="submit" form={editorId} disabled={busy || !draft.title.trim() || !draft.caption.trim()}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-bold text-canvas hover:bg-accent-hover disabled:opacity-50">
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
            {busy ? "Đang lưu..." : "Lưu thay đổi"}
          </button>
        </> : <>
        {onSave && <button type="button" disabled={busy} onClick={() => {
          setError(null); setDraft({ title, caption, expected: { title, caption, status: editStatus ?? statusLabel } });
        }} className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-line px-3 text-xs font-semibold text-fg-2 hover:border-line-strong hover:text-fg disabled:opacity-50 sm:px-4">
          <Pencil size={14} aria-hidden="true" />Sửa trực tiếp
        </button>}
        {actions.length === 0 && !onSave ? (
          <p className="col-span-2 text-xs text-fg-3 sm:mr-auto">{readOnlyNote ?? "Bài này không có thao tác nào ở trạng thái hiện tại."}</p>
        ) : (
          <>
            {canRecall && (
              <button
                type="button"
                disabled={busy}
                onClick={() => openDialog("recall")}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-semibold text-rose-400 hover:bg-rose-500/20 disabled:opacity-50 sm:px-4"
              >
                <RotateCcw size={14} />
                Thu hồi
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                disabled={busy}
                onClick={() => openDialog("delete")}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/10 px-3 text-xs font-semibold text-red-400 hover:bg-red-500/20 disabled:opacity-50 sm:px-4"
              >
                <Trash2 size={14} />
                Huỷ bài
              </button>
            )}
            {canRetry && (
              <button
                type="button"
                disabled={busy || Boolean(scheduleDisabledReason)}
                onClick={() => void run("retry_schedule")}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-fg-2 hover:text-fg sm:px-4"
              >
                {busy ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                Xếp lịch đăng
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                disabled={busy}
                onClick={() => openDialog("edit")}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-semibold text-rose-400 hover:bg-rose-500/20 sm:px-4"
              >
                <MessageSquareWarning size={14} />
                Yêu cầu sửa
              </button>
            )}
            {canReturn && (
              <button
                type="button"
                disabled={busy}
                onClick={() => openDialog("return")}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-orange-500/40 bg-orange-500/10 px-3 text-xs font-semibold text-orange-400 hover:bg-orange-500/20 sm:px-4"
              >
                <Undo2 size={14} />
                Trả bài
              </button>
            )}
            {canApprove && (
              <button
                type="button"
                disabled={busy}
                onClick={() => openDialog("approve")}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-xs font-bold text-canvas hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45 sm:px-5"
              >
                <Send size={14} />
                {approveLabel}
              </button>
            )}
          </>
        )}
        </>}
      </div>
      {canRetry && scheduleDisabledReason && (
        <div className="border-t border-line bg-amber-500/5 px-4 py-2 text-right text-[11px] text-amber-300 sm:px-5">
          {scheduleDisabledReason}
        </div>
      )}
    </div>
  );

  return (
    <>
      {inline ? (
        cardBody
      ) : (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-4"
        >
          {cardBody}
        </div>
      )}

      {dialog !== "none" && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4"
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          <div
            ref={actionDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={dialog === "recall" ? "Xác nhận thu hồi bài" : dialog === "delete" ? "Xác nhận huỷ và xoá bài" : dialog === "edit" ? "Lý do yêu cầu sửa" : dialog === "return" ? "Lý do trả bài" : "Xác nhận duyệt bài"}
            data-lenis-prevent
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border bg-surface p-5 shadow-2xl",
              dialog !== "approve" ? "border-rose-500/40" : "border-line-accent",
            )}
          >
            <div className="flex items-start gap-3">
              <div
                className={cn(
                  "flex size-10 shrink-0 items-center justify-center rounded-xl",
                  dialog !== "approve" ? "bg-rose-500/15 text-rose-300" : "bg-accent-muted text-accent",
                )}
              >
                {dialog === "recall" ? <RotateCcw size={18} /> : dialog === "delete" ? <Trash2 size={18} /> : dialog === "edit" ? <MessageSquareWarning size={18} /> : dialog === "return" ? <Undo2 size={18} /> : <CheckCircle2 size={18} />}
              </div>
              <div className="min-w-0">
                <h4 className="text-base font-semibold text-fg">
                  {dialog === "recall" ? "Thu hồi bài về Chờ duyệt?" : dialog === "delete" ? "Huỷ và xoá bài viết?" : dialog === "edit" ? "Yêu cầu sửa bài" : dialog === "return" ? "Trả bài về cho Admin" : approveLabel}
                </h4>
                <p className="mt-0.5 line-clamp-2 text-xs text-fg-3">{title}</p>
              </div>
            </div>

            {dialog === "recall" && (
              <p className="mt-4 text-sm leading-relaxed text-fg-2">
                {statusLabel === "Chờ khách duyệt"
                  ? "Bài sẽ được rút khỏi danh sách khách duyệt và quay về Chờ duyệt để kiểm tra lại. Lịch đăng dự kiến sẽ được xoá."
                  : "Bài sẽ quay về Chờ duyệt. Lịch đăng sẽ bị huỷ; nếu bài đã đăng, bài đó sẽ bị gỡ khỏi Fanpage."}
              </p>
            )}
            {dialog === "edit" || dialog === "recall" || dialog === "return" ? (
              <div className="mt-4 space-y-2">
                <label htmlFor={reasonId} className="block text-xs font-semibold text-fg">
                  {dialog === "recall" ? "Lý do thu hồi" : dialog === "return" ? "Lý do trả bài" : "Lý do yêu cầu sửa"} <span className="text-rose-300">*</span>
                </label>
                <textarea
                  id={reasonId}
                  rows={5}
                  autoFocus
                  maxLength={1500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Ví dụ: Đổi tiêu đề ngắn hơn, bỏ hashtag cuối, ảnh 2 thay bằng ảnh sản phẩm thật..."
                  className="w-full resize-none rounded-xl border border-line bg-canvas p-3 text-sm text-fg focus:border-rose-400 focus:outline-none"
                />
                <div className="flex justify-between text-[11px] text-fg-3">
                  <span>{dialog === "recall" ? "Lý do sẽ được lưu vào lịch sử bài viết." : dialog === "return" ? "Admin sẽ thấy lý do này. Bài bị gỡ khỏi lịch đăng và quay về Admin xử lý." : "Bot sửa bài nhận nguyên văn nội dung này."}</span>
                  <span>{reason.trim().length}/1500</span>
                </div>
              </div>
            ) : (
              <p className="mt-4 text-sm leading-relaxed text-fg-2">
                {dialog === "delete"
                  ? "Bài viết sẽ bị xoá vĩnh viễn khỏi hệ thống duyệt bài. Lịch đăng của bài (nếu có) cũng sẽ được huỷ. Thao tác này không thể hoàn tác."
                  : approveHint}
              </p>
            )}

            {error && (
              <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
                {error}
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                autoFocus={dialog === "delete"}
                disabled={busy}
                onClick={() => setDialog("none")}
                className="h-10 rounded-xl border border-line px-4 text-xs font-medium text-fg-2 hover:text-fg"
              >
                {dialog === "delete" ? "Giữ lại bài" : "Huỷ"}
              </button>
              {dialog === "recall" ? (
                <button
                  type="button"
                  disabled={busy || !reasonOk}
                  onClick={() => void run("recall", reason.trim())}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-red-600 px-5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                >
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                  {busy ? "Đang thu hồi..." : "Xác nhận thu hồi"}
                </button>
              ) : dialog === "delete" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run("delete")}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-red-600 px-5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                >
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                  {busy ? "Đang xoá..." : "Xác nhận xoá bài"}
                </button>
              ) : dialog === "return" ? (
                <button
                  type="button"
                  disabled={busy || !reasonOk}
                  onClick={() => void run("return_post", reason.trim())}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-orange-500 px-5 text-xs font-semibold text-white hover:bg-orange-400 disabled:opacity-50"
                >
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <Undo2 size={14} />}
                  Xác nhận trả bài
                </button>
              ) : dialog === "edit" ? (
                <button
                  type="button"
                  disabled={busy || !reasonOk}
                  onClick={() => void run("request_edit", reason.trim())}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-rose-500 px-5 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
                >
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                  Gửi yêu cầu sửa
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run("approve")}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-5 text-xs font-bold text-canvas hover:bg-accent-hover disabled:opacity-60"
                >
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  Xác nhận
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {lightbox !== null && mediaUrls.length > 0 && (
        <LightboxGallery urls={mediaUrls} initialIndex={lightbox} onClose={() => setLightbox(null)} />
      )}
    </>
  );
}

function LightboxGallery({ urls, initialIndex, onClose }: { urls: string[]; initialIndex: number; onClose: () => void }) {
  const [index, setIndex] = useState(initialIndex);
  const dialogRef = useRef<HTMLDivElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const activeIndex = Math.min(Math.max(index, 0), urls.length - 1);
  const hasPrevious = activeIndex > 0;
  const hasNext = activeIndex < urls.length - 1;
  const multiple = urls.length > 1;
  useDialogFocus(true, dialogRef);

  useEffect(() => {
    const previous = document.body.style.overflow;
    if (previous === "hidden") return;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, []);

  function navigate(direction: -1 | 1) {
    touchStart.current = null;
    setIndex(Math.min(Math.max(activeIndex + direction, 0), urls.length - 1));
  }

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Xem ảnh phóng to"
      tabIndex={-1}
      data-lenis-prevent
      className="fixed inset-0 z-[70] flex h-dvh flex-col gap-3 bg-black/95 p-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] [padding-top:max(0.75rem,env(safe-area-inset-top))] sm:p-4"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          event.stopPropagation();
          navigate(event.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 text-white">
        <span className="text-sm font-semibold">Ảnh bài viết</span>
        <button type="button" aria-label="Đóng ảnh" onClick={onClose} className="flex size-11 items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-accent"><X size={20} aria-hidden="true" /></button>
      </div>
      <div
        className="min-h-0 flex-1 [touch-action:pan-y_pinch-zoom]"
        onTouchStart={(event) => {
          const touch = event.touches[0];
          touchStart.current = multiple && event.touches.length === 1 && (window.visualViewport?.scale ?? 1) <= 1
            ? { x: touch.clientX, y: touch.clientY }
            : null;
        }}
        onTouchMove={(event) => {
          if (event.touches.length !== 1) touchStart.current = null;
        }}
        onTouchCancel={() => { touchStart.current = null; }}
        onTouchEnd={(event) => {
          const start = touchStart.current;
          touchStart.current = null;
          const touch = event.changedTouches[0];
          if (!start || !touch || event.touches.length > 0 || (window.visualViewport?.scale ?? 1) > 1) return;
          const dx = touch.clientX - start.x;
          const dy = touch.clientY - start.y;
          if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.25) navigate(dx < 0 ? 1 : -1);
        }}
      >
        <LightboxImage key={`${activeIndex}:${urls[activeIndex]}`} url={urls[activeIndex]} alt={`Ảnh ${activeIndex + 1} trên ${urls.length}`} />
      </div>
      <div className="mx-auto flex w-full max-w-md shrink-0 items-center justify-between gap-2 text-white">
        {multiple && <button type="button" aria-label="Ảnh trước" disabled={!hasPrevious} onClick={() => navigate(-1)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-white/10 px-4 text-sm font-semibold hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-35"><ChevronLeft size={20} aria-hidden="true" />Trước</button>}
        <span role="status" aria-live="polite" aria-atomic="true" className={cn("text-center text-sm tabular-nums", !multiple && "flex-1")}>
          Ảnh {activeIndex + 1} / {urls.length}
        </span>
        {multiple && <button type="button" aria-label="Ảnh sau" disabled={!hasNext} onClick={() => navigate(1)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-white/10 px-4 text-sm font-semibold hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-35">Sau<ChevronRight size={20} aria-hidden="true" /></button>}
      </div>
    </div>
  );
}

function LightboxImage({ url, alt }: { url: string; alt: string }) {
  const [fullLoaded, setFullLoaded] = useState(false);
  const [fullFailed, setFullFailed] = useState(false);
  const previewUrl = toMediaVariant(url, "preview");

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
      {!fullLoaded && previewUrl !== url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={previewUrl} alt="" aria-hidden="true" draggable={false} className="absolute inset-0 m-auto max-h-full max-w-full rounded-xl object-contain opacity-80" />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={(el) => {
          if (el?.complete && el.naturalWidth > 0 && !fullLoaded) setFullLoaded(true);
        }}
        src={url}
        alt={alt}
        draggable={false}
        decoding="async"
        onLoad={() => setFullLoaded(true)}
        onError={() => setFullFailed(true)}
        className={cn(
          "absolute inset-0 m-auto max-h-full max-w-full rounded-xl object-contain transition-opacity duration-200",
          !fullLoaded && previewUrl !== url ? "opacity-0" : "opacity-100",
        )}
      />
      {!fullLoaded && (
        <span role="status" className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-center text-xs text-white">
          {fullFailed ? "Không tải được ảnh gốc." : "Đang tải ảnh gốc…"}
        </span>
      )}
    </div>
  );
}
