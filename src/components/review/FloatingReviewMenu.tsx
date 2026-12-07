"use client";

import { LayoutGrid, X } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "pk_floating_review_pos";
const BUTTON_SIZE = 52;
const EDGE_MARGIN = 12;

type Position = { x: number; y: number };

function clampPosition(pos: Position): Position {
  if (typeof window === "undefined") return pos;
  const maxX = Math.max(EDGE_MARGIN, window.innerWidth - BUTTON_SIZE - EDGE_MARGIN);
  const maxY = Math.max(EDGE_MARGIN, window.innerHeight - BUTTON_SIZE - EDGE_MARGIN);
  return {
    x: Math.min(Math.max(EDGE_MARGIN, pos.x), maxX),
    y: Math.min(Math.max(EDGE_MARGIN, pos.y), maxY),
  };
}

function defaultPosition(): Position {
  if (typeof window === "undefined") return { x: 20, y: 200 };
  return clampPosition({
    x: window.innerWidth - BUTTON_SIZE - 18,
    y: Math.max(88, Math.round(window.innerHeight * 0.68)),
  });
}

export function FloatingReviewMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<Position | null>(null);
  const [dragging, setDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressToggleRef = useRef(false);

  useEffect(() => {
    let initial = defaultPosition();
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Position>;
        if (typeof parsed.x === "number" && typeof parsed.y === "number") {
          initial = clampPosition({ x: parsed.x, y: parsed.y });
        }
      }
    } catch { /* Ignore storage errors */ }
    setPos(initial);

    function onResize() {
      setPos((current) => (current ? clampPosition(current) : defaultPosition()));
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    function onPointerMove(event: PointerEvent) {
      const session = dragRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      const dx = event.clientX - session.startX;
      const dy = event.clientY - session.startY;
      if (!session.moved && Math.hypot(dx, dy) >= 6) {
        session.moved = true;
        setDragging(true);
      }
      if (!session.moved) return;
      setPos(clampPosition({ x: session.originX + dx, y: session.originY + dy }));
    }

    function onPointerUp(event: PointerEvent) {
      const session = dragRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      const moved = session.moved;
      dragRef.current = null;
      setDragging(false);
      if (moved) {
        suppressToggleRef.current = true;
        window.setTimeout(() => { suppressToggleRef.current = false; }, 0);
        setPos((current) => {
          if (current) {
            try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(current)); } catch { /* Ignore */ }
          }
          return current;
        });
      }
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onOutsideDown(event: PointerEvent) {
      const root = containerRef.current;
      if (!root) return;
      if (root.querySelector("dialog[open]")) return;
      if (!root.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !containerRef.current?.querySelector("dialog[open]")) {
        setOpen(false);
      }
    }
    window.addEventListener("pointerdown", onOutsideDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onOutsideDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!pos || (event.pointerType === "mouse" && event.button !== 0)) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pos.x,
      originY: pos.y,
      moved: false,
    };
  }

  if (!pos) return null;

  const openLeft = typeof window === "undefined" ? true : pos.x > window.innerWidth / 2;
  const openUp = typeof window === "undefined" ? true : pos.y > window.innerHeight / 2;

  return (
    <div
      ref={containerRef}
      style={{ left: pos.x, top: pos.y }}
      className="fixed z-40"
    >
      <div
        role="menu"
        aria-label="Công cụ duyệt bài"
        className={cn(
          "absolute flex w-44 flex-col gap-2 rounded-2xl border border-line bg-surface/95 p-2.5 shadow-2xl backdrop-blur-md transition-all duration-150",
          openLeft ? "right-0" : "left-0",
          openUp ? "bottom-15" : "top-15",
          open ? "pointer-events-auto scale-100 opacity-100" : "pointer-events-none hidden scale-95 opacity-0",
        )}
      >
        {children}
      </div>

      <button
        type="button"
        aria-label={open ? "Đóng menu công cụ" : "Mở menu công cụ"}
        aria-expanded={open}
        title="Kéo để di chuyển · Chạm để mở công cụ"
        onPointerDown={handlePointerDown}
        onClick={() => {
          if (suppressToggleRef.current) return;
          setOpen((prev) => !prev);
        }}
        className={cn(
          "relative flex size-[52px] touch-none select-none items-center justify-center rounded-full border border-accent/55 bg-surface/90 text-accent shadow-[0_8px_28px_rgba(0,0,0,0.45)] backdrop-blur-md transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
          dragging ? "scale-105 cursor-grabbing border-accent" : "cursor-grab hover:border-accent active:scale-95",
        )}
      >
        <span aria-hidden="true" className="pointer-events-none absolute inset-1.5 rounded-full border border-accent/25" />
        {open ? <X size={20} aria-hidden="true" /> : <LayoutGrid size={20} aria-hidden="true" />}
      </button>
    </div>
  );
}
