"use client";

import { Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ReviewContentStudioButton } from "./ReviewContentStudioButton";

type Props = { customerId: string; brandName?: string; onChanged: () => Promise<void>; studioEnabled?: boolean };
type ActiveRequest = {
  id: string; requestedCount: number; status: "submitting" | "queued"; jobId: string;
  createdAt: string; created: number; needsReconciliation: boolean; lastError: string;
};
type Progress = { creating: number; created: number; activeRequest: ActiveRequest | null; canResolve: boolean };
type GenerationRequest = { requestId: string; customerId: string; count: number; note: string };

export function CreateContentButton(props: Props) {
  if(props.studioEnabled)return <ReviewContentStudioButton key={props.customerId} customerId={props.customerId} brandName={props.brandName} onChanged={props.onChanged}/>;
  return <BrandContentCreator key={props.customerId} {...props} />;
}

function BrandContentCreator({ customerId, brandName, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(1);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [progress, setProgress] = useState<Progress>({ creating: 0, created: 0, activeRequest: null, canResolve: false });
  const [progressLoaded, setProgressLoaded] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [resolutionReason, setResolutionReason] = useState("");
  const [acknowledgeStopped, setAcknowledgeStopped] = useState(false);
  const [error, setError] = useState("");
  const [progressError, setProgressError] = useState("");
  const [message, setMessage] = useState("");
  const progressRef = useRef<Progress | null>(null);
  const requestRef = useRef<GenerationRequest | null>(null);
  const onChangedRef = useRef(onChanged);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const refreshVersion = useRef(0);
  useEffect(() => { onChangedRef.current = onChanged; }, [onChanged]);

  const refreshProgress = useCallback(async () => {
    const version = ++refreshVersion.current;
    const trackedId = requestRef.current?.requestId;
    setChecking(true);
    try {
      const response = await fetch(`/api/review/content-generation?customerId=${encodeURIComponent(customerId)}${trackedId ? `&requestId=${encodeURIComponent(trackedId)}` : ""}`, { cache: "no-store" });
      const data = await response.json();
      if (version !== refreshVersion.current) return;
      if (!response.ok || !data.ok) throw new Error(data.message ?? "Chưa tải được tiến độ tạo bài.");
      const next: Progress = { creating: Number(data.creating) || 0, created: Number(data.created) || 0,
        activeRequest: data.activeRequest ?? null, canResolve: data.canResolve === true };
      const arrived = progressRef.current !== null && next.created > progressRef.current.created;
      if (next.activeRequest?.id !== progressRef.current?.activeRequest?.id ||
          next.activeRequest?.status !== progressRef.current?.activeRequest?.status ||
          next.activeRequest?.jobId !== progressRef.current?.activeRequest?.jobId) {
        setResolutionReason(""); setAcknowledgeStopped(false);
      }
      progressRef.current = next;
      setProgress(next);
      setProgressLoaded(true);
      setProgressError("");
      if (trackedId && requestRef.current?.requestId === trackedId && data.knownRequest?.id === trackedId &&
          (data.knownRequest.status === "completed" || data.knownRequest.status === "failed")) {
        requestRef.current = null;
        setUnconfirmed(false);
      }
      if (arrived) await onChangedRef.current();
    } catch (failure) {
      if (version === refreshVersion.current) setProgressError(failure instanceof Error ? failure.message : "Chưa tải được tiến độ tạo bài.");
    } finally {
      if (version === refreshVersion.current) setChecking(false);
    }
  }, [customerId]);

  useEffect(() => {
    void refreshProgress();
    return () => { refreshVersion.current += 1; };
  }, [refreshProgress]);
  useEffect(() => {
    if (!progress.creating && !unconfirmed) return;
    const timer = window.setInterval(() => { void refreshProgress(); }, 12_000);
    return () => window.clearInterval(timer);
  }, [progress.creating, unconfirmed, refreshProgress]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [open]);

  const activeRequest = progress.activeRequest;
  const creationBlocked = !progressLoaded || unconfirmed || activeRequest !== null || progress.creating > 0;

  async function createContent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || checking || creationBlocked || !Number.isInteger(count) || count < 1 || count > 30) return;
    const trimmedNote = note.trim();
    if (!requestRef.current || requestRef.current.count !== count || requestRef.current.note !== trimmedNote) {
      requestRef.current = { requestId: crypto.randomUUID(), customerId, count, note: trimmedNote };
    }
    setBusy(true); setUnconfirmed(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/review/content-generation", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(requestRef.current),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        if (data.retryable === true || response.status === 401 || response.status === 403) requestRef.current = null;
        else setUnconfirmed(true);
        throw new Error(data.message ?? "Chưa xác nhận được yêu cầu tạo bài. Kiểm tra tiến độ trước khi thử lại.");
      }
      setMessage(data.message ?? "Đã giao việc cho Cộng sự Sản xuất Content.");
      setOpen(false); setNote(""); setCount(1);
      await Promise.all([refreshProgress(), onChangedRef.current()]);
    } catch (failure) {
      setUnconfirmed(requestRef.current !== null);
      setError(failure instanceof Error ? failure.message : "Chưa xác nhận được kết quả. Kiểm tra tiến độ trước khi thử lại.");
      await refreshProgress();
    } finally { setBusy(false); }
  }

  async function resolveStopped() {
    if (busy || !activeRequest || !progress.canResolve || !activeRequest.needsReconciliation ||
        !acknowledgeStopped || resolutionReason.trim().length < 10) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/review/content-generation", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resolve_stopped", customerId, requestId: activeRequest.id,
          expectedStatus: activeRequest.status, expectedJobId: activeRequest.jobId,
          reason: resolutionReason.trim(), acknowledgeStopped: true }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message ?? "Chưa lưu được kết quả đối soát. Hãy kiểm tra tiến độ.");
      if (requestRef.current?.requestId === activeRequest.id) {
        requestRef.current = null;
        setUnconfirmed(false);
      }
      setResolutionReason(""); setAcknowledgeStopped(false);
      setMessage(data.message ?? "Đã lưu đối soát. Có thể tạo một đợt mới.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Chưa xác nhận được kết quả đối soát. Hãy kiểm tra tiến độ.");
    } finally {
      await refreshProgress();
      setBusy(false);
    }
  }

  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}
      className="inline-flex min-h-10 w-full flex-col items-center justify-center gap-1 rounded-xl border border-line-accent bg-accent-muted px-3.5 py-2 text-xs font-semibold text-accent hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
      <span className="inline-flex items-center gap-2"><Sparkles size={14} aria-hidden="true" />Tạo bài</span>
      <span className="text-[10px] font-normal tabular-nums text-fg-2">{progressLoaded ? `Đang tạo ${progress.creating} · Đã xong ${progress.created}` : "Đang tải tiến độ…"}</span>
    </button>
    <dialog ref={dialogRef} aria-label={`Tạo bài cho ${brandName ?? "Brand"}`}
      onCancel={(event) => { event.preventDefault(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),34rem)] overflow-y-auto rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/70">
      <form onSubmit={createContent} className="space-y-4 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div><h2 className="text-lg font-bold">Tạo bài · {brandName ?? "Brand"}</h2>
            <p className="mt-1 text-xs leading-relaxed text-fg-2">Giao việc cho Cộng sự Sản xuất Content. Bài mới sẽ xuất hiện để duyệt khi Javis đồng bộ xong.</p></div>
          <button type="button" disabled={busy} onClick={() => setOpen(false)} aria-label="Đóng cửa sổ tạo bài"
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-line text-fg-2 hover:text-fg disabled:opacity-50"><X size={16} aria-hidden="true" /></button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas p-3">
          <p role="status" className="text-xs tabular-nums text-fg-2">Đang tạo: <strong className="text-fg">{progress.creating}</strong> · Đã tạo xong: <strong className="text-fg">{progress.created}</strong></p>
          <button type="button" disabled={checking || busy} onClick={() => { setError(""); void refreshProgress(); }}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-xs text-fg-2 hover:text-fg disabled:opacity-50">
            <RefreshCw size={14} aria-hidden="true" className={checking ? "animate-spin" : undefined} />Kiểm tra tiến độ
          </button>
        </div>
        {!progressLoaded && <p role="status" className="text-sm leading-relaxed text-fg-2">Cần tải được tiến độ trước khi giao đợt tạo bài mới.</p>}
        {activeRequest && <section aria-label="Yêu cầu tạo bài hiện tại" className="space-y-3 border-y border-line py-4">
          <p className="text-sm font-semibold">{activeRequest.status === "submitting" ? "Đang chờ Javis xác nhận" : "Javis đã nhận yêu cầu"}</p>
          <p className="text-sm leading-relaxed text-fg-2">Đã nhận {activeRequest.created}/{activeRequest.requestedCount} bài của đợt này. Giữ yêu cầu hiện tại đến khi hoàn tất hoặc được Admin đối soát.</p>
          <dl className="space-y-1 break-words text-xs text-fg-2">
            <div><dt className="inline">Mã yêu cầu: </dt><dd className="inline font-mono text-fg">{activeRequest.id}</dd></div>
            <div><dt className="inline">Mã công việc Javis: </dt><dd className="inline font-mono text-fg">{activeRequest.jobId || "Chưa có xác nhận"}</dd></div>
          </dl>
          {activeRequest.lastError && <p className="text-sm leading-relaxed text-amber-300">{activeRequest.lastError}</p>}
          {activeRequest.needsReconciliation && (progress.canResolve ? <fieldset disabled={busy} className="space-y-3">
            <legend className="mb-2 text-sm font-semibold">Đối soát công việc cũ</legend>
            <p className="text-sm leading-relaxed text-fg-2">Kiểm tra trên Javis và dừng công việc cũ, hoặc xác minh Javis chưa nhận việc, trước khi mở đợt mới.</p>
            <label className="block text-sm font-medium">Lý do đối soát
              <textarea rows={3} minLength={10} maxLength={1500} value={resolutionReason} onChange={(event) => setResolutionReason(event.target.value)}
                placeholder="Ghi kết quả kiểm tra công việc cũ trên Javis…"
                className="mt-1.5 w-full resize-y rounded-xl border border-line bg-canvas px-3 py-2.5 text-base text-fg placeholder:text-fg-3 focus:border-accent focus:outline-none disabled:opacity-50" />
              <span className="mt-1 block text-xs font-normal text-fg-2">Tối thiểu 10 ký tự. Kết quả được ghi vào nhật ký hoạt động.</span>
            </label>
            <label className="flex items-start gap-2 text-sm leading-relaxed text-fg-2">
              <input type="checkbox" checked={acknowledgeStopped} onChange={(event) => setAcknowledgeStopped(event.target.checked)} className="mt-1 size-4 shrink-0 accent-accent" />
              <span>Tôi đã kiểm tra và xác nhận công việc cũ đã dừng hoặc chưa được Javis tiếp nhận.</span>
            </label>
            <button type="button" disabled={busy || checking || !acknowledgeStopped || resolutionReason.trim().length < 10} onClick={() => void resolveStopped()}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-amber-500/40 px-3 text-sm font-semibold text-amber-300 disabled:opacity-50">
              {busy && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}Lưu đối soát, mở đợt mới
            </button>
          </fieldset> : <p className="text-sm leading-relaxed text-fg-2">Nếu tiến độ bị dừng, gửi mã yêu cầu và mã công việc cho Admin để đối soát.</p>)}
        </section>}
        {unconfirmed && !activeRequest && <p className="text-sm leading-relaxed text-amber-300">Chưa xác nhận được đợt vừa gửi. Kiểm tra tiến độ trước khi giao thêm việc.</p>}
        <label className="block text-sm font-medium">Số lượng bài
          <input type="number" min={1} max={30} step={1} required value={count} disabled={busy || checking || creationBlocked}
            onChange={(event) => setCount(Math.max(1, Math.min(30, Number(event.target.value) || 1)))}
            className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-fg focus:border-accent focus:outline-none disabled:opacity-50" />
          <span className="mt-1 block text-xs font-normal text-fg-3">Tạo từ 1 đến 30 bài trong một lượt.</span>
        </label>
        <label className="block text-sm font-medium">Prompt hoặc ghi chú thêm
          <textarea rows={5} maxLength={2_000} value={note} disabled={busy || checking || creationBlocked} onChange={(event) => setNote(event.target.value)}
            placeholder="Ví dụ: ưu tiên sản phẩm mới, giọng gần gũi, tránh nhắc giá…"
            className="mt-1.5 w-full resize-y rounded-xl border border-line bg-canvas px-3 py-2.5 text-sm text-fg placeholder:text-fg-3 focus:border-accent focus:outline-none disabled:opacity-50" />
          <span className="mt-1 block text-right text-xs font-normal tabular-nums text-fg-3">{note.length}/2000</span>
        </label>
        {(error || progressError) && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">{error || progressError}</p>}
        {message && <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">{message}</p>}
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" disabled={busy} onClick={() => setOpen(false)} className="min-h-10 rounded-lg border border-line px-4 text-xs font-semibold text-fg-2 disabled:opacity-50">Hủy</button>
          <button type="submit" disabled={busy || checking || creationBlocked}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-accent px-4 text-xs font-bold text-canvas disabled:opacity-50">
            {busy ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Sparkles size={14} aria-hidden="true" />}{busy ? "Đang giao việc…" : "Giao tạo bài"}
          </button>
        </div>
      </form>
    </dialog>
  </>;
}
