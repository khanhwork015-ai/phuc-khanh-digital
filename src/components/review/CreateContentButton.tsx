"use client";

import { Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ReviewContentStudioButton } from "./ReviewContentStudioButton";

type Props = { customerId: string; brandName?: string; onChanged: () => Promise<void>; studioEnabled?:boolean };
type Progress = { creating: number; created: number };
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
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<Progress>({ creating: 0, created: 0 });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const progressRef = useRef<Progress | null>(null);
  const requestRef = useRef<GenerationRequest | null>(null);
  const onChangedRef = useRef(onChanged);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const refreshVersion = useRef(0);
  useEffect(() => { onChangedRef.current = onChanged; }, [onChanged]);

  const refreshProgress = useCallback(async () => {
    const version = ++refreshVersion.current;
    setChecking(true);
    try {
      const response = await fetch(`/api/review/content-generation?customerId=${encodeURIComponent(customerId)}`, { cache: "no-store" });
      const data = await response.json();
      if (version !== refreshVersion.current) return;
      if (!response.ok || !data.ok) throw new Error(data.message ?? "Chưa tải được tiến độ tạo bài.");
      const next = { creating: Number(data.creating) || 0, created: Number(data.created) || 0 };
      const arrived = progressRef.current !== null && next.created > progressRef.current.created;
      progressRef.current = next;
      setProgress(next);
      setError("");
      if (arrived) await onChangedRef.current();
    } catch (failure) {
      if (version === refreshVersion.current) setError(failure instanceof Error ? failure.message : "Chưa tải được tiến độ tạo bài.");
    } finally {
      if (version === refreshVersion.current) setChecking(false);
    }
  }, [customerId]);

  useEffect(() => {
    void refreshProgress();
    return () => { refreshVersion.current += 1; };
  }, [refreshProgress]);
  useEffect(() => {
    if (!progress.creating) return;
    const timer = window.setInterval(() => { void refreshProgress(); }, 12_000);
    return () => window.clearInterval(timer);
  }, [progress.creating, refreshProgress]);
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

  async function createContent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || progress.creating || !Number.isInteger(count) || count < 1 || count > 30) return;
    const trimmedNote = note.trim();
    if (!requestRef.current || requestRef.current.count !== count || requestRef.current.note !== trimmedNote) {
      requestRef.current = { requestId: crypto.randomUUID(), customerId, count, note: trimmedNote };
    }
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/review/content-generation", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(requestRef.current),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        if (data.retryable) requestRef.current = null;
        throw new Error(data.message ?? "Chưa xác nhận được yêu cầu tạo bài. Kiểm tra tiến độ trước khi thử lại.");
      }
      requestRef.current = null;
      setMessage(data.message ?? "Đã giao việc cho Cộng sự Sản xuất Content.");
      setOpen(false); setNote(""); setCount(1);
      await Promise.all([refreshProgress(), onChangedRef.current()]);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Chưa xác nhận được kết quả. Kiểm tra tiến độ trước khi thử lại.");
    } finally { setBusy(false); }
  }

  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}
      className="inline-flex min-h-10 w-full flex-col items-center justify-center gap-1 rounded-xl border border-line-accent bg-accent-muted px-3.5 py-2 text-xs font-semibold text-accent hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
      <span className="inline-flex items-center gap-2"><Sparkles size={14} aria-hidden="true" />Tạo bài</span>
      <span className="text-[10px] font-normal tabular-nums text-fg-2">Đang tạo {progress.creating} · Đã xong {progress.created}</span>
    </button>
    <dialog ref={dialogRef} aria-label={`Tạo bài cho ${brandName ?? "Brand"}`}
      onCancel={(event) => { event.preventDefault(); if (!busy) setOpen(false); }}
      onClick={(event) => { if (event.target === event.currentTarget && !busy) setOpen(false); }}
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
          <button type="button" disabled={checking || busy} onClick={() => void refreshProgress()}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-xs text-fg-2 hover:text-fg disabled:opacity-50">
            <RefreshCw size={14} aria-hidden="true" className={checking ? "animate-spin" : undefined} />Kiểm tra tiến độ
          </button>
        </div>
        {progress.creating > 0 && <p className="text-xs leading-relaxed text-fg-2">Brand đang có bài được tạo. Chờ đợt hiện tại đồng bộ xong trước khi gửi yêu cầu mới.</p>}
        <label className="block text-sm font-medium">Số lượng bài
          <input type="number" min={1} max={30} step={1} required value={count} disabled={busy || progress.creating > 0}
            onChange={(event) => setCount(Math.max(1, Math.min(30, Number(event.target.value) || 1)))}
            className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-fg focus:border-accent focus:outline-none disabled:opacity-50" />
          <span className="mt-1 block text-xs font-normal text-fg-3">Tạo từ 1 đến 30 bài trong một lượt.</span>
        </label>
        <label className="block text-sm font-medium">Prompt hoặc ghi chú thêm
          <textarea rows={5} maxLength={2_000} value={note} disabled={busy || progress.creating > 0} onChange={(event) => setNote(event.target.value)}
            placeholder="Ví dụ: ưu tiên sản phẩm mới, giọng gần gũi, tránh nhắc giá…"
            className="mt-1.5 w-full resize-y rounded-xl border border-line bg-canvas px-3 py-2.5 text-sm text-fg placeholder:text-fg-3 focus:border-accent focus:outline-none disabled:opacity-50" />
          <span className="mt-1 block text-right text-xs font-normal tabular-nums text-fg-3">{note.length}/2000</span>
        </label>
        {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>}
        {message && <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">{message}</p>}
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" disabled={busy} onClick={() => setOpen(false)} className="min-h-10 rounded-lg border border-line px-4 text-xs font-semibold text-fg-2 disabled:opacity-50">Hủy</button>
          <button type="submit" disabled={busy || progress.creating > 0}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-accent px-4 text-xs font-bold text-canvas disabled:opacity-50">
            {busy ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Sparkles size={14} aria-hidden="true" />}{busy ? "Đang giao việc…" : "Giao tạo bài"}
          </button>
        </div>
      </form>
    </dialog>
  </>;
}
