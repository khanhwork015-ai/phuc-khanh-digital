"use client";

import { Bell, Flag, Mail, MessageCircle, MessagesSquare, Phone, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { contactConfig } from "@/data/site-config";
import { easeOutExpo } from "@/lib/theme";

const contactLinks = [
  { label: "Gọi", description: `Gọi ${contactConfig.phoneDisplay}`, href: contactConfig.phoneHref, icon: Phone, external: false },
  { label: "Zalo", description: "Nhắn Zalo Phúc Khánh Digital", href: contactConfig.zaloUrl, icon: MessageCircle, external: true },
  { label: "Messenger", description: "Nhắn Messenger Phúc Khánh Digital", href: contactConfig.messengerUrl, icon: MessagesSquare, external: true },
  { label: "Fanpage", description: "Xem Fanpage Phúc Khánh Digital", href: contactConfig.fanpageUrl, icon: Flag, external: true },
  { label: "Email", description: `Gửi email đến ${contactConfig.email}`, href: `mailto:${contactConfig.email}`, icon: Mail, external: false },
] as const;

export function FloatingContactBar() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={containerRef}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-[max(0.75rem,env(safe-area-inset-right))] z-40 size-14 sm:bottom-[max(1.5rem,env(safe-area-inset-bottom))] sm:right-[max(1.5rem,env(safe-area-inset-right))]"
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={open ? "Thu gọn liên hệ nhanh" : "Mở liên hệ nhanh"}
        aria-expanded={open}
        aria-controls={panelId}
        title="Liên hệ Phúc Khánh Digital"
        onClick={() => setOpen((value) => !value)}
        className="flex size-14 touch-manipulation items-center justify-center rounded-full bg-accent text-canvas transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
      >
        <span className="origin-top motion-safe:animate-[contact-bell-ring_1.2s_ease-in-out_2]" aria-hidden>
          <Bell size={24} strokeWidth={1.75} />
        </span>
      </button>

      <div inert={!open}>
        <AnimatePresence initial={false}>
          {open && (
            <m.nav
              id={panelId}
              aria-label="Liên hệ nhanh"
              data-lenis-prevent
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12, transition: { duration: 0.15 } }}
              transition={{ duration: 0.22, ease: easeOutExpo }}
              className="absolute bottom-[calc(100%+0.75rem)] right-0 max-h-[calc(100dvh-6.5rem)] w-72 max-w-[calc(100vw-1.5rem-env(safe-area-inset-left)-env(safe-area-inset-right))] overflow-y-auto overscroll-contain rounded-2xl border border-line-strong bg-surface motion-reduce:transform-none! sm:w-80"
            >
              <div className="flex items-center justify-between gap-4 border-b border-line py-2 pl-4 pr-2">
                <p className="text-sm font-semibold text-fg">Liên hệ nhanh</p>
                <button
                  type="button"
                  aria-label="Đóng liên hệ nhanh"
                  onClick={() => {
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className="flex size-11 shrink-0 touch-manipulation items-center justify-center rounded-xl text-fg-2 transition-colors hover:bg-accent-muted hover:text-accent"
                >
                  <X size={18} strokeWidth={1.75} aria-hidden />
                </button>
              </div>
              <ul className="p-2">
                {contactLinks.map(({ label, description, href, icon: Icon, external }) => (
                  <li key={label}>
                    <a
                      href={href}
                      aria-label={description}
                      title={description}
                      target={external ? "_blank" : undefined}
                      rel={external ? "noopener noreferrer" : undefined}
                      className="flex min-h-12 touch-manipulation items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-fg-2 transition-colors hover:bg-accent-muted hover:text-accent focus-visible:bg-accent-muted focus-visible:text-accent"
                    >
                      <Icon size={20} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden />
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </m.nav>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
