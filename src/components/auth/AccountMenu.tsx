"use client";

import { KeyRound, Lock, Loader2, Menu, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

type Mode = "password" | "pin";

const inputClass = "h-11 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-fg outline-none focus:border-line-accent";

/** Nút "Đổi mật khẩu" / "Đổi mã PIN" trên header. Màn nhỏ gom vào một nút 3 gạch. */
export function AccountMenu({ pinAvailable, variant = "header" }: { pinAvailable: boolean; variant?: "header" | "list" }) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent | TouchEvent) => { if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenuOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("mousedown", onDown); document.addEventListener("touchstart", onDown); document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("touchstart", onDown); document.removeEventListener("keydown", onKey); };
  }, [menuOpen]);

  const items: Array<{ mode: Mode; label: string; icon: typeof Lock }> = [
    { mode: "password", label: "Đổi mật khẩu", icon: Lock },
    ...(pinAvailable ? [{ mode: "pin" as const, label: "Đổi mã PIN", icon: KeyRound }] : []),
  ];
  const open = (m: Mode) => { setMenuOpen(false); setMode(m); };

  return <>
    {variant === "list" ? <div className="space-y-2">
      {items.map(({ mode: m, label, icon: Icon }) => <button key={m} type="button" onClick={() => open(m)}
        className="flex w-full items-center justify-between rounded-xl border border-line bg-canvas/80 px-3.5 py-2.5 text-xs font-medium text-fg-2 transition-colors hover:border-line-strong hover:text-fg">
        <span>{label}</span><Icon size={14} aria-hidden="true" /></button>)}
    </div> : <div ref={wrapRef} className="relative">
      <div className="hidden items-center gap-2 sm:flex">
        {items.map(({ mode: m, label, icon: Icon }) => <button key={m} type="button" onClick={() => open(m)} title={label}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-line-strong bg-elevated text-fg hover:border-line-accent px-3 text-xs font-medium transition-colors"><Icon size={16} aria-hidden="true" />{label}</button>)}
      </div>
      <button type="button" onClick={() => setMenuOpen((v) => !v)} aria-label="Mở menu tài khoản" aria-expanded={menuOpen} aria-haspopup="menu"
        className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-line-strong bg-elevated text-fg hover:border-line-accent transition-colors sm:hidden"><Menu size={18} aria-hidden="true" /></button>
      {menuOpen && <div role="menu" className="absolute right-0 top-12 z-40 w-56 rounded-2xl border border-line bg-surface p-1.5 shadow-xl sm:hidden">
        {items.map(({ mode: m, label, icon: Icon }) => <button key={m} type="button" role="menuitem" onClick={() => open(m)}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-3 text-left text-sm text-fg hover:bg-elevated"><Icon size={16} aria-hidden="true" />{label}</button>)}
      </div>}
    </div>}
    {mode && <ChangeDialog mode={mode} onClose={() => setMode(null)} />}
  </>;
}

function ChangeDialog({ mode, onClose }: { mode: Mode; onClose: () => void }) {
  const titleId = useId();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const isPin = mode === "pin";
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 4);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (next !== confirm) { setError(isPin ? "Mã PIN mới và phần nhập lại không khớp." : "Mật khẩu mới và phần nhập lại không khớp."); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/account", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isPin ? { action: "pin", currentPin: current, newPin: next } : { action: "password", currentPassword: current, newPassword: next }) });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (!res.ok || !data.ok) { setError(data.message ?? "Không thể cập nhật. Vui lòng thử lại."); return; }
      setDone(true);
    } catch { setError("Không kết nối được máy chủ. Vui lòng thử lại."); } finally { setBusy(false); }
  }

  const pinProps = isPin ? { inputMode: "numeric" as const, pattern: "\\d{4}", maxLength: 4, autoComplete: "off" } : {};
  const set = (fn: (v: string) => void) => (e: { target: { value: string } }) => fn(isPin ? digits(e.target.value) : e.target.value);
  return <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="max-h-dvh w-full max-w-sm overflow-y-auto rounded-t-3xl border border-line bg-surface p-5 shadow-2xl sm:rounded-3xl">
      <div className="mb-4 flex items-center justify-between">
        <h2 id={titleId} className="text-base font-semibold text-fg">{isPin ? "Đổi mã PIN" : "Đổi mật khẩu"}</h2>
        <button type="button" onClick={onClose} disabled={busy} aria-label="Đóng" className="inline-flex size-9 items-center justify-center rounded-lg text-fg-3 hover:bg-elevated hover:text-fg"><X size={16} aria-hidden="true" /></button>
      </div>
      {done ? <div className="space-y-4">
        <p className="text-sm text-fg-2">{isPin ? "Đã đổi mã PIN. Các thiết bị khác sẽ cần nhập lại PIN mới." : "Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất, thiết bị này vẫn giữ đăng nhập."}</p>
        <button type="button" onClick={onClose} className="h-11 w-full rounded-xl bg-accent text-sm font-semibold text-canvas">Xong</button>
      </div> : <form onSubmit={submit} className="space-y-3">
        <label className="block space-y-1.5"><span className="text-xs text-fg-2">{isPin ? "Mã PIN hiện tại" : "Mật khẩu hiện tại"}</span>
          <input className={inputClass} type="password" required autoFocus value={current} onChange={set(setCurrent)} autoComplete={isPin ? "off" : "current-password"} {...pinProps} /></label>
        <label className="block space-y-1.5"><span className="text-xs text-fg-2">{isPin ? "Mã PIN mới (4 số)" : "Mật khẩu mới (tối thiểu 8 ký tự)"}</span>
          <input className={inputClass} type="password" required minLength={isPin ? 4 : 8} value={next} onChange={set(setNext)} {...(isPin ? pinProps : { autoComplete: "new-password" })} /></label>
        <label className="block space-y-1.5"><span className="text-xs text-fg-2">{isPin ? "Nhập lại mã PIN mới" : "Nhập lại mật khẩu mới"}</span>
          <input className={inputClass} type="password" required value={confirm} onChange={set(setConfirm)} {...(isPin ? pinProps : { autoComplete: "new-password" })} /></label>
        {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">{error}</p>}
        <button type="submit" disabled={busy} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent text-sm font-semibold text-canvas disabled:opacity-60">
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}{busy ? "Đang lưu..." : "Lưu thay đổi"}</button>
      </form>}
    </div>
  </div>;
}
