"use client";

import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type ToastType = "loading" | "success" | "error" | "info";

export type ToastItem = {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
};

type ToastPatch = {
  type: ToastType;
  title: string;
  description?: string;
};

type ToastContextValue = {
  loading: (title: string, description?: string) => string;
  success: (title: string, description?: string) => string;
  error: (title: string, description?: string) => string;
  info: (title: string, description?: string) => string;
  update: (id: string, patch: ToastPatch) => void;
  dismiss: (id: string) => void;
};

const noop = () => "";
const fallbackToast: ToastContextValue = {
  loading: noop,
  success: noop,
  error: noop,
  info: noop,
  update: () => {},
  dismiss: () => {},
};

const ToastContext = createContext<ToastContextValue>(fallbackToast);

const DURATION_MS: Record<ToastType, number | null> = {
  loading: null,
  success: 4000,
  info: 4000,
  error: 6500,
};

function createToastId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const viewportRef = useRef<HTMLDivElement>(null);

  const clearTimer = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
  }, []);

  const dismiss = useCallback((id: string) => {
    clearTimer(id);
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, [clearTimer]);

  const scheduleDismiss = useCallback((id: string, type: ToastType) => {
    clearTimer(id);
    const ms = DURATION_MS[type];
    if (ms === null || typeof window === "undefined") return;
    const timer = window.setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, ms);
    timersRef.current.set(id, timer);
  }, [clearTimer]);

  const push = useCallback((type: ToastType, title: string, description?: string): string => {
    const id = createToastId();
    setToasts((prev) => [...prev.slice(-4), { id, type, title, description }]);
    scheduleDismiss(id, type);
    return id;
  }, [scheduleDismiss]);

  const update = useCallback((id: string, patch: ToastPatch) => {
    if (!id) {
      push(patch.type, patch.title, patch.description);
      return;
    }
    setToasts((prev) => {
      const exists = prev.some((item) => item.id === id);
      if (!exists) return [...prev.slice(-4), { id, ...patch }];
      return prev.map((item) => (item.id === id ? { ...item, ...patch } : item));
    });
    scheduleDismiss(id, patch.type);
  }, [push, scheduleDismiss]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    const el = viewportRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el || typeof el.showPopover !== "function") return;
    try {
      if (toasts.length > 0 && !el.matches(":popover-open")) el.showPopover();
      else if (toasts.length === 0 && el.matches(":popover-open")) el.hidePopover();
    } catch {
      // Ignore environments where popover state cannot transition
    }
  }, [toasts.length]);

  const value = useMemo<ToastContextValue>(() => ({
    loading: (title, description) => push("loading", title, description),
    success: (title, description) => push("success", title, description),
    error: (title, description) => push("error", title, description),
    info: (title, description) => push("info", title, description),
    update,
    dismiss,
  }), [push, update, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        ref={viewportRef}
        popover="manual"
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-3 top-3 z-[9999] m-0 flex flex-col gap-2 border-0 bg-transparent p-0 sm:inset-x-auto sm:top-4 sm:right-4 sm:w-96"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.type === "error" ? "alert" : "status"}
            className={cn(
              "pointer-events-auto flex items-start gap-3 rounded-xl border px-3.5 py-3 shadow-2xl backdrop-blur-md transition-all",
              toast.type === "loading" && "border-line-accent bg-surface/95 text-fg",
              toast.type === "success" && "border-emerald-500/45 bg-surface/95 text-fg",
              toast.type === "error" && "border-red-500/50 bg-surface/95 text-fg",
              toast.type === "info" && "border-line-strong bg-surface/95 text-fg",
            )}
          >
            <span className="mt-0.5 shrink-0" aria-hidden="true">
              {toast.type === "loading" && <Loader2 size={18} className="animate-spin text-accent" />}
              {toast.type === "success" && <CheckCircle2 size={18} className="text-emerald-400" />}
              {toast.type === "error" && <AlertCircle size={18} className="text-red-400" />}
              {toast.type === "info" && <Info size={18} className="text-fg-2" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-snug text-fg">{toast.title}</p>
              {toast.description && <p className="mt-0.5 text-xs leading-relaxed text-fg-2">{toast.description}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              aria-label="Đóng thông báo"
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-fg-3 hover:bg-elevated hover:text-fg"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
